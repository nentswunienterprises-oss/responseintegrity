import test from "node:test";
import assert from "node:assert/strict";
import { DIAGNOSIS_OBSERVATION_MATRIX, type DiagnosisDimensionId } from "./diagnosisObservationMatrix";
import {
  SANDBOX_CAPABILITY_LAYERS,
  compareSandboxTurn,
  evaluateSandboxCapabilityReadiness,
  evaluateSandboxCompletedSession,
  isAuthoredSandboxOutcomeEligible,
  materializeSandboxTrainingEvidence,
  nextSandboxContinuityState,
  projectSandboxOutcomeToCurrentTrainingContract,
  selectSandboxOutcome,
  validateSandboxOutcomeDefinition,
  type SandboxCapabilityOccurrence,
  type SandboxCapabilityReadinessPolicy,
  type SandboxCompletedTurn,
  type SandboxOutcomeDefinition,
} from "./sandboxEnvironment";
import {
  getDrillSchemaDefinition,
  getDrillSchemaDefinitionByVersion,
  getEvidenceSelectionIdentity,
  getFieldDefinitionForRep,
  getFieldDefinitionsForRep,
  getRepPurposeId,
  resolveEvidenceSelection,
} from "./responseIntegrityDrillRegistry";
import type { TopicPhase } from "./topicConditioningEngine";
import { resolveResponseEvidenceDimension } from "./responseEvidenceModel";
import { SANDBOX_BEHAVIOR_PROFILE_IDS_V1, SANDBOX_BEHAVIOR_PROFILE_MODEL_VERSION, isSandboxBehaviorTransitionPlausible, resolveSandboxBehaviorProfile, sandboxBehaviorObservableSignatureMultiplier, sandboxBehaviorProfileMultiplier, sandboxBehaviorTransitionMultiplier, selectSandboxBehaviorProfileSeed } from "./sandboxBehaviorProfiles";
import { SANDBOX_BEHAVIOR_NARRATIVE_VERSION, renderSandboxBehaviorNarrativeV2 } from "./sandboxBehaviorNarrativesV2";
import {
  getLegacyStatefulSandboxV1ScenarioTruthAudit,
} from "./statefulSandboxV1ScenarioTruthAudit";

const phase: TopicPhase = "Clarity";

function outcomeFor(input: {
  setId: string;
  repNumber: number;
  key: string;
  optionIndex?: number;
  challenge?: "condition_integrity" | "observation_integrity" | "evidence_integrity" | "authority_integrity" | "continuity_integrity";
  trajectoryClass?: SandboxOutcomeDefinition["trajectoryClass"];
}): SandboxOutcomeDefinition {
  const schema = getDrillSchemaDefinition("training", phase);
  const set = schema.sets.find((candidate) => candidate.setId === input.setId);
  if (!set) throw new Error("Missing test set");
  const repIndex = input.repNumber - 1;
  const canonicalObservations = Object.fromEntries(
    set.fields.map((baseField) => {
      const field = getFieldDefinitionForRep(set, repIndex, baseField.fieldKey) || baseField;
      const requested = input.optionIndex ?? field.optionLevels.length - 1;
      const optionIndex = Math.max(0, Math.min(requested, field.optionLevels.length - 1));
      const identity = getEvidenceSelectionIdentity({
        mode: "training",
        phase,
        setName: set.setName,
        repIndex,
        fieldKey: field.fieldKey,
        optionIndex,
      });
      if (!identity) throw new Error("Missing option identity");
      return [field.fieldKey, { optionId: identity.optionId, evidenceStatus: "observed" as const }];
    }),
  );

  return {
    key: input.key,
    version: 1,
    phase,
    setId: set.setId,
    repNumber: input.repNumber,
    studentBehavior: "The simulated student gives a coherent observable response for this rep.",
    canonicalObservations,
    trajectoryClass: input.trajectoryClass || "supported",
    weight: 1,
    challengeCapabilities: input.challenge ? [input.challenge] : [],
    emitsContinuityTags: [input.trajectoryClass || "supported"],
  };
}

function specialistCopy(outcome: SandboxOutcomeDefinition) {
  return Object.fromEntries(
    Object.entries(outcome.canonicalObservations).map(([key, value]) => [
      key,
      { optionId: value.optionId, evidenceStatus: value.evidenceStatus },
    ]),
  );
}

test("Outcome Matrix definition is bound to the live phase/set/rep schema", () => {
  const outcome = outcomeFor({
    setId: "clarity.identification",
    repNumber: 1,
    key: "clarity_identification_rep1_clean",
  });
  assert.doesNotThrow(() => validateSandboxOutcomeDefinition(outcome));

  const broken = { ...outcome, repNumber: 99 };
  assert.throws(() => validateSandboxOutcomeDefinition(broken));
});

test("Sandbox bank V1 observations reconcile by evidence meaning into current Training", () => {
  const historicalSchema = getDrillSchemaDefinitionByVersion(
    "training",
    "Structured Execution",
    1,
  );
  assert.ok(historicalSchema);
  const historicalSet = historicalSchema!.sets.find(
    (candidate) => candidate.setId === "structured_execution.required_structure",
  );
  assert.ok(historicalSet);

  const historicalObservations = Object.fromEntries(
    historicalSet!.fields.map((baseField) => {
      const field =
        getFieldDefinitionForRep(historicalSet!, 0, baseField.fieldKey) ||
        baseField;
      const optionIndex =
        field.fieldKey === "startBehavior"
          ? 0
          : Math.max(0, field.optionLevels.length - 1);
      return [
        field.fieldKey,
        {
          optionId: `${getRepPurposeId(historicalSet!, 0)}.${field.dimensionId}.option_${optionIndex + 1}`,
          evidenceStatus: "observed" as const,
        },
      ];
    }),
  );

  const historicalOutcome: SandboxOutcomeDefinition = {
    key: "structured_execution.required_structure.rep_1.pattern_4",
    version: 1,
    phase: "Structured Execution",
    setId: historicalSet!.setId,
    repNumber: 1,
    studentBehavior:
      "The student delays before producing a valid first execution move.",
    canonicalObservations: historicalObservations,
    trajectoryClass: "conditional",
    weight: 1,
  };

  const projected = projectSandboxOutcomeToCurrentTrainingContract(
    historicalOutcome,
    1,
  );
  assert.doesNotThrow(() => validateSandboxOutcomeDefinition(projected));

  const current = getDrillSchemaDefinition("training", "Structured Execution");
  assert.equal(current.schemaVersion, 4);
  const projectedStart = projected.canonicalObservations.startBehavior;
  const resolved = resolveEvidenceSelection({
    mode: "training",
    phase: "Structured Execution",
    setId: historicalSet!.setId,
    repIndex: 0,
    fieldKey: "startBehavior",
    optionId: projectedStart.optionId,
    schemaVersion: current.schemaVersion,
  });
  assert.equal(resolved?.evidenceClass, "conditional");
  assert.match(
    resolved?.field.optionLabels?.[resolved.optionIndex] || "",
    /guessing|disordered/i,
  );
  assert.match(projectedStart.optionId, /\.option_2$/);
});

