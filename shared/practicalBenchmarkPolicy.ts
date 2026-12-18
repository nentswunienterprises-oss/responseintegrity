/**
 * Legacy versioned common-case policy retained for historical submissions and
 * review. New attempts use the single Service Readiness walkthrough and do not
 * issue or require a hidden case bank.
 */
// v1 prototype cases were exposed in a public repository and are invalid as unseen exams.
// v2+ must be privately authored and provided through the sealed database only.
export const PRACTICAL_BENCHMARK_VERSION = 2;
export const PRACTICAL_BENCHMARK_CASE_COUNT = 3; // legacy benchmark shape
export type PracticalBenchmarkProof = "prepare" | "execute" | "evidence";
export type PracticalVideoProof = PracticalBenchmarkProof | "service_readiness";
export type PracticalCaseJudgment = "clear" | "partial" | "fail";

/**
 * One attempt authority for issuance, adaptive Execute and final submission.
 * A recording recovery has no evidence row, so submission counts alone are
 * never a safe attempt-number source.
 */
export type PracticalEvidenceAttempt={attempt_number:number;outcome:string|null};
export type PracticalRunAttempt={
  attempt_number:number;status:string;
  recovery_request_id:string|null;recovery_decision:string|null;
};
export type PracticalAttemptDecision={
  allowed:boolean;reason:string|null;attemptNumber:number;
};
export function resolvePracticalAttempt(
  evidence:PracticalEvidenceAttempt|null,
  run:PracticalRunAttempt|null,
):PracticalAttemptDecision {
  if(evidence&&evidence.outcome!=="repeat_required"){
    const reason=evidence.outcome==="approved"
      ?"This Practical was already approved."
      :evidence.outcome==="integrity_review"
      ?"Integrity review must be resolved by its authorised reviewer."
      :"This Practical is already awaiting its TD review.";
    return {allowed:false,reason,attemptNumber:0};
  }
  const minAttempt=Number(evidence?.attempt_number||0)+1;
  if(!run||Number(run.attempt_number)<minAttempt)
    return {allowed:true,reason:null,attemptNumber:minAttempt};
  if(run.status==="abandoned"){
    if(run.recovery_decision!=="approve_repeat")
      return {allowed:false,reason:"An abandoned recording has no authorised TD recovery.",attemptNumber:0};
    return {allowed:true,reason:null,attemptNumber:Number(run.attempt_number)+1};
  }
  if(run.status==="closed" || run.recovery_decision==="deny")
    return {allowed:false,reason:"The assigned TD denied recovery. This attempt is closed and cannot be repeated.",attemptNumber:0};
  if(run.status==="integrity_hold" || run.recovery_decision==="integrity_review")
    return {allowed:false,reason:"The recording incident is under integrity review. The attempt remains locked pending an authorised integrity resolution.",attemptNumber:0};
  if(run.recovery_request_id && !run.recovery_decision)
    return {allowed:false,reason:"Recording recovery is awaiting the assigned TD's decision. The attempt is locked.",attemptNumber:0};
  if(run.status!=="active"&&run.status!=="complete")
    return {allowed:false,reason:"An unrecognised recording state cannot qualify.",attemptNumber:0};
  return {allowed:true,reason:null,attemptNumber:Number(run.attempt_number)};
}


/** Candidate setup shows available drill choices, never the sealed correct ID. */
export function projectPracticalSetupForSpecialist<T extends {setId?:string}>(step:T){
  const {setId:_examinerOnly,...visible}=step;
  return visible;
}

/** An explicit allowlist is mandatory even when the bank itself is private. */
export function projectSpecialistPracticalCase(snapshot:{
  phase:string;assessedCapability:string;title:string;situation:string;
  systemDirection:string;liveDemonstration:string;fictionalOnly:true;
  workflowSteps?:unknown;canonicalTruth?:unknown;
}){
 return {
  phase:snapshot.phase,assessedCapability:snapshot.assessedCapability,
  title:snapshot.title,situation:snapshot.situation,
  systemDirection:snapshot.systemDirection,liveDemonstration:snapshot.liveDemonstration,
  fictionalOnly:snapshot.fictionalOnly,
 };
}

