import type { TopicPhase } from "./topicConditioningEngine";

export type SandboxNextActionKind = "intro_diagnosis" | "topic_diagnosis" | "training" | "targeted_rediagnosis";
export type SandboxNextActionCandidate = {
  studentId: string;
  studentName: string;
  topic: string;
  phase: TopicPhase;
  kind: SandboxNextActionKind;
  booked: boolean;
  inProgress: boolean;
  completedLessons: number;
  /** Coarse curriculum capacity, not a prediction of the next response. */
  coverageKeys: string[];
  /** A legitimate earlier phase may develop toward these requirements; not
   * a current opportunity and never credited until native evidence exists. */
  developmentPathKeys?: string[];
};
export type SandboxNextAction = {
  status: "ready" | "booking_needed" | "blocked" | "complete" | "unavailable";
  studentId?: string;
  studentName?: string;
  topic?: string;
  phase?: TopicPhase;
  kind?: SandboxNextActionKind;
  reason: string;
  step: string;
  coverageKeys?: string[];
};

const labels: Record<SandboxNextActionKind,string> = {
  intro_diagnosis: "introductory Diagnosis",
  topic_diagnosis: "topic Diagnosis",
  training: "Training",
  targeted_rediagnosis: "Targeted Rediagnosis",
};

/** Guidance never authorizes a route or changes the learner. Candidates must
 * derive from owned roster, public topic state and native booking authority.
 * Never pass hidden observations, outcome keys, predictions or seeds through. */
export function recommendSandboxNextAction(input: {
  sourceAvailable: boolean;
  missingKeys: readonly string[];
  candidates: readonly SandboxNextActionCandidate[];
}): SandboxNextAction {
  if (!input.sourceAvailable) return {status:"unavailable",reason:"Coverage or route evidence could not be verified.",step:"Reload your development record. If this persists, ask your Territory Director to investigate; do not repeat a session to repair a counter."};
  if (!input.missingKeys.length) return {status:"complete",reason:"All development coverage requirements are established.",step:"Continue the next stage of your Development Pathway. The separate final graduation requirements still apply."};
  const missing=new Set(input.missingKeys);
  const ranked=input.candidates.map(c=>{
    const keys=[...new Set(c.coverageKeys.filter(k=>missing.has(k)))];
    const priority=keys.reduce((n,k)=>n+(k==="situation:independent_execution"||k==="situation:conditional"||k.startsWith("preparation:diagnosis:")?30:k==="situation:prerequisite"||k==="situation:recovery"?15:5),0);
    const pathKeys=[...new Set((c.developmentPathKeys||[]).filter(k=>missing.has(k)&&!keys.includes(k)))];
    return {c,keys,pathKeys,score:(c.inProgress?1000:0)+(keys.length?100+priority:0)+(pathKeys.length?3+Math.min(c.completedLessons,10)/10:0)+(c.booked?2:0)};
  }).filter(x=>x.c.inProgress||x.keys.length>0||x.pathKeys.length>0)
    .sort((a,b)=>b.score-a.score||a.c.studentName.localeCompare(b.c.studentName)||a.c.topic.localeCompare(b.c.topic)||a.c.studentId.localeCompare(b.c.studentId));
  const choice=ranked[0];
  if (!choice) return {status:"blocked",reason:"No currently verified assigned route addresses the remaining coverage requirements.",step:"Ask your Territory Director to review the missing opportunities. Continue already prescribed student sessions normally; do not switch phases, repeat unrelated lessons or manufacture a response to fill coverage."};
  const {c,keys,pathKeys}=choice;
  const activity=labels[c.kind];
  const status=c.booked?"ready":"booking_needed";
  const timingRoute=c.kind==="targeted_rediagnosis"&&c.developmentPathKeys?.includes("situation:timed_pressure");
  const reason=c.inProgress
    ?"Finish the session already started before switching students or topics."
    :timingRoute?"The pressure-phase topic needs its native timing-baseline Diagnosis before training can be prescribed. Complete that diagnosis; credit or further placement follows saved evidence."
    :keys.length?"This assigned route is relevant to your outstanding coverage. Credit is earned only by the observed response and valid saved evidence."
    :"This is an earlier-phase developmental route toward an outstanding requirement, not a current credit opportunity. Keep the prescribed phase and let evidence determine progression.";
  const step=c.booked
    ?`Open ${c.studentName}'s confirmed session in Sessions, choose ${c.topic}, and follow the prescribed ${activity} preparation and runner. Recheck coverage after completion.`
    :`Arrange and confirm ${c.studentName}'s next ${c.kind==="intro_diagnosis"?"Intro":"Training"} booking, then choose ${c.topic} and follow the prescribed ${activity} preparation. Recheck coverage after completion.`;
  return {status,studentId:c.studentId,studentName:c.studentName,topic:c.topic,phase:c.phase,kind:c.kind,reason,step,coverageKeys:keys};
}