test("Stateful Sandbox V1 Clarity patterns are re-audited instead of blindly preserving drifted option classes", () => {
  const historical = getDrillSchemaDefinitionByVersion("training", "Clarity", 1);
  assert.ok(historical);
  const set = historical!.sets.find(
    (candidate) => candidate.setId === "clarity.identification",
  );
  assert.ok(set);

  const historicalObservation = (
    fieldKey: string,
    optionIndex: number,
  ) => {
    const field = getFieldDefinitionForRep(set!, 0, fieldKey);
    assert.ok(field);
    return {
      optionId: `${getRepPurposeId(set!, 0)}.${field!.dimensionId}.option_${optionIndex + 1}`,
      evidenceStatus: "observed" as const,
    };
  };

  const briefHesitation: SandboxOutcomeDefinition = {
    key: "clarity.identification.rep_1.pattern_2",
    version: 1,
    phase: "Clarity",
    setId: set!.setId,
    repNumber: 1,
    studentBehavior:
      "The student recognises the problem and chooses the right method, but pauses and hedges briefly while explaining it before settling and engaging independently.",
    canonicalObservations: {
      vocabulary: historicalObservation("vocabulary", 1),
      method: historicalObservation("method", 2),
      reason: historicalObservation("reason", 1),
      immediateApply: historicalObservation("immediateApply", 2),
    },
    trajectoryClass: "near_stable",
    weight: 1,
  };

  const projectedHesitation = projectSandboxOutcomeToCurrentTrainingContract(
    briefHesitation,
    1,
  );
  const current = getDrillSchemaDefinition("training", "Clarity");
  const resolveProjected = (
    definition: SandboxOutcomeDefinition,
    fieldKey: string,
  ) =>
    resolveEvidenceSelection({
      mode: "training",
      phase: "Clarity",
      setId: definition.setId,
      repIndex: 0,
      fieldKey,
      optionId: definition.canonicalObservations[fieldKey].optionId,
      schemaVersion: current.schemaVersion,
    });

  assert.equal(
    resolveProjected(projectedHesitation, "vocabulary")?.evidenceClass,
    "supported",
  );
  assert.equal(
    resolveProjected(projectedHesitation, "reason")?.evidenceClass,
    "near_stable",
  );

  const partialUnderstanding: SandboxOutcomeDefinition = {
    ...briefHesitation,
    key: "clarity.identification.rep_1.pattern_3",
    studentBehavior:
      "The student identifies some of what matters, but the method choice and explanation remain uncertain. They can begin only after working through visible doubt.",
    canonicalObservations: {
      vocabulary: historicalObservation("vocabulary", 1),
      method: historicalObservation("method", 1),
      reason: historicalObservation("reason", 2),
      immediateApply: historicalObservation("immediateApply", 1),
    },
    trajectoryClass: "conditional",
  };

  const projectedPartial = projectSandboxOutcomeToCurrentTrainingContract(
    partialUnderstanding,
    1,
  );
  for (const fieldKey of ["vocabulary", "method", "reason"]) {
    assert.equal(
      resolveProjected(projectedPartial, fieldKey)?.evidenceClass,
      "conditional",
      `${fieldKey} must preserve the observable partial/uncertain behavior`,
    );
  }
  assert.equal(
    Object.prototype.hasOwnProperty.call(
      projectedPartial.canonicalObservations,
      "immediateApply",
    ),
    false,
    "Identification must not project Immediate Apply into a no-solving set",
  );
});

test("constrained shuffle is deterministic and can target the earliest unsupported capability", () => {
  const a = outcomeFor({
    setId: "clarity.identification",
    repNumber: 1,
    key: "a",
  });
  const b = outcomeFor({
    setId: "clarity.identification",
    repNumber: 1,
    key: "b",
    challenge: "observation_integrity",
  });
  const context = {
    canonicalPhase: phase,
    canonicalStability: "Low" as const,
    prescribedPhase: phase,
    setId: "clarity.identification",
    repNumber: 1,
    sequenceNumber: 7,
    earliestUnsupportedCapability: "observation_integrity" as const,
  };

  const first = selectSandboxOutcome({ seed: "fixed-seed", outcomes: [a, b], context });
  const second = selectSandboxOutcome({ seed: "fixed-seed", outcomes: [a, b], context });
  assert.equal(first.key, second.key);
  assert.equal(first.key, "b");

  const withoutRepeat = selectSandboxOutcome({
    seed: "fixed-seed",
    outcomes: [a, b, outcomeFor({
      setId: "clarity.identification",
      repNumber: 1,
      key: "c",
    })],
    context: { ...context, recentOutcomeKeys: ["b"] },
  });
  assert.notEqual(withoutRepeat.key, "b");
});

test("V2 capability targeting cannot starve intermediate recovery after a breakdown", () => {
  const candidates = [
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "target.breakdown", trajectoryClass: "breakdown", challenge: "continuity_integrity" }),
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "intermediate", trajectoryClass: "near_stable" }),
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "clean", trajectoryClass: "supported" }),
  ];
  const context = {
    canonicalPhase: phase, canonicalStability: "Low" as const,
    prescribedPhase: phase, setId: "clarity.identification", repNumber: 1,
    sequenceNumber: 7, earliestUnsupportedCapability: "continuity_integrity" as const,
    previousTrajectoryClass: "breakdown" as const, behaviorModelVersion: 2 as const,
  };
  const selected = new Set(Array.from({ length: 64 }, (_, index) => {
    const input = { seed: `synthetic-recovery-${index}`, outcomes: candidates, context };
    const first = selectSandboxOutcome(input);
    assert.equal(first.key, selectSandboxOutcome(input).key);
    assert.notEqual(first.key, "clean", "immediate breakdown-to-supported remains forbidden");
    return first.key;
  }));
  assert.ok(selected.has("intermediate"), "a non-targeted intermediate must remain eligible");
  assert.ok(selected.has("target.breakdown"), "recovery must not be guaranteed");
  const afterIntermediate = new Set(Array.from({ length: 64 }, (_, index) =>
    selectSandboxOutcome({ seed: `synthetic-recovery-${index}`, outcomes: candidates,
      context: { ...context, previousTrajectoryClass: "near_stable" } }).key,
  ));
  assert.ok(afterIntermediate.has("clean"), "recovery can continue after an observed intermediate");
  const afterSupported = new Set(Array.from({ length: 64 }, (_, index) =>
    selectSandboxOutcome({ seed: `synthetic-retention-${index}`, outcomes: candidates,
      context: { ...context, previousTrajectoryClass: "supported" } }).key,
  ));
  assert.ok(afterSupported.has("clean"), "hard targeting must not force relapse after recovery");
  const incompatibleRecovery = { ...candidates[1], allowedCanonicalStabilities: ["High" as const] };
  assert.equal(selectSandboxOutcome({ seed: "state-boundary", outcomes: [candidates[0], incompatibleRecovery, candidates[2]], context }).key, "target.breakdown", "recovery cannot bypass state compatibility");
  assert.equal(selectSandboxOutcome({ seed: "legacy", outcomes: candidates, context: { ...context, behaviorModelVersion: 1 } }).key, "target.breakdown", "historical V1 targeting stays unchanged");
});

test("V2 capability targeting cannot starve observable uneven performance after support", () => {
  const candidates = [
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "target.breakdown", trajectoryClass: "breakdown", challenge: "continuity_integrity" }),
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "uneven.near-stable", trajectoryClass: "near_stable" }),
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "uneven.conditional", trajectoryClass: "conditional" }),
    outcomeFor({ setId: "clarity.identification", repNumber: 1, key: "clean", trajectoryClass: "supported" }),
  ];
  const context = {
    canonicalPhase: phase, canonicalStability: "High" as const,
    prescribedPhase: phase, setId: "clarity.identification", repNumber: 1,
    sequenceNumber: 7, earliestUnsupportedCapability: "continuity_integrity" as const,
    previousTrajectoryClass: "supported" as const, behaviorModelVersion: 2 as const,
  };
  const unevenSeeds = Array.from({ length: 512 }, (_, index) => `synthetic-uneven-${index}`)
    .filter((seed) => resolveSandboxBehaviorProfile(seed) === "uneven_performer");
  const selected = new Set(unevenSeeds.map((seed) =>
    selectSandboxOutcome({ seed, outcomes: candidates, context }).trajectoryClass,
  ));
  assert.ok(selected.has("near_stable") || selected.has("conditional"),
    "hard targeting must preserve an observable supported-to-weaker transition");
  assert.ok(selected.has("supported"), "uneven behavior must not be forced");
  assert.ok(selected.has("breakdown"), "capability challenge must remain eligible");
});

test("V2 capability targeting keeps phase-specific profile signatures eligible", () => {
  const template = outcomeFor({
    setId: "clarity.identification", repNumber: 1, key: "template",
  });
  const candidates = [
    { ...template, phase: "Structured Execution" as const,
      setId: "structured_execution.required_structure", key: "structured.required.pattern_1",
      trajectoryClass: "breakdown" as const, challengeCapabilities: ["continuity_integrity" as const] },
    { ...template, phase: "Structured Execution" as const,
      setId: "structured_execution.required_structure", key: "structured.required.pattern_3",
      trajectoryClass: "conditional" as const, challengeCapabilities: [] },
    { ...template, phase: "Structured Execution" as const,
      setId: "structured_execution.required_structure", key: "structured.required.pattern_2",
      trajectoryClass: "supported" as const, challengeCapabilities: [] },
  ];
  const seed = Array.from({ length: 128 }, (_, index) => `synthetic-reassurance-${index}`)
    .find((candidate) => resolveSandboxBehaviorProfile(candidate) === "reassurance_seeker");
  assert.ok(seed);
  const selected = new Set(Array.from({ length: 96 }, (_, index) =>
    selectSandboxOutcome({ seed: seed!, outcomes: candidates, context: {
      canonicalPhase: "Structured Execution", canonicalStability: "Medium",
      prescribedPhase: "Structured Execution",
      setId: "structured_execution.required_structure", repNumber: 1,
      sequenceNumber: index + 1,
      earliestUnsupportedCapability: "continuity_integrity",
      previousTrajectoryClass: "near_stable", behaviorModelVersion: 2,
    } }).key,
  ));
  assert.ok(selected.has("structured.required.pattern_3"),
    "hard targeting must preserve the profile's observable signature scene");
  assert.ok(selected.has("structured.required.pattern_1"),
    "capability challenge must remain eligible");
});