export function projectSpecialistPracticalStep(step:{
  kind:string;label:string;prompt:string;phase?:string;setId?:string;
  repNumber?:number;studentBehavior?:string;observedSupport?:string;
  canonicalTruth?:unknown;futureBehavior?:unknown;
}){
 const visible={kind:step.kind,label:step.label,prompt:step.prompt,
   ...(step.phase?{phase:step.phase}:{})};
 if(step.kind==="configure"||step.kind==="adaptive"||step.kind==="decide")
   return visible;
 if(step.kind==="begin_rep")return {...visible,setId:step.setId,repNumber:step.repNumber};
 if(step.kind==="rep")return {...visible,setId:step.setId,repNumber:step.repNumber,
   studentBehavior:step.studentBehavior};
 if(step.kind==="respond")return {...visible,studentBehavior:step.studentBehavior};
 return visible;
}

/** Specialists never receive sealed scenario truth or examiner-only integrity flags. */
export function projectSpecialistPracticalActionEvent(input:{
  stepNumber:number;operationKey:string;
  recordedPayload:Record<string,unknown>;recordedAt:string;
  systemSnapshot?:unknown;riskFlags?:unknown;
}) {
  return {
    stepNumber:input.stepNumber,
    operationKey:input.operationKey,
    recordedPayload:input.recordedPayload,
    recordedAt:input.recordedAt,
  };
}

// Initial engineering time guesses are non-binding. Durations are recorded for
// calibration; observable work and integrity govern approval.

/** Legacy case-driven recording instructions retained for historical reviews. */
export const PRACTICAL_VIDEO_REQUIREMENTS = [
  "Begin one continuous screen, face/camera and microphone recording BEFORE the first case is revealed.",
  "Show the working setup, relevant devices, visible response/work surface, audio, internet and session tools before starting.",
  "Keep relevant on-screen case, camera and audible Specialist response observable throughout all three cases.",
  "No cuts, edits, restarts, pauses, splicing, time compression or missing assessment intervals.",
  "Keep the unique attempt reference and each system-revealed case visible on the recording.",
  "Exclude real student data, household members, private spaces, credentials and unrelated personal information.",
  "End the recording AFTER the system confirms completion; share a privately accessible original-length video with your assigned TD.",
] as const;

export type PracticalRecordingDeclaration = {
  durationSeconds: number;
  recordingStartedBeforeReveal?: boolean;
  recordingStartedBeforeWalkthrough?: boolean;
  continuousUneditedRecording: boolean;
  setupToolsDemonstrated: boolean;
};

export function validatePracticalRecordingDeclaration(
  proof: PracticalVideoProof,
  input: PracticalRecordingDeclaration,
): string[] {
  const blockers:string[]=[];
  if (!Number.isSafeInteger(input.durationSeconds) || input.durationSeconds <= 0) {
    blockers.push("The original recording must have a positive measured whole-second duration.");
  }
  const startedBeforeRequiredWork = proof === "service_readiness"
    ? input.recordingStartedBeforeWalkthrough === true
    : input.recordingStartedBeforeReveal === true;
  if (!startedBeforeRequiredWork) {
    blockers.push(proof === "service_readiness"
      ? "The recording must begin before the readiness walkthrough starts."
      : "The recording must begin before the first case is revealed.");
  }
  if (input.continuousUneditedRecording !== true) {
    blockers.push("Only one continuous, unedited recording may be submitted.");
  }
  if (input.setupToolsDemonstrated !== true) {
    blockers.push("The working environment, relevant tools and observability preflight must be shown.");
  }
  return blockers;
}

export type PracticalCaseReview = {
  caseKey: string;
  judgment: PracticalCaseJudgment;
  observedEvidence: string;
  videoTraceMatched: boolean;
};

