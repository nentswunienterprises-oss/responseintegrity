import { sandboxDevelopmentDraw, SANDBOX_VISIBLE_TRAINING_TIMING_V1 } from "./sandboxDevelopmentPlan";
import { TPS_TRAINING_BASELINE_SET_ID, deriveTpsBaselineSnapshot, deriveTpsTimerContractV1, selectLatestCompleteTrainingBaselineSet, type TpsBaselineTimingRecord } from "./tpsTimingContract";
import { getDrillSchemaDefinition, getFieldDefinitionsForRep, resolveEvidenceSelection } from "./responseIntegrityDrillRegistry";

const PREFIX="Simulated passive elapsed time (not a timer): ";


/** Versioned synthetic response timing, disclosed with the authored response.
 * It is independent of the Specialist's submission, score and missing coverage.
 * Never attach new elapsed data to a historical or already-issued form. */
export function sandboxVisibleTrainingBehavior(input:{
  behavior:string; tags:readonly string[]; seed:string; trajectoryId:string;
  sessionNumber:number; eventSequence:number; phase:string; setId:string;
}):string{
 if(!input.tags.includes(SANDBOX_VISIBLE_TRAINING_TIMING_V1)||input.phase!=="Structured Execution"||input.setId!==TPS_TRAINING_BASELINE_SET_ID)return input.behavior;
 const seconds=38+Math.floor(sandboxDevelopmentDraw(["visible-training-timing-v1",input.seed,input.trajectoryId,input.sessionNumber,input.eventSequence].join(":"))*21);
 return input.behavior+"\n\n"+PREFIX+seconds+" seconds.";
}
export function readSandboxVisibleElapsedMs(behavior:string):number|null{
 const match=String(behavior).match(/\n\nSimulated passive elapsed time \(not a timer\): (\d+) seconds\.$/);
 if(!match)return null;
 const seconds=Number(match[1]);
 return Number.isInteger(seconds)&&seconds>=38&&seconds<=58?seconds*1000:null;
}

type BaselineRep={
 id:string; repNumber:number; completedAt:string; behavior:string;
 conditionKept:boolean; observationExact:boolean; evidenceExact:boolean;
 intervention:string; canonicalObservations:Record<string,{optionId:string;evidenceStatus?:string}>;
};
export function deriveSandboxVisibleTrainingTimer(input:{studentId:string;topic:string;trajectoryId:string;sessionNumber:number;reps:BaselineRep[]}){
 const records:TpsBaselineTimingRecord[]=input.reps.flatMap(rep=>{
  const elapsedMs=readSandboxVisibleElapsedMs(rep.behavior);
  if(!rep.id||elapsedMs===null||![1,2,3].includes(rep.repNumber))return [];
  const set=getDrillSchemaDefinition("training","Structured Execution").sets.find(s=>s.setId===TPS_TRAINING_BASELINE_SET_ID);
  const fields=set?getFieldDefinitionsForRep(set,rep.repNumber-1):[];
  const supported=fields.length>=3&&fields.every(field=>{
   const fieldKey=field.fieldKey;
   const o=rep.canonicalObservations[fieldKey];
   if(!o||o.evidenceStatus&&o.evidenceStatus!=="observed")return false;
   return resolveEvidenceSelection({mode:"training",phase:"Structured Execution",setId:TPS_TRAINING_BASELINE_SET_ID,repIndex:rep.repNumber-1,fieldKey,optionId:o.optionId})?.evidenceClass==="supported";
  });
  return [{
   recordId:rep.id,studentId:input.studentId,topic:input.topic,source:"training",sourceEpochKey:`sandbox:${input.trajectoryId}:structured-execution:visible-v1`,
   baselineGroupId:`${input.trajectoryId}:${input.sessionNumber}:${TPS_TRAINING_BASELINE_SET_ID}`,baselineSlot:rep.repNumber as 1|2|3,attemptNumber:1,
   sourcePhase:"Structured Execution",sourceSetId:TPS_TRAINING_BASELINE_SET_ID,completedAt:rep.completedAt,elapsedMs,pressureLevel:"none",variationLevel:"same_form",difficultyLevel:"normal",
   independencePreserved:rep.conditionKept&&(rep.intervention==="none"||rep.intervention==="neutral_clarification"),
   structurallyValidCompletion:supported&&rep.observationExact&&rep.evidenceExact,timingValidity:"valid",
  }];
 });
 const selected=selectLatestCompleteTrainingBaselineSet({records,studentId:input.studentId,topic:input.topic,sourceEpochKey:`sandbox:${input.trajectoryId}:structured-execution:visible-v1`});
 return selected?deriveTpsTimerContractV1(deriveTpsBaselineSnapshot(selected)):null;
}