test("Sandbox student behavior profile is deterministic and changes phase tendencies without suppressing evidence anomalies", () => {
  const seed = "student-profile-seed";
  const first = resolveSandboxBehaviorProfile(seed);
  const second = resolveSandboxBehaviorProfile(seed);
  assert.equal(first, second);

  const decisionMultipliers = [
    sandboxBehaviorProfileMultiplier({
      seed,
      phase: "Clarity",
      trajectoryClass: "supported",
    }),
    sandboxBehaviorProfileMultiplier({
      seed,
      phase: "Clarity",
      trajectoryClass: "conditional",
    }),
  ];
  assert.ok(decisionMultipliers.some((value) => value !== 1));

  assert.equal(
    sandboxBehaviorProfileMultiplier({
      seed,
      phase: "Clarity",
      trajectoryClass: "not_observed",
    }),
    1,
  );
  assert.equal(
    sandboxBehaviorProfileMultiplier({
      seed,
      phase: "Clarity",
      trajectoryClass: "confounded",
    }),
    1,
  );
});

test("continuity tags persist across turns while outcomes can clear stale conditions", () => {
  const first = outcomeFor({
    setId: "clarity.identification",
    repNumber: 1,
    key: "break",
    trajectoryClass: "breakdown",
  });
  first.emitsContinuityTags = ["recent_breakdown"];

  const state1 = nextSandboxContinuityState({ currentTags: [], outcome: first });
  assert.deepEqual(state1.continuityTags, ["recent_breakdown"]);

  const recovery = outcomeFor({
    setId: "clarity.identification",
    repNumber: 2,
    key: "recovery",
    trajectoryClass: "supported",
  });
  recovery.clearsContinuityTags = ["recent_breakdown"];
  recovery.emitsContinuityTags = ["recovery_in_progress"];

  const state2 = nextSandboxContinuityState({
    currentTags: state1.continuityTags,
    outcome: recovery,
  });
  assert.deepEqual(state2.continuityTags, ["recovery_in_progress"]);
});

test("turn comparison separates condition, observation and evidence integrity", () => {
  const outcome = outcomeFor({
    setId: "clarity.identification",
    repNumber: 1,
    key: "turn",
  });
  const specialist = specialistCopy(outcome);
  const firstField = Object.keys(specialist)[0];
  specialist[firstField] = { ...specialist[firstField], evidenceStatus: "confounded" };

  const result = compareSandboxTurn({
    sequenceNumber: 1,
    sessionNumber: 1,
    phase,
    setId: outcome.setId,
    repNumber: outcome.repNumber,
    outcome,
    actualInterventionEvent: "none",
    recordedInterventionEvent: "none",
    conditionConformed: true,
    specialistObservations: specialist,
  });

  assert.equal(result.observationExact, true);
  assert.equal(result.evidenceExact, false);
  assert.equal(
    result.capabilityEvidence.find((item) => item.layer === "condition_integrity")?.evidenceClass,
    "supported",
  );
  assert.equal(
    result.capabilityEvidence.find((item) => item.layer === "observation_integrity")?.evidenceClass,
    "supported",
  );
  assert.equal(
    result.capabilityEvidence.find((item) => item.layer === "evidence_integrity")?.evidenceClass,
    "breakdown",
  );
});

function fullClaritySession(specialistWrong = false): SandboxCompletedTurn[] {
  const schema = getDrillSchemaDefinition("training", phase);
  const turns: SandboxCompletedTurn[] = [];
  let sequence = 0;

  for (const set of schema.sets.filter((candidate) => !candidate.modelingOnly)) {
    for (let repNumber = 1; repNumber <= set.reps; repNumber += 1) {
      sequence += 1;
      const canonical = outcomeFor({
        setId: set.setId,
        repNumber,
        key: `${set.setId}.rep${repNumber}.canonical`,
      });
      let specialist = specialistCopy(canonical);
      if (specialistWrong) {
        specialist = Object.fromEntries(
          set.fields.map((baseField) => {
            const field = getFieldDefinitionForRep(set, repNumber - 1, baseField.fieldKey) || baseField;
            const identity = getEvidenceSelectionIdentity({
              mode: "training",
              phase,
              setName: set.setName,
              repIndex: repNumber - 1,
              fieldKey: field.fieldKey,
              optionIndex: 0,
            });
            if (!identity) throw new Error("Missing weak option");
            return [field.fieldKey, { optionId: identity.optionId, evidenceStatus: "observed" as const }];
          }),
        );
      }

      turns.push({
        sequenceNumber: sequence,
        sessionNumber: 1,
        phase,
        setId: set.setId,
        repNumber,
        outcome: canonical,
        actualInterventionEvent: "none",
        recordedInterventionEvent: "none",
        conditionConformed: true,
        specialistObservations: specialist,
      });
    }
  }
  return turns;
}

test("full Sandbox session runs canonical and Specialist records through the real Training authority", () => {
  const aligned = evaluateSandboxCompletedSession({
    phase,
    canonicalPreviousStability: "Low",
    specialistPreviousStability: "Low",
    turns: fullClaritySession(false),
    priorCompletedSessions: 0,
    priorTracksDiverged: false,
  });
  assert.equal(aligned.systemOutcomeMatched, true);
  assert.equal(
    aligned.capabilityEvidence.find((item) => item.layer === "authority_integrity")?.evidenceClass,
    "supported",
  );

  const diverged = evaluateSandboxCompletedSession({
    phase,
    canonicalPreviousStability: "Low",
    specialistPreviousStability: "Low",
    turns: fullClaritySession(true),
    priorCompletedSessions: 1,
    priorTracksDiverged: false,
  });
  assert.equal(diverged.systemOutcomeMatched, false);
  assert.equal(
    diverged.capabilityEvidence.find((item) => item.layer === "continuity_integrity")?.evidenceClass,
    "breakdown",
  );
});

test("three distinct evidence-native Sandbox sessions establish High, repeatability eligibility, then phase exit", () => {
  let previous = {
    phase: "Clarity" as TopicPhase,
    stability: "Low" as "Low" | "Medium" | "High",
    progressionAuthority: "building" as "building" | "exit_confirmation_eligible" | "transfer_maintenance",
  };

  const expected = [
    { phase: "Clarity", stability: "High", progressionAuthority: "building" },
    { phase: "Clarity", stability: "High", progressionAuthority: "exit_confirmation_eligible" },
    { phase: "Structured Execution", stability: "Low", progressionAuthority: "building" },
  ] as const;

  for (let i = 0; i < expected.length; i += 1) {
    const turns = fullClaritySession().map((turn) => ({
      ...turn,
      sessionNumber: i + 1,
    }));
    const result = evaluateSandboxCompletedSession({
      phase: previous.phase,
      canonicalPreviousStability: previous.stability,
      specialistPreviousStability: previous.stability,
      canonicalPreviousProgressionAuthority: previous.progressionAuthority,
      specialistPreviousProgressionAuthority: previous.progressionAuthority,
      turns,
      priorCompletedSessions: i,
      priorTracksDiverged: false,
    });
    assert.equal(result.systemOutcomeMatched, true);
    assert.deepEqual(result.canonicalNext, expected[i]);
    assert.deepEqual(result.specialistNext, expected[i]);
    assert.equal(
      result.capabilityEvidence.find((item) => item.layer === "continuity_integrity")?.evidenceClass,
      i === 0 ? "not_observed" : "supported",
    );
    previous = result.canonicalNext;
  }
});