export function validateCaseReviews(caseKeys: readonly string[], reviews: readonly PracticalCaseReview[]): string[] {
  const blockers:string[]=[];
  if (caseKeys.length !== PRACTICAL_BENCHMARK_CASE_COUNT || new Set(caseKeys).size !== PRACTICAL_BENCHMARK_CASE_COUNT) {
    return ["A complete, versioned three-case benchmark is required."];
  }
  if (reviews.length !== caseKeys.length || new Set(reviews.map(r=>r.caseKey)).size !== caseKeys.length) {
    blockers.push("The TD must judge every benchmark case exactly once.");
  }
  for(const key of caseKeys) {
    const review=reviews.find(r=>r.caseKey===key);
    if(!review || !["clear","partial","fail"].includes(review.judgment)) {
      blockers.push(`The TD has not judged case ${key}.`);
    }else if(review.observedEvidence.trim().length<30){
      blockers.push(`Case ${key} needs at least 30 characters of observable video evidence.`);
    }
  }
  if(reviews.some(r=>!caseKeys.includes(r.caseKey))) blockers.push("The TD supplied a case not in the system-issued benchmark.");
  return blockers;
}

export type PracticalVideoVerification = {
  observedDurationSeconds: number;
  recordingContinuous: boolean;
  recordingBeginsBeforeReveal?: boolean;
  recordingBeginsBeforeWalkthrough?: boolean;
  allThreeCasesVisible?: boolean;
  requiredDemonstrationSegmentsVisible?: boolean;
  environmentAndToolsVisible: boolean;
  specialistScreenFaceVoiceObservable: boolean;
  recordingConsentVerified: boolean;
  recordingAccessRestricted: boolean;
  noRealStudentDataOrBystanders: boolean;
  recordingRetentionConfirmed?: boolean;
  flaggedCutOrManipulation: boolean;
  flaggedTechnicalInterruption: boolean;
};

export function validatePracticalVideoVerification(
  proof:PracticalVideoProof,
  verification:PracticalVideoVerification,
): string[] {
  const blockers:string[]=[];
  if(!Number.isSafeInteger(verification.observedDurationSeconds)
    || verification.observedDurationSeconds<=0)
    blockers.push("TD must verify the positive measured duration of the full original recording.");
  const beginsBeforeRequiredWork = proof === "service_readiness"
    ? verification.recordingBeginsBeforeWalkthrough === true
    : verification.recordingBeginsBeforeReveal === true;
  if(!verification.recordingContinuous || !beginsBeforeRequiredWork)
    blockers.push(proof === "service_readiness"
      ? "The TD could not verify one uninterrupted recording from before the readiness walkthrough began."
      : "The TD could not verify an uninterrupted recording from before case reveal.");
  const requiredWorkVisible = proof === "service_readiness"
    ? verification.requiredDemonstrationSegmentsVisible === true
    : verification.allThreeCasesVisible === true;
  if(!requiredWorkVisible) blockers.push(proof === "service_readiness"
    ? "The TD could not observe every required readiness demonstration segment."
    : "All three system-assigned situations must be observed.");
  if(!verification.environmentAndToolsVisible)
    blockers.push("The Specialist's delivery environment and relevant tools are not sufficiently observable.");
  if(!verification.specialistScreenFaceVoiceObservable)
    blockers.push("The Specialist's screen, face and voice are not sufficiently observable.");
  if(!verification.recordingConsentVerified)
    blockers.push("Recording consent must be verified against the issued assessment declaration.");
  if(!verification.recordingAccessRestricted)
    blockers.push("The original recording link must be demonstrably private to its authorised reviewer.");
  if(proof === "service_readiness" && verification.recordingRetentionConfirmed !== true)
    blockers.push("The TD must confirm the 90-day original recording retention rule.");
  if(!verification.noRealStudentDataOrBystanders)
    blockers.push("Do not approve recordings exposing real student data or unrelated people.");
  if(verification.flaggedCutOrManipulation)
    blockers.push("Suspected cuts, editing or manipulation require integrity review.");
  if(verification.flaggedTechnicalInterruption)
    blockers.push("A recording interruption requires repeat or evidence recovery; it cannot be approved.");
  return blockers;
}
