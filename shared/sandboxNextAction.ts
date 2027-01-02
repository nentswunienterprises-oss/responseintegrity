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
    return {c,keys,score:(c.inProgress?1000:0)+priority+(c.booked?3:0)-Math.min(c.completedLessons,16)/10};
  }).filter(x=>x.c.inProgress||x.keys.length>0)
    .sort((a,b)=>b.score-a.score||a.c.studentName.localeCompare(b.c.studentName)||a.c.topic.localeCompare(b.c.topic)||a.c.studentId.localeCompare(b.c.studentId));
  const choice=ranked[0];
  if (!choice) return {status:"blocked",reason:"No currently verified assigned route addresses the remaining coverage requirements.",step:"Ask your Territory Director to review the missing opportunities. Continue already prescribed student sessions normally; do not switch phases, repeat unrelated lessons or manufacture a response to fill coverage."};
  const {c,keys}=choice;
  const activity=labels[c.kind];
  const status=c.booked?"ready":"booking_needed";
  const reason=c.inProgress
    ?"Finish the session already started before switching students or topics."
    :"This assigned route is relevant to your outstanding coverage. Credit is earned only by the observed response and valid saved evidence.";
  const step=c.booked
    ?`Open ${c.studentName}'s confirmed session in Sessions, choose ${c.topic}, and follow the prescribed ${activity} preparation and runner. Recheck coverage after completion.`
    :`Arrange and confirm ${c.studentName}'s next ${c.kind==="intro_diagnosis"?"Intro":"Training"} booking, then choose ${c.topic} and follow the prescribed ${activity} preparation. Recheck coverage after completion.`;
  return {status,studentId:c.studentId,studentName:c.studentName,topic:c.topic,phase:c.phase,kind:c.kind,reason,step,coverageKeys:keys};
}
