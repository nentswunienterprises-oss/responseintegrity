import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { displayTopicStability, topicStabilityConfirmationLabel } from "./topicStabilityPresentation";

const sandboxAuthoritySource = readFileSync(
  new URL("../server/sandboxEnvironment.ts", import.meta.url),
  "utf8",
);
const sandboxTopicAuthoritySource = readFileSync(
  new URL("./sandboxTopicAuthority.ts", import.meta.url),
  "utf8",
);
const sandboxTopicMigrationSource = readFileSync(
  new URL("../migrations/20261014013817_sandbox_topic_state_lanes.sql", import.meta.url),
  "utf8",
);
const liveRunnerSource = readFileSync(
  new URL("../client/src/components/tutor/IntroSessionDrillRunner.tsx", import.meta.url),
  "utf8",
);
const sandboxRunnerSource = readFileSync(
  new URL("../client/src/pages/operational/tutor/sandbox-simulation.tsx", import.meta.url),
  "utf8",
);
const introSessionRouteSource = readFileSync(
  new URL("../client/src/components/tutor/IntroSessionRoute.tsx", import.meta.url),
  "utf8",
);
const evidenceDiagnosisRunnerSource = readFileSync(
  new URL("../client/src/components/tutor/EvidenceCompleteDiagnosisRunner.tsx", import.meta.url),
  "utf8",
);
const topicMapSource = readFileSync(
  new URL("../client/src/components/tutor/StudentTopicConditioningDialog.tsx", import.meta.url),
  "utf8",
);
const studentCardSource = readFileSync(
  new URL("../client/src/components/tutor/StudentCard.tsx", import.meta.url),
  "utf8",
);
const studentTopicDialogSource = readFileSync(
  new URL("../client/src/components/tutor/StudentTopicConditioningDialog.tsx", import.meta.url),
  "utf8",
);
const sandboxGuideSource = readFileSync(
  new URL("../client/src/components/tutor/sandboxGuide.ts", import.meta.url),
  "utf8",
);
const sandboxRouteSource = readFileSync(
  new URL("../server/routes/sandboxEnvironment.ts", import.meta.url),
  "utf8",
);
const sandboxEnvironmentSource = readFileSync(
  new URL("../server/sandboxEnvironment.ts", import.meta.url),
  "utf8",
);
const sandboxRediagnosisSource = readFileSync(
  new URL("../server/sandboxRediagnosis.ts", import.meta.url),
  "utf8",
);
const serverRoutesSource = readFileSync(
  new URL("../server/routes.ts", import.meta.url),
  "utf8",
);
const tpsTimingAuthoritySource = readFileSync(
  new URL("../server/tpsTimingAuthority.ts", import.meta.url),
  "utf8",
);
const responseSnapshotCardSource = readFileSync(
  new URL("../client/src/components/tutor/ResponseSnapshotCard.tsx", import.meta.url),
  "utf8",
);
const trainingLiveUiSource = readFileSync(
  new URL("../client/src/components/tutor/TrainingLiveDeliveryUi.tsx", import.meta.url),
  "utf8",
);
const battleTestingSource = readFileSync(
  new URL("../server/battleTesting.ts", import.meta.url),
  "utf8",
);
const capabilitySequencingSource = readFileSync(
  new URL("../server/capabilitySequencing.ts", import.meta.url),
  "utf8",
);
const tdOverviewSource = readFileSync(
  new URL("../client/src/pages/operational/td/specialist-development.tsx", import.meta.url),
  "utf8",
);
const cooPodDetailSource = readFileSync(
  new URL("../client/src/pages/executive/coo/pod-detail.tsx", import.meta.url),
  "utf8",
);
const sandboxReadinessCardSource = readFileSync(
  new URL("../client/src/components/sandbox/SandboxReadinessAssessmentCard.tsx", import.meta.url),
  "utf8",
);

