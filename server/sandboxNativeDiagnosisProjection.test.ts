import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { DIAGNOSIS_PROBES, DIAGNOSIS_PROBE_EXECUTION_PROTOCOLS } from "../shared/evidenceCompleteDiagnosis";
import { DIAGNOSIS_OBSERVATION_MATRIX } from "../shared/diagnosisObservationMatrix";
import type { SandboxDiagnosisOutcomeDefinition } from "../shared/sandboxDiagnosisEnvironment";
import { projectSandboxNativeDiagnosisOutcome } from "./sandboxNativeDiagnosisProjection";
import { compareSandboxDiagnosisProbe } from "../shared/sandboxDiagnosisEnvironment";

function fixture(probeId: SandboxDiagnosisOutcomeDefinition["probeId"], behaviorClass = "supported") {
  return {
    key: "synthetic-protocol-contract", version: 1, probeId,
    studentBehavior: "The response was broadly usable.",
    canonicalObservations: DIAGNOSIS_PROBES[probeId].dimensions.map(dimensionId => ({
      dimensionId,
      behaviorId: DIAGNOSIS_OBSERVATION_MATRIX[dimensionId].options.find(o => o.behaviorClass === behaviorClass)!.id,
    })),
    trajectoryClass: "supported", weight: 1, simulatedElapsedSeconds: 48,
  } satisfies SandboxDiagnosisOutcomeDefinition;
}

test("independent native probe cannot demand unelicited vocabulary or explanation", () => {
  const original = fixture("stack.normal_independent");
  const before = JSON.stringify(original);
  const result = projectSandboxNativeDiagnosisOutcome(original);
  for (const dimensionId of ["clarity.vocabulary", "clarity.reason"]) {
    assert.equal(result.canonicalObservations.find(o => o.dimensionId === dimensionId)?.behaviorId, "not_observed");
  }
  for (const observation of original.canonicalObservations.filter(o => !["clarity.vocabulary", "clarity.reason"].includes(o.dimensionId))) {
    assert.deepEqual(result.canonicalObservations.find(o => o.dimensionId === observation.dimensionId), observation);
  }
  assert.match(JSON.stringify(DIAGNOSIS_PROBE_EXECUTION_PROTOCOLS["stack.normal_independent"]), /Do not ask what method/);
  assert.match(result.studentBehavior, /neither is established by the working alone/);
  assert.equal(JSON.stringify(original), before, "Do not mutate issued/historical definitions");
});

test("V2 Untimed Challenge retains continuous prose and exposes every scored dimension", () => {
  for (const probeId of Object.keys(DIAGNOSIS_PROBES) as Array<SandboxDiagnosisOutcomeDefinition["probeId"]>) {
    const original = fixture(probeId, "near_stable");
    const result = projectSandboxNativeDiagnosisOutcome(original);
    if (probeId !== "stack.normal_independent") assert.deepEqual(result.canonicalObservations, original.canonicalObservations);
    assert.ok(result.studentBehavior.startsWith("Simulated response evidence:"), "Build the displayed response from canonical observations");
    for (const observation of result.canonicalObservations) {
      assert.ok(!result.studentBehavior.includes(observation.behaviorId), "Private behavior IDs must not enter the narrative");
    }
    if (probeId === "stack.challenge_no_timer") {
      const v2 = { ...original, version: 2 };
      const projected = projectSandboxNativeDiagnosisOutcome(v2);
      assert.ok(projected.studentBehavior.startsWith("Simulated response evidence:"));
      for (const observation of v2.canonicalObservations) {
        const dimension = DIAGNOSIS_OBSERVATION_MATRIX[observation.dimensionId];
        const option = dimension.options.find(o => o.id === observation.behaviorId)!;
        assert.ok(projected.studentBehavior.includes(option.detail), "A version number must not hide scored behavior");
        assert.ok(projected.studentBehavior.includes(dimension.label + ":"), "Label each scored behavior so the displayed response is auditable");
      }
      assert.deepEqual(projected.canonicalObservations, v2.canonicalObservations);
      assert.equal(projectSandboxNativeDiagnosisOutcome({ ...v2, studentBehavior: projected.studentBehavior }).studentBehavior,
        projected.studentBehavior, "Do not duplicate already complete behavioral prose");
      assert.notEqual(result.studentBehavior, original.studentBehavior, "The displayed response must not inherit potentially contradictory authored prose");
    } else if (probeId !== "stack.normal_independent") {
      for (const observation of result.canonicalObservations) {
        const option = DIAGNOSIS_OBSERVATION_MATRIX[observation.dimensionId].options.find(o => o.id === observation.behaviorId)!;
        assert.ok(result.studentBehavior.includes(option.detail), "Observed dimensions remain represented in narrative");
      }
    }
  }
});