test("aligned held state neither earns new continuity proof nor erases demonstrated recovery", () => {
  const turns = fullClaritySession().map((turn) => {
    const outcome = outcomeFor({
      setId: turn.setId,
      repNumber: turn.repNumber,
      key: `${turn.setId}.${turn.repNumber}.near-stable`,
      optionIndex: 2,
      trajectoryClass: "near_stable",
    });
    return { ...turn, outcome, specialistObservations: specialistCopy(outcome) };
  });
  const result = evaluateSandboxCompletedSession({
    phase: "Clarity",
    canonicalPreviousStability: "High",
    specialistPreviousStability: "High",
    turns,
    priorCompletedSessions: 3,
    priorTracksDiverged: false,
  });
  assert.equal(result.systemOutcomeMatched, true);
  assert.deepEqual(result.canonicalNext, {
    phase: "Clarity", stability: "High", progressionAuthority: "building",
  });
  const held = result.capabilityEvidence.find((item) => item.layer === "continuity_integrity")!;
  assert.equal(held.evidenceClass, "not_observed");
  assert.equal(resolveResponseEvidenceDimension({
    evidence: [held], minimumValidOpportunities: 2,
  }).state, "UNRESOLVED", "holding alone must not mint continuity readiness");
  const recovery = resolveResponseEvidenceDimension({
    evidence: [
      { evidenceClass: "breakdown" as const },
      { evidenceClass: "supported" as const },
      { evidenceClass: "supported" as const },
      { evidenceClass: "supported" as const },
      held,
    ], minimumValidOpportunities: 2,
  });
  assert.equal(recovery.state, "SUPPORTED");
  assert.equal(recovery.recoveredAfterBreakdown, true);
  assert.equal(recovery.validOpportunityCount, 4);
  assert.equal(resolveResponseEvidenceDimension({
    evidence: [{ evidenceClass: "breakdown" as const }, held],
    minimumValidOpportunities: 1,
  }).state, "BREAKDOWN", "neutral holding must not repair a real divergence");
});

test("legacy checkpoint and separated checkpoint give identical held continuity, without false state changes", () => {
  const turns = fullClaritySession();
  const priorSessions = 2;
  const legacy = evaluateSandboxCompletedSession({
    phase: "Clarity",
    canonicalPreviousStability: "High Maintenance",
    specialistPreviousStability: "High Maintenance",
    turns,
    priorCompletedSessions: priorSessions,
    priorTracksDiverged: false,
  });
  const canonical = evaluateSandboxCompletedSession({
    phase: "Clarity",
    canonicalPreviousStability: "High",
    specialistPreviousStability: "High",
    canonicalPreviousProgressionAuthority: "exit_confirmation_eligible",
    specialistPreviousProgressionAuthority: "exit_confirmation_eligible",
    turns,
    priorCompletedSessions: priorSessions,
    priorTracksDiverged: false,
  });
  assert.deepEqual(legacy.canonicalNext, canonical.canonicalNext);
  assert.equal(legacy.systemOutcomeMatched, canonical.systemOutcomeMatched);
});

const policy: SandboxCapabilityReadinessPolicy = {
  policyVersion: 1,
  status: "candidate",
  minimumValidOpportunitiesByCapability: Object.fromEntries(
    SANDBOX_CAPABILITY_LAYERS.map((layer) => [layer, 2]),
  ) as SandboxCapabilityReadinessPolicy["minimumValidOpportunitiesByCapability"],
  breadth: {
    minimumDistinctPhases: 4,
    minimumDistinctSets: 8,
    minimumDistinctRepPositions: 16,
    minimumCompletedSessions: 3,
    requireStateChange: true,
    requireBreakdownRecovery: true,
  },
  nextStage: "practicals",
};

function occurrence(
  layer: SandboxCapabilityOccurrence["layer"],
  evidenceClass: SandboxCapabilityOccurrence["evidenceClass"],
  sequenceNumber: number,
): SandboxCapabilityOccurrence {
  return {
    layer,
    evidenceClass,
    sequenceNumber,
    sessionNumber: Math.ceil(sequenceNumber / 3),
    phase,
    setId: "clarity.identification",
    repNumber: ((sequenceNumber - 1) % 3) + 1,
    reason: "test",
  };
}

test("readiness stops at the earliest unsupported Specialist capability", () => {
  const evidence: SandboxCapabilityOccurrence[] = [];
  for (const layer of SANDBOX_CAPABILITY_LAYERS) {
    evidence.push(occurrence(layer, "supported", 1), occurrence(layer, "supported", 2));
  }
  evidence.splice(
    evidence.findIndex((item) => item.layer === "observation_integrity"),
    2,
    occurrence("observation_integrity", "breakdown", 1),
    occurrence("observation_integrity", "supported", 2),
  );

  const result = evaluateSandboxCapabilityReadiness({
    policy,
    evidence,
    exposure: {
      distinctPhases: 4,
      distinctSets: 8,
      distinctRepPositions: 16,
      completedSessions: 3,
      stateChangeObserved: true,
      breakdownRecoveryObserved: true,
    },
  });

  assert.equal(result.earliestUnsupportedCapability, "observation_integrity");
  assert.equal(result.evidenceReady, false);
  assert.equal(
    result.layers.find((item) => item.layer === "evidence_integrity")?.authoritative,
    false,
  );
});

test("a real Specialist capability breakdown requires a stronger clean recovery suffix", () => {
  const evidence: SandboxCapabilityOccurrence[] = [];
  for (const layer of SANDBOX_CAPABILITY_LAYERS) {
    if (layer === "observation_integrity") {
      evidence.push(
        occurrence(layer, "breakdown", 1),
        occurrence(layer, "supported", 2),
        occurrence(layer, "supported", 3),
        occurrence(layer, "supported", 4),
      );
    } else {
      evidence.push(occurrence(layer, "supported", 1), occurrence(layer, "supported", 2));
    }
  }

  const result = evaluateSandboxCapabilityReadiness({
    policy,
    evidence,
    exposure: {
      distinctPhases: 4,
      distinctSets: 8,
      distinctRepPositions: 16,
      completedSessions: 3,
      stateChangeObserved: true,
      breakdownRecoveryObserved: true,
    },
  });

  assert.equal(result.earliestUnsupportedCapability, null);
  assert.equal(result.evidenceReady, true);
  assert.equal(result.practicalsReady, false);
  assert.match(result.reason, /candidate capability standard/i);
});


test("versioned Sandbox behavioural continuity preserves legacy assignments and V1 selection", () => {
  // These V1 seed mappings must not shift when the authored PROFILES array changes.
  assert.equal(SANDBOX_BEHAVIOR_PROFILE_MODEL_VERSION, 1);
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-0"), "uneven_performer");
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-1"), "fast_recovery");
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-2"), "clarity_fragile");
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-3"), "quietly_strong");
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-4"), "pressure_fragile");
  assert.equal(resolveSandboxBehaviorProfile("identity-v1-5"), "reassurance_seeker");

  const supported = outcomeFor({
    setId: "clarity.identification", repNumber: 1, key: "legacy-clean",
    trajectoryClass: "supported",
  });
  const ctx = {
    canonicalPhase: "Clarity" as const,
    canonicalStability: "Low" as const,
    prescribedPhase: "Clarity" as const,
    setId: "clarity.identification",
    repNumber: 1,
    sequenceNumber: 5,
    previousTrajectoryClass: "breakdown" as const,
    continuityTags: ["recent_breakdown"],
  };
  // Already-issued V1 encounters must not acquire a new hidden answer.
  assert.equal(
    selectSandboxOutcome({ seed: "identity-v1-0", outcomes: [supported], context: ctx }).key,
    supported.key,
  );
  assert.equal(
    selectSandboxOutcome({ seed: "identity-v1-0", outcomes: [supported],
      context: { ...ctx, behaviorModelVersion: 1 } }).key,
    supported.key,
  );
});

test("new trajectory seeds fill every missing behavior profile before repeating", () => {
  const allocated: string[] = [];
  for (let index = 0; index < SANDBOX_BEHAVIOR_PROFILE_IDS_V1.length; index += 1) {
    allocated.push(selectSandboxBehaviorProfileSeed({
      baseSeed: `new-trajectory-${index}`,
      existingSeeds: allocated,
    }));
  }

  assert.deepEqual(
    new Set(allocated.map(resolveSandboxBehaviorProfile)),
    new Set(SANDBOX_BEHAVIOR_PROFILE_IDS_V1),
  );
  const baseSeed = "seventh-trajectory";
  assert.equal(selectSandboxBehaviorProfileSeed({
    baseSeed,
    existingSeeds: allocated,
  }), baseSeed);
});

test("profile seed allocation preserves every previously persisted assignment", () => {
  const persisted = ["identity-v1-0", "identity-v1-4"];
  const before = persisted.map(resolveSandboxBehaviorProfile);
  selectSandboxBehaviorProfileSeed({baseSeed:"new-trajectory",existingSeeds:persisted});
  assert.deepEqual(persisted.map(resolveSandboxBehaviorProfile), before);
});