test("legacy high-stability checkpoint is a public High label with explicit confirmation, not state mutation", () => {
  assert.equal(displayTopicStability("High Maintenance"), "High");
  assert.equal(
    topicStabilityConfirmationLabel("High Maintenance", "Clarity"),
    "Phase-exit confirmation required",
  );
  assert.equal(topicStabilityConfirmationLabel("High", "Clarity"), null);
  assert.equal(
    topicStabilityConfirmationLabel("High Maintenance", "Time Pressure Stability"),
    "Transfer evidence must be confirmed",
  );
  assert.match(studentCardSource, /displayTopicStability\(topic\.stability\)/);
  assert.match(studentCardSource, /topicStabilityConfirmationLabel\(topic\.stability, topic\.phase, topic\.progressionAuthority\)/);
  assert.match(topicMapSource, /displayTopicStability\(row\.stability\)/);
  assert.match(topicMapSource, /topicStabilityConfirmationLabel\(row\.stability, row\.phase, row\.progressionAuthority\)/);
  // The next-action engine reads the separate eligibility field through a
  // compatibility adapter, never from a new fabricated stability level.
  assert.match(topicMapSource, /function nextActionStabilityFor\(/);
  assert.match(topicMapSource, /row\.progressionAuthority === "exit_confirmation_eligible"/);
  assert.match(topicMapSource, /getNextActionData\(selectedRow\.phase, nextActionStabilityFor\(selectedRow\)\)/);
  assert.match(topicMapSource, /entry\.seeded\?\.progressionAuthority/);
});

test("selected topic is authoritative for the Sandbox drill and cannot be silently replaced by student-wide Clarity", () => {
  assert.match(topicMapSource, /mode=training&topic=\$\{topicParam\}&phase=\$\{phaseParam\}/);
  assert.match(sandboxRunnerSource, /&topic=\$\{encodeURIComponent\(routeTopic\)\}/);
  assert.match(sandboxAuthoritySource, /selectSandboxTopicTrajectory\(\{/);
  assert.match(sandboxAuthoritySource, /resolveSandboxTopicSeed\(student\.rows\[0\]\?\.concept_mastery, input\.topic\)/);
  assert.match(sandboxAuthoritySource, /sandboxTopicKey\(input\.topic\) !== sandboxTopicKey\(bundle\.trajectory\.active_topic_key\)/);
  assert.match(sandboxAuthoritySource, /canonical_topic_states/);
  assert.match(sandboxAuthoritySource, /specialist_topic_states/);
  assert.match(sandboxAuthoritySource, /AND topic_key = \$2/);
  assert.match(sandboxTopicAuthoritySource, /requiresTargetedRediagnosis === true/);
  assert.match(sandboxAuthoritySource, /if \(row\.topic_key && row\.topic_key !== sandboxTopicKey\(topic\)\) return null/);
  assert.match(sandboxTopicMigrationSource, /history\.entry->>'drillId' = e\.id/);
  assert.match(sandboxTopicMigrationSource, /active_topic_key/);
  assert.match(sandboxTopicMigrationSource, /canonical_topic_states/);
});

test("explicit Sandbox student deep links never silently fall back to a different learner", () => {
  // A Specialist's Pod can be a narrower card projection than the synthetic
  // students authorized in Capability Proof. Do not silently swap identity.
  assert.match(sandboxRunnerSource,
    /const studentId = String\(requestedStudentId \|\| selectedSandboxStudent\?\.id \|\| ""\)/);
  assert.match(sandboxRunnerSource,
    /!requestedStudentId \? sandboxStudents\[0\] \|\| null : null/);
  // The server remains authoritative: a URL alone cannot grant access to a
  // student who is not assigned or is not in a synthetic Sandbox enrollment.
  assert.match(sandboxAuthoritySource,
    /Sandbox student is not assigned to this authenticated Specialist/);
  assert.match(sandboxAuthoritySource,
    /Stateful Sandbox may only run against synthetic Sandbox student accounts/);
  assert.match(sandboxAuthoritySource,
    /The selected Sandbox training lesson could not be found/);
});

test("Sandbox mode uses the existing live-runner route rather than a separate runner flow", () => {
  assert.match(
    liveRunnerSource,
    /import SpecialistSandboxSimulation from "@\/pages\/operational\/tutor\/sandbox-simulation"/,
  );
  assert.match(liveRunnerSource, /\/api\/tutor\/runtime-mode/);
  assert.match(liveRunnerSource, /refetchOnMount: "always"/);
  assert.match(liveRunnerSource, /cache: "no-store"/);
  assert.doesNotMatch(
    liveRunnerSource,
    /headers:\s*HeadersInit\s*=\s*\{\s*"Cache-Control"/,
  );
  assert.match(liveRunnerSource, /runtimeModeLoading \|\| runtimeModeFetching/);
  assert.match(
    liveRunnerSource,
    /operationalMode === "sandbox"[\s\S]*sandboxAssignmentId[\s\S]*requestedMode !== "handover"/,
  );
  assert.match(
    liveRunnerSource,
    /<SpecialistSandboxSimulation[\s\S]*studentIdOverride=\{String\(studentId\)\}[\s\S]*tutorAssignmentIdOverride=\{sandboxAssignmentId\}[\s\S]*operationalModeOverride=\{operationalMode\}[\s\S]*embedded/,
  );
  assert.match(sandboxRouteSource, /app\.get\("\/api\/tutor\/runtime-mode"/);
  assert.match(sandboxRouteSource, /Cache-Control", "no-store, max-age=0"/);
  assert.doesNotMatch(studentCardSource, /handleSandboxGuideAction|case "stateful-sandbox"/);
  assert.ok(studentTopicDialogSource.includes('navigate(`/specialist/intro-session/${studentId}?mode=training&topic=${topicParam}&phase=${phaseParam}&stability=${stabilityParam}${sessionParam}`)'));
  assert.ok(studentTopicDialogSource.includes('&scheduledSessionId=${encodeURIComponent(sessionId)}'));
});

test("evidence diagnosis remains on the evidence-native runner even when the Specialist is in Sandbox", () => {
  assert.match(
    introSessionRouteSource,
    /mode === "diagnosis"[\s\S]*<EvidenceCompleteDiagnosisRunner \/>/,
  );
  assert.doesNotMatch(introSessionRouteSource, /\/api\/tutor\/runtime-mode/);
  assert.doesNotMatch(introSessionRouteSource, /SpecialistSandboxSimulation/);
});

test("Sandbox diagnosis keeps the evidence-native runner and projects private simulated student behavior", () => {
  assert.match(evidenceDiagnosisRunnerSource, /\/api\/tutor\/runtime-mode/);
  assert.match(
    evidenceDiagnosisRunnerSource,
    /\/api\/tutor\/sandbox-live-evidence/,
  );
  assert.match(
    evidenceDiagnosisRunnerSource,
    /<LiveSandboxStudentResponse>[\s\S]*sandboxSimulation\.studentBehavior/,
  );
  assert.match(
    evidenceDiagnosisRunnerSource,
    /runtimeAuthority\?\.operationalMode === "sandbox"[\s\S]*recordSandboxSimulation/,
  );
  assert.match(
    evidenceDiagnosisRunnerSource,
    /const currentProbeDimensions = currentProbe[\s\S]*sandboxSimulation\.observedDimensions/,
  );
  assert.match(evidenceDiagnosisRunnerSource, /currentProbeDimensions\.map\(/);
  assert.match(
    sandboxRediagnosisSource,
    /observedDimensions: selected\.canonicalObservations[\s\S]*input\.scope === "diagnosis"/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /private\.specialist_sandbox_diagnosis_outcomes/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /studentBehavior: projectSandboxLiveBehavior\([\s\S]*behavior: selected\.studentBehavior/,
  );
  assert.doesNotMatch(
    sandboxRediagnosisSource.slice(
      sandboxRediagnosisSource.indexOf("export async function prepareSandboxLiveEvidenceSimulation"),
      sandboxRediagnosisSource.indexOf("export async function submitSandboxLiveEvidenceSimulation"),
    ),
    /canonicalObservations:/,
  );
});

test("saved diagnosis evidence is acknowledged before the next Sandbox response is loaded", () => {
  const saveAndPrefetch = evidenceDiagnosisRunnerSource.slice(
    evidenceDiagnosisRunnerSource.indexOf("const nextState = await postHistory(runId"),
    evidenceDiagnosisRunnerSource.indexOf("} catch (submitError)", evidenceDiagnosisRunnerSource.indexOf("const nextState = await postHistory(runId")),
  );
  assert.match(saveAndPrefetch, /setApiState\(nextState\)/);
  assert.match(saveAndPrefetch, /setSubmitting\(false\);[\s\S]*await loadSandboxSimulation/);
  assert.match(evidenceDiagnosisRunnerSource, /new AbortController\(\)/);
  assert.match(evidenceDiagnosisRunnerSource, /preparing the next Sandbox response timed out/i);
  assert.match(evidenceDiagnosisRunnerSource, /Opportunity \{opportunityNumber\} is saved/);
  assert.match(evidenceDiagnosisRunnerSource, /Retry loading response/);
  assert.match(evidenceDiagnosisRunnerSource, /retrySandboxSimulationLoad/);
});

test("Sandbox Handover stays on the live Handover runner and records one observation at a time", () => {
  assert.match(
    liveRunnerSource,
    /operationalMode === "sandbox"[\s\S]*\(!studentId \|\| !sandboxAssignmentId\)[\s\S]*missing its assignment or student identity/,
  );
  assert.match(
    liveRunnerSource,
    /operationalMode === "sandbox"[\s\S]*requestedMode !== "handover"[\s\S]*<SpecialistSandboxSimulation/,
  );
  assert.match(
    liveRunnerSource,
    /<IntroSessionDrillRunnerCore[\s\S]*sandboxAssignmentId=[\s\S]*operationalMode === "sandbox"/,
  );
  assert.match(liveRunnerSource, /requestedMode !== "handover"/);
  assert.match(
    liveRunnerSource,
    /sandboxHandoverEnabled[\s\S]*\/api\/tutor\/sandbox-live-evidence/,
  );
  assert.match(
    liveRunnerSource,
    /<LiveSandboxStudentResponse>[\s\S]*sandboxHandoverSimulation\.studentBehavior/,
  );
  assert.match(
    liveRunnerSource,
    /isHandoverContinuityVerification && \(!repStarted \|\| !handoverExecutionFinished\)[\s\S]*"hidden"/,
  );
  assert.match(
    liveRunnerSource,
    /isHandoverContinuityVerification && !handoverExecutionFinished[\s\S]*Click Student Finished before recording Handover observations/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /"Time Pressure Stability": "time\.consistency"/,
  );
  assert.match(
    liveRunnerSource,
    /Continuity check · \$\{set\?\.setName \|\| ""\}/,
  );
  assert.match(
    liveRunnerSource,
    /!isHandoverContinuityVerification[\s\S]*<LiveRepContextCard/,
  );
  assert.match(
    liveRunnerSource,
    /!isHandoverContinuityVerification && \([\s\S]*of \{set\?\.reps \?\? 0\}/,
  );

  const verificationPrepStart = liveRunnerSource.indexOf(
    "function buildVerificationPrepSpec",
  );
  const handoverPrepStart = liveRunnerSource.indexOf(
    'if (mode === "handover")',
    verificationPrepStart,
  );
  const handoverPrepEnd = liveRunnerSource.indexOf(
    'title: "Targeted Re-Diagnosis Prep"',
    handoverPrepStart,
  );
  const handoverPrepSource = liveRunnerSource.slice(
    handoverPrepStart,
    handoverPrepEnd,
  );
  assert.doesNotMatch(handoverPrepSource, /\.\.\.verificationRules|\.\.\.phaseRules/);
  assert.doesNotMatch(
    liveRunnerSource,
    /Handover prep is continuity-check prep, not intro prep and not training prep\./,
  );
  assert.match(
    liveRunnerSource,
    /drillMode === "handover" && handoverReDiagnosisMode && showModeInstructions/,
  );
  assert.doesNotMatch(
    liveRunnerSource,
    /drillMode === "handover" && showModeInstructions && \(/,
  );
  const regularHandoverPrep = handoverPrepSource;
  assert.match(
    regularHandoverPrep,
    /record it as not observed[\s\S]*record it as confounded/,
  );

  assert.match(
    liveRunnerSource,
    /const \[handoverObservationIndex, setHandoverObservationIndex\] = useState\(0\)/,
  );
  assert.match(
    liveRunnerSource,
    /observationIndex !== handoverObservationIndex/,
  );
  assert.match(
    liveRunnerSource,
    /Observation \{Math\.min\(handoverObservationIndex \+ 1,[\s\S]*handoverObservationBlock\.length/,
  );
  assert.match(liveRunnerSource, /Previous observation/);
  assert.match(liveRunnerSource, /Next observation/);
  assert.match(liveRunnerSource, /Review Opportunity/);
  assert.match(liveRunnerSource, /Review continuity evidence/);
  assert.match(
    liveRunnerSource,
    /Complete the Handover observation runner and review this opportunity before confirming it/,
  );
  assert.match(
    liveRunnerSource,
    /isHandoverContinuityVerification && !handoverObservationReview[\s\S]*Evaluate Continuity Evidence/,
  );
});

test("generic Sandbox evidence simulation is deterministic for retries and never grants Handover condition integrity without intervention evidence", () => {
  const prepareStart = sandboxRediagnosisSource.indexOf(
    "export async function prepareSandboxLiveEvidenceSimulation",
  );
  const genericEnd = sandboxRediagnosisSource.indexOf(
    "export async function prepareSandboxRediagnosis",
    prepareStart,
  );
  const genericSource = sandboxRediagnosisSource.slice(prepareStart, genericEnd);
  assert.match(genericSource, /earliestUnsupportedCapability: null/);
  assert.doesNotMatch(genericSource, /history\.readiness\.earliestUnsupportedCapability/);
  assert.match(
    genericSource,
    /input\.scope === "diagnosis"[\s\S]*"condition_integrity"/,
  );
});


test("TPS Handover reuses inherited baseline-derived Timer Contract authority", () => {
  assert.match(
    liveRunnerSource,
    /\(isTrainingEvidenceCapture \|\| isHandoverContinuityVerification\)[\s\S]*displayPhase === "Time Pressure Stability"/,
  );
  assert.match(
    liveRunnerSource,
    /isHandoverContinuityVerification && activeTpsPressureLevel === "light_timer"[\s\S]*"time_pressure\.handover_continuity"/,
  );
  assert.match(
    liveRunnerSource,
    /Baseline: \{tpsTimerContract\.baselineSeconds\}s[\s\S]*inherited Timer Contract governs the opportunity/,
  );
  assert.match(
    liveRunnerSource,
    /sandboxHandoverEnabled \? sandboxHandoverSimulation\?\.formId \|\| "sandbox-pending" : "live"/,
  );
  assert.match(
    liveRunnerSource,
    /scope: "handover"[\s\S]*topic: currentTopicName[\s\S]*startingPhase: displayPhase/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /async function ensureSandboxTpsTimerContract/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /deriveTpsTimerContractV1\(snapshot\)/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /persistTpsTimerContract/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /input\.scope === "handover"[\s\S]*input\.startingPhase === "Time Pressure Stability"[\s\S]*ensureSandboxTpsTimerContract/,
  );
  assert.match(
    serverRoutesSource,
    /verificationPhase === "Time Pressure Stability"[\s\S]*loadLatestTpsTimerContract[\s\S]*validateTpsHandoverTimedAttemptLineage/,
  );
  assert.match(
    tpsTimingAuthoritySource,
    /validateTpsHandoverTimedAttemptLineage[\s\S]*time_pressure\.handover_continuity[\s\S]*loadTpsTimedAttemptById/,
  );
});

test("Sandbox Handover projects continuity-native wording instead of diagnosis repeat wording", () => {
  assert.match(
    sandboxRediagnosisSource,
    /function projectSandboxLiveBehavior/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /input\.scope !== "handover" \|\| input\.probeId !== "time\.consistency"/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /repeated timed opportunity[\s\S]*timed continuity opportunity/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /repeated timed response[\s\S]*timed continuity response/,
  );
  assert.match(
    sandboxRediagnosisSource,
    /studentBehavior: projectSandboxLiveBehavior/,
  );
});
test("DB-session proof auth never leaks a stale Supabase bearer into diagnosis or live-runner authority checks", () => {
  assert.match(evidenceDiagnosisRunnerSource, /getAuthMode/);
  assert.match(
    evidenceDiagnosisRunnerSource,
    /if \(!authMode\.dbSessionAuthMode\)[\s\S]*supabase\.auth\.getSession/,
  );
  assert.match(liveRunnerSource, /getAuthMode/);
  assert.match(
    liveRunnerSource,
    /if \(!authMode\.dbSessionAuthMode\)[\s\S]*supabase\.auth\.getSession/,
  );
});

test("embedded Sandbox live runner is locked to the route student and still renders simulated behaviour", () => {
  assert.match(
    sandboxRunnerSource,
    /studentIdOverride \|\| searchParams\.get\("studentId"\)/,
  );
  assert.match(sandboxRunnerSource, /tutorAssignmentIdOverride/);
  assert.match(sandboxRunnerSource, /operationalModeOverride/);
  assert.match(
    sandboxRunnerSource,
    /const studentId = String\(requestedStudentId \|\| selectedSandboxStudent\?\.id \|\| ""\)/,
  );
  assert.match(sandboxRunnerSource, /enabled: requiresPodData/);
  assert.match(sandboxRunnerSource, /LiveSandboxStudentResponse/);
  assert.match(trainingLiveUiSource, /Simulated student response/);
  assert.match(sandboxRunnerSource, /studentBehavior/);
});

test("Sandbox evidence exceptions never force a hidden behavior guess", () => {
  assert.match(
    sandboxRunnerSource,
    /allowEvidenceExceptionWithoutOption/,
  );
  assert.match(
    sandboxRunnerSource,
    /selection\?\.evidenceStatus === "observed"[\s\S]{0,160}selection\.optionId/,
  );
  assert.match(
    trainingLiveUiSource,
    /No behavior option is required when the evidence itself was not interpretable/,
  );
  assert.match(
    trainingLiveUiSource,
    /status === "observed" \|\| !allowEvidenceExceptionWithoutOption/,
  );
});

test("Sandbox rep submission swaps to the authoritative next form without replaying the old rep", () => {
  assert.match(
    sandboxEnvironmentSource,
    /const nextEnvironment = await prepareSandboxEnvironment\([\s\S]*nextEnvironment,/,
  );
  assert.match(
    sandboxRunnerSource,
    /queryClient\.setQueryData<EnvironmentForm>\([\s\S]*environmentQueryKey,[\s\S]*result\.nextEnvironment/,
  );

  const successStart = sandboxRunnerSource.indexOf("onSuccess: async (result) => {", sandboxRunnerSource.indexOf("const submitRep = useMutation"));
  const successEnd = sandboxRunnerSource.indexOf("    },\n  });", successStart);
  const successSource = sandboxRunnerSource.slice(successStart, successEnd);
  assert.ok(
    successSource.indexOf("queryClient.setQueryData<EnvironmentForm>") <
      successSource.indexOf("setRepStarted(false)"),
    "The next authoritative form must enter the cache before the completed rep UI resets.",
  );
});

test("completed Sandbox training uses the live Response Snapshot completion contract", () => {
  assert.match(sandboxRunnerSource, /"session_complete"/);
  assert.match(sandboxRunnerSource, /Training session complete/);
  assert.doesNotMatch(sandboxRunnerSource, /Sandbox session complete/);
  assert.match(sandboxRunnerSource, /<ResponseSnapshotCard snapshot=\{snapshot\}/);
  assert.match(sandboxRunnerSource, /System Direction/);
  assert.match(responseSnapshotCardSource, /What This Drill Tested/);
  assert.match(responseSnapshotCardSource, /Drill Evidence/);
  assert.match(responseSnapshotCardSource, /summarizeSnapshotEvidenceMix/);
  assert.match(responseSnapshotCardSource, /formatSnapshotEvidenceClassLabel/);
  assert.doesNotMatch(responseSnapshotCardSource, /snapshot\.drill\.responseLabel/);
  assert.doesNotMatch(responseSnapshotCardSource, /rep\.responseLabel/);
  assert.doesNotMatch(sandboxRunnerSource, /Start Sandbox session \{/);
  assert.match(sandboxRunnerSource, /The next Sandbox session starts from the next confirmed weekly lesson/);
  assert.match(sandboxRunnerSource, /Return to Pod/);
  assert.match(sandboxRunnerSource, /searchParams\.get\("sandboxSession"\)/);
  assert.match(
    sandboxRunnerSource,
    /requestedSandboxSessionNumber[\s\S]*sessionNumber=/,
  );
  assert.match(sandboxRouteSource, /requestedSessionNumber/);
  assert.match(sandboxRouteSource, /req\.query\.sessionNumber/);
});

test("Sandbox trajectory initialization is serialized across environment and history requests", () => {
  assert.match(
    sandboxEnvironmentSource,
    /pg_advisory_xact_lock\(hashtextextended\(\$1, 0\)\)/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /const lockedExisting = await client\.query\(selectSql, selectParams\)/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /Both the environment form and history can initialize at the same time/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /sandbox-profile-allocation[\s\S]*selectSandboxBehaviorProfileSeed/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /existing\.tutor_assignment_id = \$1[\s\S]*existing\.id <> \$5/,
  );
});

test("stateful Sandbox surfaces the actual environment request failure", () => {
  assert.match(
    sandboxRunnerSource,
    /environmentQuery\.error instanceof Error[\s\S]*environmentQuery\.error\.message/,
  );
});

test("a newly confirmed Sandbox lesson overrides the previous completion boundary", () => {
  assert.match(
    sandboxEnvironmentSource,
    /const hasActiveBoundScheduledLesson =[\s\S]*\["confirmed", "ready", "live"\]\.includes/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /completedBoundary[\s\S]*!requestedCurrentSession[\s\S]*!hasActiveBoundScheduledLesson/,
  );
});

test("Sandbox completion is bound to the exact confirmed scheduled lesson", () => {
  assert.match(sandboxRunnerSource, /searchParams\.get\("scheduledSessionId"\)/);
  assert.match(
    sandboxRunnerSource,
    /scheduledSessionId \? `&scheduledSessionId=\$\{encodeURIComponent\(scheduledSessionId\)\}`/,
  );
  assert.match(sandboxRunnerSource, /\.\.\.\(scheduledSessionId \? \{ scheduledSessionId \} : \{\}\)/);
  assert.match(sandboxRouteSource, /req\.query\.scheduledSessionId/);
  assert.match(sandboxRouteSource, /scheduledSessionId: payload\.scheduledSessionId \|\| null/);
  assert.match(sandboxEnvironmentSource, /loadSandboxScheduledTrainingSession/);
  assert.match(
    sandboxEnvironmentSource,
    /Start Sandbox Training from a confirmed weekly lesson/,
  );
  assert.match(
    sandboxEnvironmentSource,
    /This Sandbox lesson is already complete\. Return to the Pod/,
  );
  assert.match(sandboxEnvironmentSource, /completeSandboxScheduledTrainingSession/);
  assert.match(sandboxEnvironmentSource, /UPDATE public\.scheduled_sessions[\s\S]*status = 'completed'/);
  assert.match(sandboxEnvironmentSource, /event_type[\s\S]*'sandbox_training_completed'/);
  assert.match(sandboxEnvironmentSource, /billing_impact[\s\S]*'consume'/);
});

test("Sandbox Response Snapshot resolves the same current Training schema used by the live runner", () => {
  const snapshotStart = sandboxEnvironmentSource.indexOf(
    "function buildSandboxResponseSnapshot",
  );
  const snapshotEnd = sandboxEnvironmentSource.indexOf(
    "async function loadActiveEnvironmentBank",
    snapshotStart,
  );
  const snapshotSource = sandboxEnvironmentSource.slice(snapshotStart, snapshotEnd);

  assert.match(
    snapshotSource,
    /const schema = getDrillSchemaDefinition\("training", input\.phase\)/,
  );
  assert.doesNotMatch(snapshotSource, /trainingSchemaVersionForSandboxBank/);
  assert.match(
    snapshotSource,
    /Sandbox Response Snapshot could not resolve current Training evidence/,
  );
});

test("Sandbox System Direction uses only previous same-topic evidence for Before", () => {
  const history = sandboxEnvironmentSource.slice(
    sandboxEnvironmentSource.indexOf("async function previousCompletedSessionBoundary"),
    sandboxEnvironmentSource.indexOf("async function loadCapabilityOccurrences"),
  );
  assert.match(history, /LEFT JOIN LATERAL/);
  assert.match(history, /prior\.topic_key = current\.topic_key/);
  assert.match(history, /prior\.session_number < current\.session_number/);
  assert.match(history, /ORDER BY prior\.session_number DESC/);
  assert.match(history, /deriveSandboxSameTopicSnapshotBefore/);
  assert.doesNotMatch(history, /previous\.session_number = current\.session_number - 1/);
  assert.doesNotMatch(history, /\|\| completedPhase/);
  assert.match(sandboxEnvironmentSource, /previous\.specialist_authority AS previous_specialist_authority/);
  assert.match(
    sandboxRunnerSource,
    /snapshot\.engineOutcomeRef\.stabilityBefore/,
  );
  assert.match(sandboxRunnerSource, /NEXT_ACTION_ENGINE/);
  assert.match(sandboxRunnerSource, /Next Session Focus/);
  assert.doesNotMatch(
    sandboxRunnerSource.slice(
      sandboxRunnerSource.indexOf('if \(form.status === "session_complete"'),
      sandboxRunnerSource.indexOf("if (embedded)", sandboxRunnerSource.indexOf('if \(form.status === "session_complete"')),
    ),
    /Next Focus[\s\S]*authority\.reason/,
  );
});

test("Sandbox Response Snapshot is derived from Specialist-recorded evidence, not hidden canonical truth", () => {
  assert.match(sandboxEnvironmentSource, /buildSandboxResponseSnapshot/);
  assert.match(sandboxEnvironmentSource, /turn\.specialistObservations/);
  assert.match(sandboxEnvironmentSource, /resolveEvidenceSelection/);
  assert.match(sandboxEnvironmentSource, /buildResponseSnapshotV1/);
  assert.doesNotMatch(
    sandboxEnvironmentSource.slice(
      sandboxEnvironmentSource.indexOf("function buildSandboxResponseSnapshot"),
      sandboxEnvironmentSource.indexOf("async function loadActiveEnvironmentBank"),
    ),
    /canonicalObservations/,
  );
});

test("emergency Pod respects mixed student ID column types", () => {
  assert.match(
    serverRoutesSource,
    /FROM public\.training_session_runs[\s\S]*student_id = ANY\(\$2::uuid\[\]\)/,
  );
  assert.match(
    serverRoutesSource,
    /FROM public\.specialist_sandbox_session_evaluations[\s\S]*student_id = ANY\(\$2::text\[\]\)/,
  );
  assert.match(
    serverRoutesSource,
    /FROM public\.specialist_sandbox_trajectories[\s\S]*student_id = ANY\(\$2::text\[\]\)/,
  );
});

test("Sandbox Program Progress counts completed stateful sessions and carries visible Specialist state", () => {
  assert.match(studentCardSource, /const sessionProgress = isSandboxStudent[\s\S]*countedProgramProgress/);
  assert.match(serverRoutesSource, /specialist_sandbox_session_evaluations/);
  assert.match(serverRoutesSource, /sandbox-session:/);
  assert.match(serverRoutesSource, /specialist_phase, specialist_stability/);
  assert.match(serverRoutesSource, /certificationMode !== "sandbox"/);
});

test("completion-time Sandbox consumption cannot double-count the same scheduled lesson later", () => {
  assert.match(
    serverRoutesSource,
    /select\("session_id, credits_delta, billing_impact"\)/,
  );
  assert.match(
    serverRoutesSource,
    /completedSessionKeys\.has\(`training:\$\{sessionId\}`\)/,
  );
});

test("ordinary Training and embedded Sandbox share the same live-delivery UI primitives", () => {
  assert.match(liveRunnerSource, /LiveRepContextCard/);
  assert.match(liveRunnerSource, /LiveSupportPanel/);
  assert.match(liveRunnerSource, /LiveObservationField/);
  assert.match(sandboxRunnerSource, /LiveRepContextCard/);
  assert.match(sandboxRunnerSource, /LiveSupportPanel/);
  assert.match(sandboxRunnerSource, /LiveObservationField/);
  assert.match(sandboxRunnerSource, /LiveRepStage/);
  assert.match(sandboxRunnerSource, /Begin Rep/);
  assert.match(trainingLiveUiSource, /Simulated student response/);
  assert.match(trainingLiveUiSource, /Support used in this rep/);
});

test("Sandbox guide names the stateful experience as the normal live runner", () => {
  assert.ok(sandboxGuideSource.includes('title: "13. Run the live training session"'));
  assert.match(sandboxGuideSource, /start the session through the confirmed weekly lesson in the normal Sessions flow/);
  assert.doesNotMatch(sandboxGuideSource, /actionLabel|action:/);
  assert.ok(!studentCardSource.includes("handleSandboxGuideAction"));
  assert.match(studentTopicDialogSource, /Start Session/);
  assert.ok(studentTopicDialogSource.includes('const sessionParam = sessionId ? `&scheduledSessionId=${encodeURIComponent(sessionId)}` : ""'));
});

test("Sandbox Specialist evaluation is system-derived and TD-owned, not COO-owned", () => {
  assert.match(serverRoutesSource, /"\/api\/td\/tutors\/:tutorId\/sandbox-readiness"/);
  assert.match(
    serverRoutesSource,
    /"\/api\/td\/tutors\/:tutorId\/sandbox-readiness-assessment"/,
  );
  assert.match(
    serverRoutesSource,
    /requireRole\(\["td"\]\)[\s\S]*getTDAccessibleTutorIds/,
  );
  assert.doesNotMatch(
    serverRoutesSource,
    /"\/api\/coo\/tutors\/:tutorId\/sandbox-mock-assessment"/,
  );
  assert.match(
    serverRoutesSource,
    /getSandboxCapabilityReadiness\([\s\S]*systemPracticalsReady/,
  );

  assert.match(tdOverviewSource, /SandboxReadinessAssessmentCard/);
  assert.match(sandboxReadinessCardSource, /Sandbox Specialist Evaluation/);
  assert.match(sandboxReadinessCardSource, /TD Readiness Review/);
  assert.match(sandboxReadinessCardSource, /Ready for Practicals/);
  assert.match(sandboxReadinessCardSource, /Approve for Practicals/);
  assert.doesNotMatch(cooPodDetailSource, /SandboxMockGateCard/);
});

test("Sandbox readiness never skips Practicals by promoting directly to Trial", () => {
  assert.match(
    sandboxEnvironmentSource,
    /practicalsReady:[\s\S]*automaticTransition: false[\s\S]*nextStage: "practicals"/,
  );
  assert.match(
    serverRoutesSource,
    /nextStage: "practicals" as const[\s\S]*automaticTransition: false as const/,
  );
  assert.doesNotMatch(
    serverRoutesSource,
    /recordSandboxMockAssessment\(/,
  );

  const deriveModeStart = battleTestingSource.indexOf(
    "function deriveTutorTrainingMode",
  );
  const deriveModeEnd = battleTestingSource.indexOf(
    "export function deriveTutorAuditStateFromProgress",
    deriveModeStart,
  );
  const deriveModeSource = battleTestingSource.slice(
    deriveModeStart,
    deriveModeEnd,
  );
  assert.doesNotMatch(
    deriveModeSource,
    /if \(transformationComplete(?: && sessionComplete)?\) return "sandbox"/,
  );
  assert.match(
    deriveModeSource,
    /Legacy Battle Testing remains a health\/history surface[\s\S]*return "training"/,
  );
  assert.match(
    capabilitySequencingSource,
    /isCapabilityTransformationSandboxReady[\s\S]*reconcileCapabilitySandboxAuthority/,
  );
  assert.match(
    capabilitySequencingSource,
    /operational_mode = 'sandbox'/,
  );
  assert.doesNotMatch(
    deriveModeSource,
    /sandboxMockPassed[\s\S]*return "trial"/,
  );
});

test("Sandbox V2 Diagnosis and Handover POST compare the exact visible profile-weighted outcome", () => {
  const prepare = sandboxRediagnosisSource.slice(
    sandboxRediagnosisSource.indexOf("export async function prepareSandboxLiveEvidenceSimulation"),
    sandboxRediagnosisSource.indexOf("export async function submitSandboxLiveEvidenceSimulation"),
  );
  const submit = sandboxRediagnosisSource.slice(
    sandboxRediagnosisSource.indexOf("export async function submitSandboxLiveEvidenceSimulation"),
    sandboxRediagnosisSource.indexOf("export async function prepareSandboxRediagnosis"),
  );
  for(const body of [prepare, submit]){
    assert.match(body, /selectSandboxDiagnosisOutcome\(\{/);
    assert.match(body, /profileSeed: truth\.trajectory_seed/);
    assert.match(body, /behaviorModelVersion: truth\.behavior_model_version/);
  }
  assert.match(submit,/const expectedDimensionIds = selected\.canonicalObservations/);
  assert.match(submit,/input\.scope === "diagnosis" \|\|/);
  assert.match(submit,/DIAGNOSIS_OBSERVATION_MATRIX\[dimensionId\]\.phase === input\.startingPhase/);
  assert.doesNotMatch(submit,/const prescribedDimensions =\s*DIAGNOSIS_PROBES/);
  assert.ok(!submit.includes(".filter((dimension) => dimension.phase === input.startingPhase)"),
    "A single Handover observation cannot certify repeatability without a repeat opportunity");
});

test("Sandbox filters retired fictional incidents only when preparing a new rep", () => {
  const loader = sandboxAuthoritySource.slice(
    sandboxAuthoritySource.indexOf("async function loadRepOutcomes"),
    sandboxAuthoritySource.indexOf("function projectRepFields"),
  );
  assert.match(loader,
    /isAuthoredSandboxOutcomeEligible\(\{[\s\S]*?behaviorModelVersion: input\.behaviorModelVersion,[\s\S]*?outcomeKey: storedDefinition\.key,[\s\S]*?trajectoryClass: storedDefinition\.trajectoryClass,/,
    "Selection must delegate V1 and V2 incident eligibility to the tested model-specific policy.");
  const filterPosition = loader.indexOf("if (!isAuthoredSandboxOutcomeEligible(");
  const projectionPosition = loader.indexOf("projectSandboxOutcomeToCurrentTrainingContract(");
  assert.ok(filterPosition >= 0 && projectionPosition > filterPosition,
    "Retired incidents must be rejected before producing a new student response.");
  assert.doesNotMatch(loader, /DELETE FROM|UPDATE public\.specialist_sandbox_rep_events/,
    "Authoring policy must not alter any previously recorded V1 rep.");
  assert.match(sandboxAuthoritySource, /v1-retired-fictional-exceptions-v1/,
    "Stale, pre-correction V1 forms must be invalidated.");
  // Learner identity and booking authority remain unchanged.
  assert.match(sandboxAuthoritySource, /assertSandboxAccess/);
  assert.match(sandboxAuthoritySource, /loadSandboxScheduledTrainingSession/);
});

test("Sandbox history stays separate from the current package balance in the student card", () => {
  assert.match(
    studentCardSource,
    /const countedProgramProgress =[\s\S]*student\.sessionProgress/,
  );
  assert.match(
    studentCardSource,
    /resolveTrainingPackageProgressSummary\(trainingSessionsData\?\.monthlyQuota\)/,
  );
  assert.match(
    studentCardSource,
    /const sessionProgress = isSandboxStudent\s*\? sandboxPackage\?\.sessionsUsed/,
  );
  assert.match(
    studentCardSource,
    /const sessionsRemaining = isSandboxStudent\s*\? sandboxPackage\?\.sessionsRemaining/,
  );
  assert.match(studentCardSource, /const progressLabel = isSandboxStudent \? "Current Package"/);
  assert.match(studentCardSource, /Package balance is unavailable or inconsistent/);
  assert.match(studentTopicDialogSource, /monthlyQuota: trainingSessionsData\?\.monthlyQuota/);
  assert.match(serverRoutesSource, /specialist_sandbox_session_evaluations/);
  assert.match(serverRoutesSource, /sandbox-session:/);
  assert.match(serverRoutesSource, /specialist_phase, specialist_stability/);
  assert.match(serverRoutesSource, /certificationMode !== "sandbox"/);
});


test("required re-diagnosis launches the owner of the active operational lane", () => {
  assert.match(topicMapSource, /\/specialist\/intro-session\/\$\{studentId\}\?topic=\$\{topicParam\}&phase=\$\{rediagnosisPhaseParam\}&stability=\$\{stabilityParam\}&context=training&rediagnosis=1/);
  assert.match(sandboxRouteSource, /prepareSandboxRediagnosis/);
  assert.match(sandboxRouteSource, /continueSandboxDiagnosis/);
  assert.match(sandboxRouteSource, /submitSandboxRediagnosisProbe/);
  assert.match(
    sandboxRediagnosisSource,
    /specialist_sandbox_rediagnosis_runs[\s\S]*status='completed'[\s\S]*deriveDiagnosisTpsTimerContract[\s\S]*persistTpsTimerContract/,
    "a completed clean re-diagnosis persists its timer lineage in the rediagnosis authority",
  );
  assert.match(
    sandboxRediagnosisSource,
    /completedPlacementNeedsTimer[\s\S]*deriveDiagnosisTpsTimerContract[\s\S]*persistTpsTimerContract/,
    "new completed re-diagnoses persist timing authority before ordinary Training resumes",
  );
  assert.match(sandboxRediagnosisSource, /canonical_targeted_rediagnosis_phase/);
  assert.match(
    sandboxRediagnosisSource,
    /canonical_phase === "Time Pressure Stability"[\s\S]{0,120}\? "Structured Execution"/,
  );
  const start = topicMapSource.indexOf("      const topicParam = encodeURIComponent(topicState.topic);");
  const end = topicMapSource.indexOf("\n    }", start);
  assert.ok(start >= 0 && end > start);
  const launch = new Function("topicState", "studentId", "sessionId", "isSandboxMode",
    "setSessionTopicsModalOpen", "navigate", topicMapSource.slice(start, end));
  const topicState = { topic: "Quadratic equations", phase: "Structured Execution", stability: "High",
    hasObservedState: true, requiresTargetedRediagnosis: true, targetedRediagnosisStartPhase: "Clarity" };
  for (const sandbox of [true, false]) {
    let destination = "";
    launch(topicState, "owned-student", "confirmed-booking", sandbox, () => {}, (url: string) => { destination = url; });
    const url = new URL(destination, "https://preview.example");
    assert.equal(url.pathname, "/specialist/intro-session/owned-student");
    assert.equal(url.searchParams.get("topic"), "Quadratic equations");
    assert.equal(url.searchParams.get("scheduledSessionId"), "confirmed-booking");
    if (sandbox) {
      assert.equal(url.searchParams.get("mode"), "training", "stateful runner owns Sandbox re-diagnosis and both lanes");
      assert.equal(url.searchParams.get("rediagnosis"), null);
    } else {
      assert.equal(url.searchParams.get("rediagnosis"), "1");
      assert.equal(url.searchParams.get("phase"), "Clarity");
      assert.equal(url.searchParams.get("context"), "training");
    }
  }
});
