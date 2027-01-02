import test from "node:test";
import assert from "node:assert/strict";
import { SANDBOX_VISIBLE_TRAINING_TIMING_V1 } from "./sandboxDevelopmentPlan";
import { getDrillSchemaDefinition, getFieldDefinitionsForRep, getEvidenceSelectionIdentity } from "./responseIntegrityDrillRegistry";
import { sandboxVisibleTrainingBehavior, readSandboxVisibleElapsedMs, deriveSandboxVisibleTrainingTimer } from "./sandboxVisibleTrainingTiming";
const setId="structured_execution.independent_execution",phase="Structured Execution";
const input={behavior:"Visible authored response.",tags:[SANDBOX_VISIBLE_TRAINING_TIMING_V1],seed:"synthetic",trajectoryId:"trajectory",sessionNumber:4,eventSequence:1,phase,setId};
test("visible passive timing is deterministic and only authored for new independent-execution forms",()=>{
 const narrative=sandboxVisibleTrainingBehavior(input);
 assert.equal(narrative,sandboxVisibleTrainingBehavior(input));
 assert.match(narrative,/Simulated passive elapsed time \(not a timer\)/);
 assert.ok(readSandboxVisibleElapsedMs(narrative));
 assert.equal(sandboxVisibleTrainingBehavior({...input,tags:[]}),input.behavior);
 assert.equal(sandboxVisibleTrainingBehavior({...input,phase:"Clarity"}),input.behavior);
 assert.equal(readSandboxVisibleElapsedMs(input.behavior),null);
});
test("timer requires all three clean visible native reps, not prior history or an assisted rep",()=>{
 const phase="Structured Execution" as const;
 const set=getDrillSchemaDefinition("training",phase).sets.find(s=>s.setId===setId)!;
 const reps=[1,2,3].map(repNumber=>{
   const canonicalObservations=Object.fromEntries(getFieldDefinitionsForRep(set,repNumber-1).map(f=>{
    const i=f.optionEvidenceClasses?.findIndex(x=>x==="supported")??-1;assert.ok(i>=0);
    return [f.fieldKey,{optionId:getEvidenceSelectionIdentity({mode:"training",phase,setName:set.setName,repIndex:repNumber-1,fieldKey:f.fieldKey,optionIndex:i})!.optionId,evidenceStatus:"observed"}];
   }));
   return {id:"rep-"+repNumber,repNumber,completedAt:new Date(1700000000000+repNumber*1000).toISOString(),behavior:sandboxVisibleTrainingBehavior({...input,eventSequence:repNumber}),conditionKept:true,observationExact:true,evidenceExact:true,intervention:"none",canonicalObservations};
 });
 const context={studentId:"synthetic-student",topic:"Algebra",trajectoryId:"trajectory",sessionNumber:4};
 const contract=deriveSandboxVisibleTrainingTimer({...context,reps});assert.deepEqual(contract?.baselineRecordIds,["rep-1","rep-2","rep-3"]);
 assert.equal(deriveSandboxVisibleTrainingTimer({...context,reps:reps.slice(0,2)}),null);
 assert.equal(deriveSandboxVisibleTrainingTimer({...context,reps:[{...reps[0],behavior:"old history"},...reps.slice(1)]}),null);
 assert.equal(deriveSandboxVisibleTrainingTimer({...context,reps:[{...reps[0],intervention:"first_step_confirmation"},...reps.slice(1)]}),null);
 assert.equal(deriveSandboxVisibleTrainingTimer({...context,reps:[{...reps[0],evidenceExact:false},...reps.slice(1)]}),null);
});