/** A separate final-run plan. Phase counts are evidence, not permission to
 * set the learner's phase. Lower-stage work can lead to a needed later phase;
 * never predict that advancement or imply a diagnosis will earn clean credit. */
export function recommendSandboxGraduationAction(input:{
  sourceAvailable:boolean; activated:boolean; qualificationReady:boolean;
  phaseCounts:Record<string,number>; phaseMinimums:Record<string,number>;
  candidates:readonly SandboxNextActionCandidate[]; qualificationReason:string;
}):SandboxNextAction{
 if(!input.sourceAvailable)return {status:"unavailable",reason:"Final-run evidence could not be verified.",step:"Reload the development record; do not repeat a session to repair a counter."};
 if(!input.activated)return {status:"unavailable",reason:"Final-run policy has not been activated.",step:"Complete the remaining Development Pathway requirements. Final-run credit requires the approved policy."};
 if(input.qualificationReady)return {status:"complete",reason:"All clean-run evidence is established.",step:"Await assigned Territory Director review. Sandbox does not graduate automatically."};
 const phases:TopicPhase[]=["Clarity","Structured Execution","Controlled Discomfort","Time Pressure Stability"];
 const missing=phases.filter(p=>(input.phaseCounts[p]||0)<(input.phaseMinimums[p]||0));
 if(!missing.length)return {status:"blocked",reason:input.qualificationReason,step:"Resolve the outstanding evidence or placement requirement before starting another unrelated lesson."};
 const count=(phase:TopicPhase)=>input.candidates.filter(c=>c.phase===phase&&c.kind==="training").length;
 const ranked=input.candidates.map(c=>{
  const direct=c.kind==="training"&&missing.includes(c.phase);
  const advances=c.kind==="training"&&missing.some(p=>phases.indexOf(p)>phases.indexOf(c.phase));
  const distance=advances?Math.min(...missing.map(p=>phases.indexOf(p)-phases.indexOf(c.phase)).filter(n=>n>0)):9;
  const diagnosis=c.kind!=="training";
  const timingRoute=c.kind==="targeted_rediagnosis"&&c.developmentPathKeys?.includes("situation:timed_pressure")&&missing.includes(c.phase);
  const scarcity=direct?Math.max(0,10-count(c.phase)):0;
  const score=(c.inProgress?1000:0)+(direct?200+scarcity+Math.max(0,(input.phaseMinimums[c.phase]||0)-(input.phaseCounts[c.phase]||0))*10:timingRoute?100:advances?60-distance*8+Math.min(c.completedLessons,12)*2:diagnosis?30:0)+(c.booked?3:0);
  return {c,direct,advances,diagnosis,timingRoute,score};
 }).filter(x=>x.c.inProgress||x.direct||x.advances||x.diagnosis).sort((a,b)=>b.score-a.score||a.c.studentName.localeCompare(b.c.studentName)||a.c.topic.localeCompare(b.c.topic)||a.c.studentId.localeCompare(b.c.studentId));
 const selected=ranked[0];
 if(!selected)return {status:"blocked",reason:"No verified assigned topic currently supplies or develops toward the remaining final-run phases.",step:"Request a route review. Do not switch or reset learner phases or repeat unrelated lessons."};
 const {c,direct,advances,timingRoute}=selected;
 const reason=c.inProgress?"Finish the session already started before switching students or topics."
  :direct?`This topic is currently in ${c.phase}, where final-run clean session credit remains outstanding.`
  :timingRoute?"This topic needs its governed timing-baseline Diagnosis before pressure training can run. Placement and credit depend on the observed evidence."
  :advances?`This learner has a valid earlier-phase route that may develop toward an outstanding phase; progression must follow observed evidence.`
  :"This is an assigned diagnosis or re-diagnosis route, not guaranteed clean-session credit. Complete the native placement before training.";
 const step=(c.booked?`Open ${c.studentName}'s confirmed session, select ${c.topic}, and follow the prescribed ${labels[c.kind]} preparation.`:`Arrange and confirm ${c.studentName}'s next ${c.kind==="intro_diagnosis"?"Intro":"Training"} booking; then select ${c.topic} and follow the prescribed ${labels[c.kind]} preparation.`)+" Recheck the clean-run phase counts after completion.";
 return {status:c.booked?"ready":"booking_needed",studentId:c.studentId,studentName:c.studentName,topic:c.topic,phase:c.phase,kind:c.kind,reason,step};
}