test("simulated response cannot contradict canonical scored observations", () => {
  const base = fixture("stack.challenge_no_timer", "supported");
  const outcome: SandboxDiagnosisOutcomeDefinition = {
    ...base,
    studentBehavior: "The student keeps every step structured and begins independently.",
    canonicalObservations: base.canonicalObservations.map(observation =>
      observation.dimensionId === "execution.start"
        ? { ...observation, behaviorId: "guessing_or_disordered_start" }
        : observation.dimensionId === "execution.step_discipline"
          ? { ...observation, behaviorId: "material_step_drift" }
          : observation,
    ),
  };
  const projected = projectSandboxNativeDiagnosisOutcome(outcome);
  assert.doesNotMatch(projected.studentBehavior, /keeps every step structured|begins independently/i);
  for (const observation of projected.canonicalObservations) {
    const option = DIAGNOSIS_OBSERVATION_MATRIX[observation.dimensionId].options.find(
      candidate => candidate.id === observation.behaviorId,
    )!;
    assert.ok(projected.studentBehavior.includes(option.detail));
  }
});

test("prepare and submit share projected truth and invalidate older issued forms", () => {
  const source = readFileSync(new URL("./sandboxRediagnosis.ts", import.meta.url), "utf8");
  const native = source.slice(source.indexOf("export async function prepareSandboxLiveEvidenceSimulation"));
  assert.equal((native.match(/projectSandboxNativeDiagnosisOutcome\(selectSandboxDiagnosisOutcome\(/g) || []).length, 2);
  assert.match(native, /"native-protocol-v" \+ SANDBOX_NATIVE_DIAGNOSIS_PROTOCOL_VERSION/);
  assert.match(native, /prepared.formId !== input.formId[\s\S]*opportunity is stale/);
});

test("every probe and response class exposes its graded evidence without changing authored truth", () => {
  for (const probeId of Object.keys(DIAGNOSIS_PROBES) as Array<SandboxDiagnosisOutcomeDefinition["probeId"]>) {
    for (const behaviorClass of ["supported", "near_stable", "conditional", "breakdown"] as const) {
      for (const version of [1, 2]) {
        const original = { ...fixture(probeId, behaviorClass), version, trajectoryClass: behaviorClass };
        const snapshot = structuredClone(original);
        const projected = projectSandboxNativeDiagnosisOutcome(original);
        // Reconstruct only from the public narrative/protocol, independently
        // of the authored answer selected above.
        const observations = DIAGNOSIS_PROBES[probeId].dimensions.map(dimensionId => {
          if (probeId === "stack.normal_independent" && ["clarity.vocabulary", "clarity.reason"].includes(dimensionId)) {
            return { dimensionId, behaviorId: "not_observed" };
          }
          const matches = DIAGNOSIS_OBSERVATION_MATRIX[dimensionId].options.filter(option => projected.studentBehavior.includes(option.detail));
          assert.equal(matches.length, 1, `${probeId}/${behaviorClass}/v${version}/${dimensionId} must be unambiguous`);
          return { dimensionId, behaviorId: matches[0].id };
        });
        assert.equal(compareSandboxDiagnosisProbe({ sequenceNumber: 1, sessionNumber: 1, phase: "Clarity", outcome: projected,
          submitted: { probeId, supportEvent: "none", observations } }).observationExact, true);
        assert.deepEqual(original, snapshot, "Keep historical authored evidence immutable");
      }
    }
  }
});

test("first native Diagnosis initializes only an owned Sandbox trajectory before loading it", () => {
  const source = readFileSync(new URL("./sandboxRediagnosis.ts", import.meta.url), "utf8");
  const native = source.slice(source.indexOf("export async function prepareSandboxLiveEvidenceSimulation"));
  assert.match(native, /await assertSandboxAccess\(input\);[\s\S]*?const initializedTrajectoryId = input.scope === "diagnosis"[\s\S]*?await initializeSandboxNativeEvidenceTrajectory\(input\)[\s\S]*?loadTrajectory\(\{[\s\S]*?trajectoryId: initializedTrajectoryId/);
  assert.match(native, /trajectoryId: prepared.trajectoryId/);
  const environment = readFileSync(new URL("./sandboxEnvironment.ts", import.meta.url), "utf8");
  const history = environment.slice(environment.indexOf("export async function getSandboxEnvironmentHistory"));
  assert.match(history, /bankVersion\?: number/);
  assert.match(history, /loadEnvironmentBankVersion\(DEFAULT_SANDBOX_ENVIRONMENT_BANK_KEY, input.bankVersion\)/);
  const planner = source.slice(source.indexOf("async function plan("), source.indexOf("function projectProbe("));
  assert.match(planner, /getSandboxEnvironmentHistory\(\{ \.\.\.input, bankVersion: trajectory.bank_version \}\)/);
  const initialize = environment.slice(environment.indexOf("export async function initializeSandboxNativeEvidenceTrajectory"), environment.indexOf("export async function getSandboxEnvironmentHistory"));
  assert.match(initialize, /await assertSandboxAccess\(input\)/);
  assert.match(initialize, /loadActiveEnvironmentBank/);
  assert.match(initialize, /const bundle = await ensureTrajectory\(\{ \.\.\.input, bank \}\)/);
  assert.match(initialize, /return bundle\.trajectory\.id/);
  assert.ok(!/INSERT|UPDATE|DELETE|recordSandbox|submitSandbox/.test(initialize));
  const allocation = environment.slice(
    environment.indexOf("const existingProfileSeeds"),
    environment.indexOf("function scoredTrainingSets", environment.indexOf("const existingProfileSeeds")),
  );
  assert.match(allocation, /has_confirmed_training_booking/);
  assert.match(allocation, /active_topic_key/);
  assert.match(allocation, /public\.scheduled_sessions booked[\s\S]*booked\.status IN \\('confirmed', 'ready', 'live'\\)[\s\S]*booked\.parent_confirmed = TRUE[\s\S]*booked\.tutor_confirmed = TRUE/);
  assert.match(allocation, /const eligibleRecoverySeeds = existingProfileSeeds\.rows\.flatMap/);
  assert.match(allocation, /sandboxDevelopmentRecoveryLesson\([\s\S]*recoveryCoverageUnmet: true/);
  assert.match(allocation, /sandboxPrerequisiteAllocationPreference\(\{ activeSeeds: eligibleRecoverySeeds/);
});

test("stateful targeted re-diagnosis scores honest protocol boundaries and versions its form", () => {
  const original = fixture("stack.normal_independent", "near_stable");
  const projected = projectSandboxNativeDiagnosisOutcome(original);
  const result = compareSandboxDiagnosisProbe({
    sequenceNumber: 1, sessionNumber: 5, phase: "Structured Execution", outcome: projected,
    submitted: { probeId: original.probeId, supportEvent: "none", observations: projected.canonicalObservations },
  });
  assert.equal(result.observationExact, true);
  assert.equal(result.conditionConformed, true);
  assert.equal(result.matchingObservations, 7);
  const source = readFileSync(new URL("./sandboxRediagnosis.ts", import.meta.url), "utf8");
  const planner = source.slice(source.indexOf("async function plan("), source.indexOf("function projectProbe("));
  assert.match(planner, /projectSandboxNativeDiagnosisOutcome\(selectSandboxDiagnosisOutcome\(/);
  assert.match(planner, /"native-protocol-v" \+ SANDBOX_NATIVE_DIAGNOSIS_PROTOCOL_VERSION/);
});


test("staged bank versions cannot be selected for new Sandbox work and V4 retains V1 Training schema", () => {
  const environment = readFileSync(new URL("./sandboxEnvironment.ts", import.meta.url), "utf8");
  const schemaMap = environment.slice(
    environment.indexOf("const SANDBOX_BANK_TRAINING_SCHEMA_VERSION"),
    environment.indexOf("const trainingSchemaVersionForSandboxBank"),
  );
  assert.match(schemaMap, /4:\s*1/);
  const activeLoader = environment.slice(
    environment.indexOf("async function loadActiveEnvironmentBank"),
    environment.indexOf("const jsonStringArray", environment.indexOf("async function loadActiveEnvironmentBank")),
  );
  assert.match(activeLoader, /active = true[\s\S]*runtimeEligible[\s\S]*= true/);
  assert.match(environment, /async function loadEnvironmentBankVersion[\s\S]*WHERE bank_key = \$1 AND bank_version = \$2/);
});

test("trajectory preference ignores active banks fenced off from runtime selection", () => {
  const lookup = readFileSync(new URL("./sandboxRediagnosisTrajectoryLookup.ts", import.meta.url), "utf8");
  const activeVersion = lookup.slice(
    lookup.indexOf("SELECT bank_version FROM private.specialist_sandbox_environment_banks"),
    lookup.indexOf(") THEN 2"),
  );
  assert.match(activeVersion, /active = true/);
  assert.match(activeVersion, /COALESCE\(\(capability_policy->>'runtimeEligible'\)::boolean, true\) = true/);
});

test("new Sandbox trajectories select the highest active runtime-eligible bank", () => {
  const environment = readFileSync(new URL("./sandboxEnvironment.ts", import.meta.url), "utf8");
  const activeBank = environment.slice(
    environment.indexOf("async function loadActiveEnvironmentBank"),
    environment.indexOf("const jsonStringArray", environment.indexOf("async function loadActiveEnvironmentBank")),
  );
  assert.match(activeBank, /active = true[\s\S]*runtimeEligible[\s\S]*ORDER BY bank_version DESC[\s\S]*LIMIT 1/);
});
 
test("TPS Sandbox planning fails closed when trajectory topic authority is absent", () => {
  const environment = readFileSync(new URL("./sandboxEnvironment.ts", import.meta.url), "utf8");
  const planner = environment.slice(environment.indexOf("async function planNextRep("));
  assert.match(planner, /const activeTopicKey = input\.bundle\.trajectory\.active_topic_key;[\s\S]*?if \(!activeTopicKey\) \{[\s\S]*?blockedByRoute: true[\s\S]*?targetPhase: "Structured Execution"[\s\S]*?const timerContract = await loadLatestTpsTimerContract\(\{[\s\S]*?topic: activeTopicKey/);
});