test("V2 Sandbox cannot erase a breakdown without an observable intermediate response", () => {
  const setId = "clarity.identification";
  const supported = outcomeFor({ setId, repNumber: 1, key: "clean", trajectoryClass: "supported" });
  const nearStable = outcomeFor({ setId, repNumber: 1, key: "self-correction", trajectoryClass: "near_stable" });
  const conditional = outcomeFor({ setId, repNumber: 1, key: "still-dependent", trajectoryClass: "conditional" });
  const confounded = outcomeFor({ setId, repNumber: 1, key: "external-hint", trajectoryClass: "confounded" });
  const unseen = outcomeFor({ setId, repNumber: 1, key: "not-visible", trajectoryClass: "not_observed" });
  const base = {
    canonicalPhase: "Clarity" as const,
    canonicalStability: "Low" as const,
    prescribedPhase: "Clarity" as const,
    setId, repNumber: 1, sequenceNumber: 6,
    behaviorModelVersion: 2 as const,
    previousTrajectoryClass: "breakdown" as const,
    continuityTags: ["recent_breakdown"],
  };
  assert.ok(!isSandboxBehaviorTransitionPlausible({
    previousTrajectoryClass: "breakdown", trajectoryClass: "supported",
  }));
  assert.equal(selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [supported, nearStable], context: base,
  }).key, nearStable.key);
  assert.throws(() => selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [supported], context: base,
  }), /no plausible behavioural continuation/);
  // Unknown evidence is not recovery from an earlier observed breakdown.
  assert.equal(selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [supported, confounded, unseen, nearStable],
    context: { ...base, previousTrajectoryClass: "confounded" },
  }).trajectoryClass !== "supported", true);
  // A genuinely observed intermediate recovery may precede a clean response.
  assert.equal(selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [supported],
    context: { ...base, previousTrajectoryClass: "near_stable" },
  }).key, supported.key);
  assert.equal(selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [conditional, nearStable],
    context: base,
  }).key, selectSandboxOutcome({
    seed: "identity-v1-1", outcomes: [conditional, nearStable],
    context: base,
  }).key);
});

test("Sandbox V2 profiles bias observable signatures and recovery without fabricating evidence", () => {
  const candidate = (seed: string, phase: TopicPhase, trajectoryClass: SandboxOutcomeDefinition["trajectoryClass"],
    outcomeKey: string, previousTrajectoryClass?: SandboxOutcomeDefinition["trajectoryClass"]) => ({
      seed, phase, trajectoryClass, outcomeKey, previousTrajectoryClass,
    });
  assert.ok(sandboxBehaviorObservableSignatureMultiplier(candidate(
    "identity-v1-5", "Structured Execution", "conditional",
    "structured_execution.required_structure.rep_1.pattern_3",
  )) > 1, "the reassurance seeker should favour authored help-seeking conduct");
  assert.ok(sandboxBehaviorObservableSignatureMultiplier(candidate(
    "identity-v1-4", "Time Pressure Stability", "breakdown",
    "time.pressure.rep_1.pattern_5",
  )) > 1, "pressure fragility must be visible under a timer");
  assert.equal(sandboxBehaviorObservableSignatureMultiplier(candidate(
    "identity-v1-4", "Time Pressure Stability", "confounded",
    "time.pressure.rep_1.pattern_5",
  )), 1, "a confounder is not an actual student trait observation");
  assert.ok(sandboxBehaviorTransitionMultiplier(candidate(
    "identity-v1-1", "Structured Execution", "near_stable",
    "structured_execution.required_structure.rep_1.pattern_2", "breakdown",
  )) > sandboxBehaviorTransitionMultiplier(candidate(
    "identity-v1-1", "Structured Execution", "conditional",
    "structured_execution.required_structure.rep_1.pattern_3", "breakdown",
  )), "fast recovery favours a visible self-correction over remaining dependent");
  assert.ok(sandboxBehaviorTransitionMultiplier(candidate(
    "identity-v1-0", "Clarity", "conditional", "clarity.identification.rep_1.pattern_3", "supported",
  )) > sandboxBehaviorTransitionMultiplier(candidate(
    "identity-v1-0", "Clarity", "supported", "clarity.identification.rep_1.pattern_1", "supported",
  )), "uneven performance should not merely be a lower average score");
});


test("complete Structured Execution Sandbox session respects rep-specific V4 field eligibility", () => {
  const phase = "Structured Execution" as const;
  const schema = getDrillSchemaDefinition("training", phase);
  let seq = 0;
  const turns: SandboxCompletedTurn[] = schema.sets
    .filter(set => !set.modelingOnly)
    .flatMap(set => Array.from({length:set.reps},(_,repIndex) => {
      const canonicalObservations = Object.fromEntries(
        getFieldDefinitionsForRep(set,repIndex).map(field => {
          const optionIndex = field.optionLevels.length - 1;
          const identity = getEvidenceSelectionIdentity({
            mode:"training",phase,setName:set.setName,repIndex,
            fieldKey:field.fieldKey,optionIndex,
          });
          assert.ok(identity, "Missing registered V4 option ID");
          return [field.fieldKey, {optionId:identity.optionId,evidenceStatus:"observed" as const}];
        }),
      );
      const outcome: SandboxOutcomeDefinition = {
        key:`sandbox-v4-regression.${set.setId}.${repIndex + 1}`,
        version:1, phase,setId:set.setId,repNumber:repIndex+1,
        studentBehavior:"The student executes the independently observed response.",
        canonicalObservations, trajectoryClass:"supported",weight:1,
      };
      return {
        sequenceNumber:++seq, sessionNumber:1, phase,setId:set.setId,
        repNumber:repIndex+1,outcome,actualInterventionEvent:"none" as const,
        recordedInterventionEvent:"none" as const,conditionConformed:true,
        specialistObservations:canonicalObservations,
      };
    }));
  const submitted=materializeSandboxTrainingEvidence({phase,turns,source:"canonical"});
  assert.equal(turns.length,9);
  assert.equal(submitted.length,3);
  const firstSet=submitted.find(set => set.setId === "structured_execution.required_structure");
  assert.ok(firstSet);
  assert.equal("repeatability" in firstSet.observations[0],false,
    "Rep 1 cannot require unobserved repeatability");
  assert.ok("repeatability" in firstSet.observations[1],
    "Rep 2 must retain decision-eligible repeatability evidence");
  const result=evaluateSandboxCompletedSession({
    phase,canonicalPreviousStability:"Low",specialistPreviousStability:"Low",
    turns,priorCompletedSessions:0,priorTracksDiverged:false,
  });
  assert.equal(result.systemOutcomeMatched,true);
});


test("all four Training phases evaluate V4 rep-specific Sandbox observations without inventing fields", () => {
  for (const currentPhase of [
    "Clarity", "Structured Execution", "Controlled Discomfort", "Time Pressure Stability",
  ] as TopicPhase[]) {
    const schema = getDrillSchemaDefinition("training", currentPhase);
    let sequence=0;
    const turns:SandboxCompletedTurn[] = schema.sets
      .filter(set=>!set.modelingOnly)
      .flatMap(set=>Array.from({length:set.reps},(_,repIndex)=>{
        const canonicalObservations=Object.fromEntries(
          getFieldDefinitionsForRep(set,repIndex).map(field=>{
            const identity=getEvidenceSelectionIdentity({
              mode:"training",phase:currentPhase,setName:set.setName,
              repIndex,fieldKey:field.fieldKey,
              optionIndex:field.optionLevels.length-1,
            });
            assert.ok(identity);
            return [field.fieldKey,{
              optionId:identity.optionId,evidenceStatus:"observed" as const,
            }];
          }),
        );
        const outcome:SandboxOutcomeDefinition={
          key:`all-phases.${currentPhase}.${set.setId}.${repIndex}`,
          version:1,phase:currentPhase,setId:set.setId,repNumber:repIndex+1,
          studentBehavior:"The simulated response is directly observable.",
          canonicalObservations,trajectoryClass:"supported",weight:1,
        };
        return {
          sequenceNumber:++sequence,sessionNumber:1,phase:currentPhase,
          setId:set.setId,repNumber:repIndex+1,
          outcome,actualInterventionEvent:"none" as const,
          recordedInterventionEvent:"none" as const,conditionConformed:true,
          specialistObservations:canonicalObservations,
        };
      }));
    const canonical=materializeSandboxTrainingEvidence({
      phase:currentPhase,turns,source:"canonical",
    });
    const specialist=materializeSandboxTrainingEvidence({
      phase:currentPhase,turns,source:"specialist",
    });
    assert.equal(canonical.length,schema.sets.length);
    assert.deepEqual(canonical,specialist);
    for(const set of canonical){
      const definition=schema.sets.find(item=>item.setId===set.setId);
      assert.ok(definition);
      if(definition.modelingOnly)continue;
      for(let repIndex=0;repIndex<set.observations.length;repIndex++){
        const required=getFieldDefinitionsForRep(definition,repIndex).map(field=>field.fieldKey);
        for(const field of definition.fields){
          assert.equal(field.fieldKey in set.observations[repIndex],
            required.includes(field.fieldKey),
            `Unexpected field ${field.fieldKey} at ${set.setId} rep ${repIndex+1}`);
        }
      }
    }
    const evaluated=evaluateSandboxCompletedSession({
      phase:currentPhase,canonicalPreviousStability:"Low",
      specialistPreviousStability:"Low",turns,
      priorCompletedSessions:0,priorTracksDiverged:false,
    });
    assert.equal(evaluated.systemOutcomeMatched,true,
      currentPhase+" produced divergent authority from identical evidence");
  }
});


test("V2 renders 231 credible outcomes and excludes all invented not-observed encounters while V1 is unchanged", () => {
  assert.equal(SANDBOX_BEHAVIOR_NARRATIVE_VERSION, 6);
  const seen = new Map<string, string>();
  const counts: Record<string, number> = {};
  for (const trainingPhase of [
    "Clarity", "Structured Execution", "Controlled Discomfort", "Time Pressure Stability",
  ] as TopicPhase[]) {
    const source = getDrillSchemaDefinitionByVersion("training", trainingPhase, 1);
    const current = getDrillSchemaDefinition("training", trainingPhase);
    assert.ok(source);
    let phaseCount = 0;
    for (const set of current.sets.filter(set => !set.modelingOnly)) {
      const oldSet = source!.sets.find(candidate => candidate.setId === set.setId);
      assert.ok(oldSet, "Missing legacy set for "+set.setId);
      for (let rep = 1; rep <= set.reps; rep++) {
        const versions: string[] = [];
        for (let pattern = 1; pattern <= 8; pattern++) {
          if (pattern === 7) continue; // V2 has no scripted not-observed situation.
          const key = set.setId + ".rep_" + rep + ".pattern_" + pattern;
          const canonicalObservations = Object.fromEntries(
            oldSet!.fields.map(baseField => {
              const field = getFieldDefinitionForRep(oldSet!,rep-1,baseField.fieldKey) || baseField;
              return [field.fieldKey,{
                optionId:getRepPurposeId(oldSet!,rep-1)+"."+field.dimensionId+".option_1",
                evidenceStatus:"observed" as const,
              }];
            }),
          );
          const authored:SandboxOutcomeDefinition = {
            key,version:1,phase:trainingPhase,setId:set.setId,repNumber:rep,
            studentBehavior:"Original historical narrative text stays immutable.",
            canonicalObservations,trajectoryClass:"supported",weight:1,
          };
          const legacy = projectSandboxOutcomeToCurrentTrainingContract(authored,1,1);
          const v2 = projectSandboxOutcomeToCurrentTrainingContract(authored,1,2);
          assert.notEqual(legacy.studentBehavior,v2.studentBehavior,key+" did not change");
          assert.ok(v2.studentBehavior.startsWith(
            renderSandboxBehaviorNarrativeV2({
              phase:trainingPhase,setId:set.setId,outcomeKey:key,repNumber:rep,
            })!));
          for (const field of getFieldDefinitionsForRep(set, rep - 1)) {
            const dimension = DIAGNOSIS_OBSERVATION_MATRIX[field.dimensionId as DiagnosisDimensionId];
            assert.ok(v2.studentBehavior.includes(dimension?.label || field.observationQuestion!),
              key + " omitted visible evidence for " + field.dimensionId);
          }
          // Except for downstream evidence also contaminated by a rare
          // reference cue, canonical meaning must remain byte-for-byte equal.
          // V1 has no overrides; the six ordinary outcome patterns are intact.
          const additionalConfounds = pattern === 8
            ? trainingPhase === "Structured Execution"
              ? ["execution.repeatability", "execution.independence"]
              : trainingPhase === "Time Pressure Stability"
                ? ["time.completion_integrity"]
                : []
            : [];
          const sourceFields=getFieldDefinitionsForRep(set,rep-1);
          for(const field of sourceFields){
            const oldStatus=legacy.canonicalObservations[field.fieldKey]?.evidenceStatus;
            const newStatus=v2.canonicalObservations[field.fieldKey]?.evidenceStatus;
            if(additionalConfounds.includes(field.dimensionId)){
              assert.equal(newStatus,"confounded",key+" must invalidate "+field.dimensionId);
              assert.equal(oldStatus,"observed",key+" must preserve historical V1");
            }else{
              assert.equal(newStatus,oldStatus,key+" unexpectedly changed "+field.dimensionId);
            }
            assert.equal(v2.canonicalObservations[field.fieldKey]?.optionId,
              legacy.canonicalObservations[field.fieldKey]?.optionId,
              key+" changed an evidence option rather than its explicit validity");
          }
          const v2Comparable={
            ...v2,
            studentBehavior:"<not compared>",
            canonicalObservations:Object.fromEntries(
              Object.entries(v2.canonicalObservations).map(([fieldKey,value])=>[
                fieldKey,{
                  ...value,
                  evidenceStatus:legacy.canonicalObservations[fieldKey]?.evidenceStatus,
                },
              ]),
            ),
          };
          assert.deepEqual(
            {...legacy,studentBehavior:"<not compared>"},
            v2Comparable,
            key+" altered state, selected options or capability authority",
          );
          const text = v2.studentBehavior;
          assert.ok(text.length >= 100 && text.length < 2400,key+" has an unsuitable length");
          assert.ok(!/\b(?:outcome[_ ]key|pattern_\d|rep_\d|evidence class|not_observed|confounded|near_stable|high maintenance)\b/i.test(text),
            key+" exposed implementation or scoring language");
          const previous = seen.get(text);
          assert.equal(previous,undefined,key+" duplicates the exact visible text of "+previous);
          seen.set(text,key);
          versions.push(text);
          phaseCount++;
        }
        assert.equal(new Set(versions).size,7,set.setId+" rep "+rep+" lacks variety");
      }
    }
    counts[trainingPhase]=phaseCount;
  }
  assert.deepEqual(counts,{
    Clarity:42,
    "Structured Execution":63,
    "Controlled Discomfort":63,
    "Time Pressure Stability":63,
  });
  assert.equal(seen.size,231);
  assert.equal(renderSandboxBehaviorNarrativeV2({
    phase:"Clarity",setId:"clarity.identification",
    outcomeKey:"clarity.identification.rep_1.pattern_99",repNumber:1,
  }),null,"Unknown outcome patterns must fail closed");
  assert.equal(renderSandboxBehaviorNarrativeV2({
    phase:"Clarity",setId:"clarity.identification",
    outcomeKey:"clarity.identification.rep_1.pattern_7",repNumber:1,
  }),null,"V2 may not author a missing-observation incident");
});

test("V2 TPS describes every independently scored help-seeking response without changing truth", () => {
  const phase = "Time Pressure Stability" as const;
  const setId = "time_pressure.structure_under_timer";
  const sourceSet = getDrillSchemaDefinitionByVersion("training", phase, 1)!.sets.find(s => s.setId === setId)!;
  const descriptions = {
    none: "worked without asking for reassurance, the next step, or help",
    isolated: "made one brief request for reassurance or help",
    repeated: "repeatedly asked for correctness confirmation",
    not_observed: "did not make rescue-seeking meaningfully observable",
    confounded: "prevented clean interpretation of rescue-seeking",
  } as const;
  for (const [rescue, description] of Object.entries(descriptions)) {
    const original: SandboxOutcomeDefinition = {
      key: `${setId}.rep_1.pattern_5`, version: 1, phase, setId, repNumber: 1,
      studentBehavior: "Historical behavior remains immutable.", trajectoryClass: "breakdown", weight: 1,
      canonicalInheritedRescueSignal: rescue as keyof typeof descriptions,
      canonicalObservations: Object.fromEntries(sourceSet.fields.map(field => [field.fieldKey, {
        optionId: `${getRepPurposeId(sourceSet,0)}.${field.dimensionId}.option_1`,
        evidenceStatus: "observed" as const,
      }])),
    };
    const before = structuredClone(original);
    const projected = projectSandboxOutcomeToCurrentTrainingContract(original, 1, 2);
    assert.ok(projected.studentBehavior.includes(description), rescue + " is scored but not observable");
    assert.ok(projected.studentBehavior.includes("panicked or rushed uncontrollably"),
      "Panic pacing must be distinguishable from uneven pacing with retained activity");
    assert.equal(projected.canonicalInheritedRescueSignal, rescue);
    assert.deepEqual(original, before, "Rendering may not change authored truth or history");
    assert.ok(!projectSandboxOutcomeToCurrentTrainingContract(original, 1, 1).studentBehavior
      .includes("Help-seeking during the timed attempt:"), "Historical V1 rendering stays unchanged");
  }
});

test("V2 does not grade an unrequested prerequisite check after conditional execution", () => {
  const phase = "Structured Execution" as const;
  const setId = "structured_execution.required_structure";
  const sourceSet = getDrillSchemaDefinitionByVersion("training", phase, 1)!.sets.find(s => s.setId === setId)!;
  for (const pattern of [4, 6]) {
    const original: SandboxOutcomeDefinition = {
      key: `${setId}.rep_1.pattern_${pattern}`, version: 1, phase, setId, repNumber: 1,
      studentBehavior: "Synthetic historical response.", trajectoryClass: "conditional", weight: 1,
      canonicalPrerequisiteSentinel: "contradicted",
      canonicalInheritedRescueSignal: "none",
      canonicalObservations: Object.fromEntries(sourceSet.fields.map(field => [field.fieldKey, {
        optionId: `${getRepPurposeId(sourceSet,0)}.${field.dimensionId}.option_1`,
        evidenceStatus: "observed" as const,
      }])),
    };
    const projected = projectSandboxOutcomeToCurrentTrainingContract(original, 1, 2);
    assert.equal(projected.canonicalPrerequisiteSentinel, pattern === 6 ? "contradicted" : undefined);
    assert.equal(projected.canonicalInheritedRescueSignal, undefined);
    const compared = compareSandboxTurn({
      sequenceNumber:1,sessionNumber:1,phase,setId,repNumber:1,outcome:projected,
      specialistObservations:projected.canonicalObservations,
      actualInterventionEvent:"none",recordedInterventionEvent:"none",conditionConformed:true,
      ...(pattern === 6 ? {specialistPrerequisiteSentinel:"contradicted" as const} : {}),
    });
    assert.equal(compared.observationExact, true);
    assert.equal(compared.evidenceExact, true, "Exact observations must not fail for a check the runner forbids submitting");
    assert.equal(original.canonicalPrerequisiteSentinel, "contradicted", "Preserve authored/historical source truth");
    assert.equal(projectSandboxOutcomeToCurrentTrainingContract(original,1,1).canonicalPrerequisiteSentinel,"contradicted");
  }
});

test("V2 rep-to-rep conduct changes even when the same pattern repeats", () => {
  for(const [phase,setId] of [
    ["Clarity","clarity.identification"],
    ["Structured Execution","structured_execution.independent_execution"],
    ["Controlled Discomfort","controlled_discomfort.controlled_entry"],
    ["Time Pressure Stability","time_pressure.structure_under_timer"],
  ] as Array<[TopicPhase,string]>){
    for(const pattern of [1,2,3,4,5,6,8]){
      const versions=[1,2,3].map(repNumber=>
        renderSandboxBehaviorNarrativeV2({
          phase,setId,outcomeKey:setId+".rep_"+repNumber+".pattern_"+pattern,repNumber,
        }),
      );
      assert.ok(versions.every(Boolean));
      assert.equal(new Set(versions).size,3,phase+" pattern "+pattern+" repeats verbatim across reps");
    }
  }
});


test("V2 rare evidence incidents are deterministic, below ordinary frequency, and cannot be gamed by profile", () => {
  const setId="clarity.identification";
  const classes=[
    "supported","near_stable","conditional","conditional",
    "breakdown","breakdown","not_observed","confounded",
  ] as SandboxOutcomeDefinition["trajectoryClass"][];
  const outcomes=classes.map((trajectoryClass,index)=>outcomeFor({
    setId,repNumber:1,key:setId+".rep_1.pattern_"+(index+1),trajectoryClass,
  }));
  let selectedExceptions=0;
  let selectedNotObserved=0;
  const cohortSize=4000;
  for(let index=0;index<cohortSize;index++){
    const seed="realistic-evidence-frequency-qa-"+index;
    const context={
      canonicalPhase:"Clarity" as const,
      canonicalStability:"Low" as const,
      prescribedPhase:"Clarity" as const,
      setId,repNumber:1,sequenceNumber:index+1,
      previousTrajectoryClass:"near_stable" as const,
      continuityTags:[] as string[],
      behaviorModelVersion:2 as const,
    };
    const a=selectSandboxOutcome({seed,outcomes,context});
    const b=selectSandboxOutcome({seed,outcomes,context});
    assert.equal(a.key,b.key,"Identical V2 evidence must not reroll on reload");
    if(["not_observed","confounded"].includes(a.trajectoryClass))selectedExceptions++;
    if(a.trajectoryClass==="not_observed")selectedNotObserved++;
  }
  // The 2% eligibility window is an upper bound on simulation opportunities,
  // not a quota of incidents to be manufactured. With seeded, independent
  // contexts, routine selection must be overwhelmingly student behaviour.
  assert.equal(selectedNotObserved,0,"V2 must never manufacture missing evidence");
  assert.ok(selectedExceptions<cohortSize*0.025,
    "Rare evidence-integrity conditions dominate ordinary simulated delivery");
  const v1Result=selectSandboxOutcome({
    seed:"v1-historical-replay",outcomes,context:{
      canonicalPhase:"Clarity",canonicalStability:"Low",
      prescribedPhase:"Clarity",setId,repNumber:1,sequenceNumber:4,
      behaviorModelVersion:1,
    },
  });
  assert.throws(() => selectSandboxOutcome({
    seed:"no-staged-unseen-student",outcomes:[outcomes[6]],
    context:{
      canonicalPhase:"Clarity",canonicalStability:"Low",
      prescribedPhase:"Clarity",setId,repNumber:1,sequenceNumber:12,
      behaviorModelVersion:2,
    },
  }),/no plausible behavioural continuation/,
    "V2 must fail closed rather than create a scripted missing-observation encounter");
  assert.ok(v1Result,"V1 historical selection remains eligible");
});

test("V2 exception descriptions preserve the taught method and name observable evidence limits", () => {
  const phases:TopicPhase[]=[
    "Clarity","Structured Execution","Controlled Discomfort",
    "Time Pressure Stability",
  ];
  for(const phase of phases){
    const schema=getDrillSchemaDefinition("training",phase);
    for(const set of schema.sets.filter(x=>!x.modelingOnly)){
      for(let rep=1;rep<=set.reps;rep++){
        for(const pattern of [8]){
          const txt=renderSandboxBehaviorNarrativeV2({
            phase,setId:set.setId,
            outcomeKey:set.setId+".rep_"+rep+".pattern_"+pattern,
            repNumber:rep,
          });
          assert.ok(txt);
          assert.doesNotMatch(txt,/glitch|display refresh|new displayed order|changes? (?:the )?required step order|flashes|video freeze|call drops|camera image freezes/i,
            "Synthetic incidents must not invent changing maths or miraculous glitches");
          assert.ok(txt.length>=100&&txt.length<850);
          assert.match(txt,
            /worked example|worked solution|reference sheet|revision sheet|model answer|notebook heading|earlier notes/i,
            "The only scripted V2 confound must involve a visible worked reference");
        }
        assert.equal(renderSandboxBehaviorNarrativeV2({
          phase,setId:set.setId,
          outcomeKey:set.setId+".rep_"+rep+".pattern_7",
          repNumber:rep,
        }),null,"No V2 phase or opportunity may script missing observations");
      }
    }
  }
});

test("Only V1 fictional incidents are retired for newly authored reps", () => {
  const base = { outcomeKey: "timed_method.rep_3.pattern_1", trajectoryClass: "supported" as const };
  for (let pattern = 1; pattern <= 6; pattern++) {
    assert.equal(isAuthoredSandboxOutcomeEligible({
      ...base, behaviorModelVersion: 1,
      outcomeKey: "timed_method.rep_3.pattern_" + pattern,
    }), true, "Ordinary V1 patterns remain available.");
  }
  for (const pattern of [7, 8]) {
    assert.equal(isAuthoredSandboxOutcomeEligible({
      ...base, behaviorModelVersion: 1,
      outcomeKey: "timed_method.rep_3.pattern_" + pattern,
    }), false, "Retired fictional V1 incidents cannot be newly authored.");
  }
  assert.equal(isAuthoredSandboxOutcomeEligible({
    ...base, behaviorModelVersion: 2,
    outcomeKey: "timed_method.rep_3.pattern_7",
    trajectoryClass: "not_observed",
  }), false, "No V2 authored not-observed incident.");
  assert.equal(isAuthoredSandboxOutcomeEligible({
    ...base, behaviorModelVersion: 2,
    outcomeKey: "timed_method.rep_3.pattern_8",
    trajectoryClass: "confounded",
  }), true, "The rare worked-example V2 confound remains eligible.");
  assert.equal(isAuthoredSandboxOutcomeEligible({
    ...base, behaviorModelVersion: 2,
    trajectoryClass: "not_observed",
  }), false, "No mismarked V2 non-observation.");
  assert.equal(isAuthoredSandboxOutcomeEligible({
    ...base, behaviorModelVersion: 2,
  }), true, "Ordinary V2 observations are unchanged.");
});


test("projected V4 challenge positions expose distinct prerequisite checks without changing consolidation", () => {
  const seed = selectSandboxBehaviorProfileSeed({
    baseSeed: "projected-reachability", existingSeeds: [], preferredProfiles: ["fast_recovery"],
  });
  for (const phase of ["Structured Execution", "Controlled Discomfort", "Time Pressure Stability"] as const) {
    const source = getDrillSchemaDefinitionByVersion("training", phase, 1)!;
    const current = getDrillSchemaDefinition("training", phase);
    const encountered = new Set<string>();
    let repIndex = 0;
    let previous: SandboxOutcomeDefinition["trajectoryClass"] | undefined;
    for (const set of current.sets.filter(set => !set.modelingOnly)) {
      const oldSet = source.sets.find(item => item.setId === set.setId)!;
      for (let rep = 1; rep <= set.reps; rep++, repIndex++) {
        const outcomes = Array.from({ length: 6 }, (_, index) => {
          const pattern = index + 1;
          return projectSandboxOutcomeToCurrentTrainingContract({
            key: set.setId + ".rep_" + rep + ".pattern_" + pattern,
            version: 1, phase, setId: set.setId, repNumber: rep,
            studentBehavior: "Synthetic historical fixture.", trajectoryClass: "supported", weight: 1,
            canonicalPrerequisiteSentinel: "held",
            canonicalObservations: Object.fromEntries(oldSet.fields.map(baseField => {
              const field = getFieldDefinitionForRep(oldSet, rep - 1, baseField.fieldKey) || baseField;
              return [field.fieldKey, { optionId: getRepPurposeId(oldSet, rep - 1) + "." + field.dimensionId + ".option_1" }];
            })),
          }, 1, 2);
        });
        const context = {
          canonicalPhase: phase, canonicalStability: "Medium" as const, prescribedPhase: phase,
          setId: set.setId, repNumber: rep, sequenceNumber: repIndex + 1,
          previousTrajectoryClass: previous, behaviorModelVersion: 2 as const,
          continuityTags: ["sandbox-development-plan:v1"],
          developmentTopicKey: "fractions", developmentRepIndex: repIndex,
          developmentBankKey: "sandbox_stateful_environment", developmentBankVersion: 4,
          developmentCoverageTarget: "prerequisite" as const,
        };
        const selected = selectSandboxOutcome({ seed, outcomes, context });
        assert.equal(selected.trajectoryClass,
          selectSandboxOutcome({ seed, outcomes, context: { ...context, developmentCoverageTarget: undefined } }).trajectoryClass);
        if (selected.canonicalPrerequisiteSentinel) {
          assert.equal(compareSandboxTurn({
            sequenceNumber: repIndex + 1, sessionNumber: 1, phase, setId: set.setId, repNumber: rep,
            outcome: selected, specialistObservations: selected.canonicalObservations,
            actualInterventionEvent: "none", recordedInterventionEvent: "none", conditionConformed: true,
            specialistPrerequisiteSentinel: selected.canonicalPrerequisiteSentinel,
          }).evidenceExact, true);
          encountered.add(selected.key);
        }
        previous = selected.trajectoryClass;
      }
    }
    assert.ok(encountered.size >= 1, phase + " has no reachable projected prerequisite check during an authored challenge lesson");
  }
});

test("Recovery coverage target continues the authored fast-recovery sequence on the next lesson", () => {
  const seed = selectSandboxBehaviorProfileSeed({
    baseSeed: "coverage-recovery-target",
    existingSeeds: [],
    preferredProfiles: ["fast_recovery"],
  });
  const classes: SandboxOutcomeDefinition["trajectoryClass"][] = [
    "breakdown", "conditional", "near_stable", "supported",
  ];
  let previous: SandboxOutcomeDefinition["trajectoryClass"] | undefined;
  const selected = [0, 1, 2].map((developmentRepIndex) => {
    const outcomes = classes.map((trajectoryClass) => outcomeFor({
      setId: "clarity.identification",
      repNumber: 1,
      key: `coverage_recovery_${developmentRepIndex}_${trajectoryClass}`,
      trajectoryClass,
    }));
    const result = selectSandboxOutcome({
      seed,
      outcomes,
      context: {
        canonicalPhase: "Clarity",
        canonicalStability: "Low",
        prescribedPhase: "Clarity",
        setId: "clarity.identification",
        repNumber: 1,
        sequenceNumber: developmentRepIndex + 1,
        previousTrajectoryClass: previous,
        behaviorModelVersion: 2,
        continuityTags: ["sandbox-development-plan:v1", "sandbox-recovery-continuation:v1"],
        developmentTopicKey: "fractions",
        developmentRepIndex,
        developmentCoverageTarget: "recovery",
        developmentBankKey: "sandbox_stateful_environment",
        developmentBankVersion: 4,
      },
    });
    previous = result.trajectoryClass;
    return result.trajectoryClass;
  });
  assert.deepEqual(selected, ["breakdown", "near_stable", "supported"]);

  const continuation = selectSandboxOutcome({
    seed,
    outcomes: classes.map((trajectoryClass) => outcomeFor({
      setId: "clarity.identification",
      repNumber: 1,
      key: `off_schedule_${trajectoryClass}`,
      trajectoryClass,
    })),
    context: {
      canonicalPhase: "Clarity",
      canonicalStability: "Low",
      prescribedPhase: "Clarity",
      setId: "clarity.identification",
      repNumber: 1,
      sequenceNumber: 1,
      behaviorModelVersion: 2,
      continuityTags: ["sandbox-development-plan:v1", "sandbox-recovery-continuation:v1", "sandbox-development-lessons:fractions:Clarity:1"],
      developmentTopicKey: "fractions",
      developmentRepIndex: 0,
      developmentCoverageTarget: "recovery",
      developmentBankKey: "sandbox_stateful_environment",
      developmentBankVersion: 4,
    },
  });
  assert.equal(continuation.trajectoryClass, "breakdown");
});

test("simultaneously unmet prerequisite and recovery keep the next authored recovery lesson reachable", () => {
  const seed = selectSandboxBehaviorProfileSeed({
    baseSeed: "joint-target-off-schedule", existingSeeds: [], preferredProfiles: ["fast_recovery"],
  });
  const classes: SandboxOutcomeDefinition["trajectoryClass"][] = ["breakdown", "conditional", "near_stable", "supported"];
  let previous: SandboxOutcomeDefinition["trajectoryClass"] | undefined;
  const tpsSet = getDrillSchemaDefinition("training", "Time Pressure Stability").sets.find(set => !set.modelingOnly)!;
  const selected = [0, 1, 2].map(developmentRepIndex => {
    // This selection-only fixture models a phase/position with no authored
    // prerequisite sentinel; we are testing the recovery class, not scoring.
    const outcomes = classes.map(trajectoryClass => ({ ...outcomeFor({
      setId: "clarity.identification", repNumber: 1,
      key: `joint-target-${developmentRepIndex}-${trajectoryClass}`, trajectoryClass,
    }), phase: "Time Pressure Stability" as const, setId: tpsSet.setId }));
    const result = selectSandboxOutcome({ seed, outcomes, context: {
      canonicalPhase: "Time Pressure Stability", canonicalStability: "Low",
      prescribedPhase: "Time Pressure Stability", setId: tpsSet.setId, repNumber: 1,
      sequenceNumber: developmentRepIndex + 1, previousTrajectoryClass: previous,
      behaviorModelVersion: 2,
      continuityTags: ["sandbox-development-plan:v1", "sandbox-recovery-continuation:v1",
        "sandbox-development-lessons:fractions:Time Pressure Stability:1"],
      developmentTopicKey: "fractions", developmentRepIndex,
      developmentCoverageTarget: "prerequisite_and_recovery",
      developmentBankKey: "sandbox_stateful_environment", developmentBankVersion: 4,
    }});
    previous = result.trajectoryClass;
    return result.trajectoryClass;
  });
  assert.deepEqual(selected, ["breakdown", "near_stable", "supported"]);
});
