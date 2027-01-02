import { SANDBOX_DEVELOPMENT_PLAN_V1_BANK, hasSandboxDevelopmentPlan, hasSandboxRecoveryContinuation, sandboxDevelopmentCandidates, sandboxDevelopmentLessons, sandboxDevelopmentDraw, sandboxDevelopmentRecoveryLesson } from "./sandboxDevelopmentPlan";
import { PHASES, type TopicPhase, type TopicStability } from "./topicConditioningEngine";
import { normalizeCapabilityProgressionState, type CapabilityStability, type ProgressionAuthority } from "./capabilityProgressionAuthority";
import {
  getDrillSchemaDefinition,
  getDrillSchemaDefinitionByVersion,
  getEvidenceSelectionIdentity,
  getFieldDefinitionForRep,
  getFieldDefinitionsForRep,
  getRepPurposeId,
  resolveEvidenceSelection,
  type SubmittedEvidenceSet,
} from "./responseIntegrityDrillRegistry";
import {
  TRAINING_INHERITED_RESCUE_SIGNAL_FIELD,
  TRAINING_INHERITED_RESCUE_SIGNAL_OPTIONS,
  TRAINING_INTERVENTION_FIELD,
  TRAINING_PREREQUISITE_SENTINEL_FIELD,
  getTrainingPrerequisiteSentinelDefinition,
  trainingEvidenceStatusKey,
  type TrainingEvidenceStatus,
  type TrainingInheritedRescueSignal,
  type TrainingInterventionEvent,
  type TrainingPrerequisiteSentinelResult,
} from "./trainingEvidenceCapture";
import {
  evaluateTrainingEvidence,
  resolveTrainingEvidenceAuthorityRoute,
  trainingEvidenceClassForRawBehavior,
  trainingRawObservationRequiresPrerequisiteSentinel,
  type TrainingEvidenceAuthorityRoute,
} from "./trainingEvidenceEvaluator";
import {
  resolveResponseEvidenceDimension,
  type ResponseEvidenceClass,
  type ResponseEvidenceDimensionState,
} from "./responseEvidenceModel";
import { sandboxTrainingOpportunityKey } from "./sandboxQualificationPolicy";
import type { TrainingDimensionId } from "./trainingEvidenceContract";
import { isSandboxBehaviorTransitionPlausible, sandboxBehaviorObservableSignatureMultiplier, sandboxBehaviorProfileMultiplier, sandboxBehaviorTransitionMultiplier } from "./sandboxBehaviorProfiles";
import { renderSandboxBehaviorNarrativeV2 } from "./sandboxBehaviorNarrativesV2";
import { DIAGNOSIS_OBSERVATION_MATRIX, type DiagnosisDimensionId } from "./diagnosisObservationMatrix";
import { getTrainingObservationDefinitionV2 } from "./trainingObservationContractV2";
import {
  getLegacyStatefulSandboxV1RequiredStructureStepPlanAudit,
  getLegacyStatefulSandboxV1ScenarioTruthAudit,
  renderLegacyStatefulSandboxV1StudentBehavior,
} from "./statefulSandboxV1ScenarioTruthAudit";

export const SANDBOX_CAPABILITY_LAYERS = [
  "condition_integrity",
  "observation_integrity",
  "evidence_integrity",
  "authority_integrity",
  "continuity_integrity",
] as const;

export const SANDBOX_TRAINING_OBSERVATION_PROTOCOL_VERSION = 2;

export type SandboxCapabilityLayer = typeof SANDBOX_CAPABILITY_LAYERS[number];
export type SandboxTrajectoryClass = ResponseEvidenceClass;

export type SandboxCanonicalObservation = {
  optionId: string;
  evidenceStatus?: TrainingEvidenceStatus;
};

export type SandboxOutcomeDefinition = {
  key: string;
  version: number;
  phase: TopicPhase;
  setId: string;
  repNumber: number;
  studentBehavior: string;
  canonicalObservations: Record<string, SandboxCanonicalObservation>;
  canonicalPrerequisiteSentinel?: TrainingPrerequisiteSentinelResult;
  canonicalInheritedRescueSignal?: TrainingInheritedRescueSignal;
  trajectoryClass: SandboxTrajectoryClass;
  weight: number;
  allowedCanonicalPhases?: TopicPhase[];
  allowedCanonicalStabilities?: TopicStability[];
  compatiblePreviousTrajectoryClasses?: SandboxTrajectoryClass[];
  requiresAnyContinuityTags?: string[];
  excludesContinuityTags?: string[];
  emitsContinuityTags?: string[];
  clearsContinuityTags?: string[];
  challengeCapabilities?: SandboxCapabilityLayer[];
};

/**
 * Eligibility for AUTHORING the next Sandbox rep. It must never be used to
 * reinterpret or edit previously stored V1 evidence. V1's scripted
 * non-observation and display-glitch confounds (patterns 7/8) are retired.
 * V2 keeps only the rare, worked-example-based confound (pattern 8).
 */
export function isAuthoredSandboxOutcomeEligible(input: {
  behaviorModelVersion: 1 | 2;
  outcomeKey: string;
  trajectoryClass: SandboxTrajectoryClass;
}): boolean {
  if (input.behaviorModelVersion === 1)
    return !/\.pattern_[78]$/.test(input.outcomeKey);
  return !/\.pattern_7$/.test(input.outcomeKey) &&
    input.trajectoryClass !== "not_observed";
}

export type SandboxOutcomeSelectionContext = {
  canonicalPhase: TopicPhase;
  canonicalStability: TopicStability;
  prescribedPhase: TopicPhase;
  setId: string;
  repNumber: number;
  sequenceNumber: number;
  previousTrajectoryClass?: SandboxTrajectoryClass | null;
  continuityTags?: string[];
  earliestUnsupportedCapability?: SandboxCapabilityLayer | null;
  recentOutcomeKeys?: string[];
  /** Legacy trajectories remain V1; new trajectories opt into V2. */
  behaviorModelVersion?: 1 | 2;
  developmentTopicKey?: string;
  developmentRepIndex?: number;
  /** Server-owned targets expose authored evidence opportunities; they never
   * change observation grading or progression authority. */
  developmentCoverageTarget?: "prerequisite" | "recovery" | "prerequisite_and_recovery";
  developmentBankKey?: string;
  developmentBankVersion?: number;
  seenPrerequisiteOpportunityKeys?: string[];
};

export type SandboxSubmittedObservation = {
  optionId: string;
  evidenceStatus?: TrainingEvidenceStatus;
};

export type SandboxCompletedTurn = {
  sequenceNumber: number;
  sessionNumber: number;
  phase: TopicPhase;
  setId: string;
  repNumber: number;
  outcome: SandboxOutcomeDefinition;
  actualInterventionEvent: TrainingInterventionEvent;
  recordedInterventionEvent: TrainingInterventionEvent;
  conditionConformed: boolean | null;
  specialistObservations: Record<string, SandboxSubmittedObservation>;
  specialistPrerequisiteSentinel?: TrainingPrerequisiteSentinelResult;
  specialistInheritedRescueSignal?: TrainingInheritedRescueSignal;
};

export type SandboxCapabilityOccurrence = {
  layer: SandboxCapabilityLayer;
  evidenceClass: ResponseEvidenceClass;
  sequenceNumber: number;
  sessionNumber: number;
  phase: TopicPhase;
  setId: string;
  repNumber: number;
  reason: string;
};

export type SandboxTurnComparison = {
  totalObservations: number;
  matchingOptions: number;
  matchingEvidenceStatuses: number;
  observationExact: boolean;
  evidenceExact: boolean;
  interventionRecordExact: boolean;
  capabilityEvidence: SandboxCapabilityOccurrence[];
};

export type SandboxSessionEvaluation = {
  canonicalRoute: TrainingEvidenceAuthorityRoute;
  specialistRoute: TrainingEvidenceAuthorityRoute;
  systemOutcomeMatched: boolean;
  canonicalNext: {
    phase: TopicPhase;
    stability: CapabilityStability;
    progressionAuthority: ProgressionAuthority;
  };
  specialistNext: {
    phase: TopicPhase;
    stability: CapabilityStability;
    progressionAuthority: ProgressionAuthority;
  };
  capabilityEvidence: SandboxCapabilityOccurrence[];
  studentStateAuthoritative: false;
  evidenceScope: "sandbox";
};

export type SandboxCapabilityReadinessPolicyStatus = "candidate" | "approved";

export type SandboxCapabilityReadinessPolicy = {
  policyVersion: number;
  status: SandboxCapabilityReadinessPolicyStatus;
  minimumValidOpportunitiesByCapability: Record<SandboxCapabilityLayer, number>;
  breadth: {
    minimumDistinctPhases: number;
    minimumDistinctSets: number;
    minimumDistinctRepPositions: number;
    minimumCompletedSessions: number;
    requireStateChange: boolean;
    requireBreakdownRecovery: boolean;
  };
  nextStage: "practicals";
};

export type SandboxExposureSummary = {
  distinctPhases: number;
  distinctSets: number;
  distinctRepPositions: number;
  completedSessions: number;
  stateChangeObserved: boolean;
  breakdownRecoveryObserved: boolean;
};

export type SandboxCapabilityLayerStatus = {
  layer: SandboxCapabilityLayer;
  state: ResponseEvidenceDimensionState;
  validOpportunityCount: number;
  supportedCount: number;
  breakdownCount: number;
  recoveredAfterBreakdown: boolean;
  minimumValidOpportunities: number;
  prerequisiteSupported: boolean;
  authoritative: boolean;
};

export type SandboxCapabilityReadinessEvaluation = {
  policyStatus: SandboxCapabilityReadinessPolicyStatus;
  layers: SandboxCapabilityLayerStatus[];
  earliestUnsupportedCapability: SandboxCapabilityLayer | null;
  capabilityEvidenceReady: boolean;
  breadthReady: boolean;
  longitudinalReady: boolean;
  evidenceReady: boolean;
  practicalsReady: boolean;
  automaticTransition: false;
  nextStage: "practicals";
  reason: string;
};

const normalizeStatus = (status?: TrainingEvidenceStatus): TrainingEvidenceStatus =>
  status === "not_observed" || status === "confounded" ? status : "observed";

const nonEmptyStrings = (values?: string[]) =>
  (values || []).map((value) => String(value || "").trim()).filter(Boolean);

const hashUnit = (value: string) => {
  let hash = 0x811c9dc5;
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0) / 0xffffffff;
};

export function projectSandboxOutcomeToCurrentTrainingContract(
  definition: SandboxOutcomeDefinition,
  sourceTrainingSchemaVersion: number,
  behaviorModelVersion: 1 | 2 = 1,
): SandboxOutcomeDefinition {
  const currentSchema = getDrillSchemaDefinition("training", definition.phase);
  if (sourceTrainingSchemaVersion === currentSchema.schemaVersion) {
    return definition;
  }

  const sourceSchema = getDrillSchemaDefinitionByVersion(
    "training",
    definition.phase,
    sourceTrainingSchemaVersion,
  );
  if (!sourceSchema) {
    throw new Error(
      `Sandbox outcome ${definition.key} references unsupported Training schema v${sourceTrainingSchemaVersion}.`,
    );
  }

  const sourceSet = sourceSchema.sets.find(
    (candidate) => candidate.setId === definition.setId,
  );
  const currentSet = currentSchema.sets.find(
    (candidate) => candidate.setId === definition.setId,
  );
  if (!sourceSet || !currentSet) {
    throw new Error(
      `Sandbox outcome ${definition.key} cannot reconcile Training set ${definition.setId}.`,
    );
  }

  const scenarioTruthAudit =
    sourceTrainingSchemaVersion === 1
      ? getLegacyStatefulSandboxV1ScenarioTruthAudit({
          phase: definition.phase,
          outcomeKey: definition.key,
        })
      : null;
  if (sourceTrainingSchemaVersion === 1 && !scenarioTruthAudit) {
    throw new Error(
      `Sandbox outcome ${definition.key} has no V1 scenario-truth audit.`,
    );
  }

  const repIndex = definition.repNumber - 1;
  const currentFields = getFieldDefinitionsForRep(currentSet, repIndex);
  const canonicalObservations = Object.fromEntries(
    currentFields.map((currentField) => {
      const fieldKey = currentField.fieldKey;
      let evidenceClass: ResponseEvidenceClass | null = null;
      let evidenceStatus: TrainingEvidenceStatus = "observed";

      if (
        currentField.dimensionId ===
        "condition.required_structure.step_plan_accuracy"
      ) {
        const conditionAudit =
          getLegacyStatefulSandboxV1RequiredStructureStepPlanAudit(
            definition.key,
          );
        if (!conditionAudit) {
          throw new Error(
            `Sandbox outcome ${definition.key} has no audited Required Structure step-plan truth.`,
          );
        }
        evidenceClass = conditionAudit.evidenceClass;
        evidenceStatus = conditionAudit.evidenceStatus;
      } else {
        const canonical = definition.canonicalObservations[fieldKey];
        if (!canonical?.optionId) {
          throw new Error(
            `Sandbox outcome ${definition.key} is missing historical observation ${fieldKey} required by current Training.`,
          );
        }
        const sourceResolved = resolveEvidenceSelection({
          mode: "training",
          phase: definition.phase,
          setId: definition.setId,
          repIndex,
          fieldKey,
          optionId: canonical.optionId,
          schemaVersion: sourceTrainingSchemaVersion,
        });
        if (!sourceResolved) {
          throw new Error(
            `Sandbox outcome ${definition.key} has an invalid historical option for ${fieldKey}.`,
          );
        }

        const rawLabel =
          sourceResolved.field.optionLabels?.[sourceResolved.optionIndex] || "";
        const dimensionId =
          sourceResolved.field.dimensionId as TrainingDimensionId;
        const auditedObservation =
          scenarioTruthAudit?.observations[dimensionId] || null;
        evidenceClass =
          auditedObservation?.evidenceClass ||
          sourceResolved.evidenceClass ||
          trainingEvidenceClassForRawBehavior(dimensionId, rawLabel);
        evidenceStatus = normalizeStatus(
          auditedObservation?.evidenceStatus || canonical.evidenceStatus,
        );
      }

      if (
        !evidenceClass ||
        evidenceClass === "not_observed" ||
        evidenceClass === "confounded"
      ) {
        throw new Error(
          `Sandbox outcome ${definition.key} cannot reconcile ${fieldKey} into a decision evidence class.`,
        );
      }

      // A visible worked example can contaminate more than the immediately
      // prompted step. V2 must not certify independent repetition or timed
      // completion integrity from a response influenced by a reference cue.
      // V1 historical truth and all six normal outcome patterns are immutable.
      if (
        behaviorModelVersion === 2 &&
        /\.pattern_8$/.test(definition.key) &&
        (
          (definition.phase === "Structured Execution" &&
            (currentField.dimensionId === "execution.repeatability" ||
              currentField.dimensionId === "execution.independence")) ||
          (definition.phase === "Time Pressure Stability" &&
            currentField.dimensionId === "time.completion_integrity")
        )
      ) {
        evidenceStatus = "confounded";
      }

      const optionIndex =
        currentField.optionEvidenceClasses?.findIndex(
          (candidate) => candidate === evidenceClass,
        ) ?? -1;
      if (optionIndex < 0) {
        throw new Error(
          `Sandbox outcome ${definition.key} cannot map ${fieldKey} ${evidenceClass} into Training V${currentSchema.schemaVersion}.`,
        );
      }

      const identity = getEvidenceSelectionIdentity({
        mode: "training",
        phase: definition.phase,
        setName: currentSet.setName,
        repIndex,
        fieldKey,
        optionIndex,
      });
      if (!identity) {
        throw new Error(
          `Sandbox outcome ${definition.key} could not resolve current option identity for ${fieldKey}.`,
        );
      }

      return [
        fieldKey,
        {
          optionId: identity.optionId,
          evidenceStatus,
        },
      ];
    }),
  );

  const decisionClasses: ResponseEvidenceClass[] = currentFields
    .filter((field) => field.decisionEligible !== false)
    .map((field) => {
      const canonical = canonicalObservations[field.fieldKey];
      const status = normalizeStatus(canonical?.evidenceStatus);
      if (status === "confounded") return "confounded";
      if (status === "not_observed") return "not_observed";
      const resolved = resolveEvidenceSelection({
        mode: "training",
        phase: definition.phase,
        setId: definition.setId,
        repIndex,
        fieldKey: field.fieldKey,
        optionId: canonical?.optionId || "",
        schemaVersion: currentSchema.schemaVersion,
      });
      return (resolved?.evidenceClass || "confounded") as ResponseEvidenceClass;
    });

  const auditedTrajectoryClass: ResponseEvidenceClass =
    decisionClasses.includes("breakdown")
      ? "breakdown"
      : decisionClasses.includes("conditional")
        ? "conditional"
        : decisionClasses.includes("near_stable")
          ? "near_stable"
          : decisionClasses.includes("confounded")
            ? "confounded"
            : decisionClasses.includes("not_observed")
              ? "not_observed"
              : "supported";

  const auditedStudentBehavior =
    scenarioTruthAudit
      ? behaviorModelVersion === 2
        ? renderSandboxBehaviorNarrativeV2({
            phase: definition.phase,
            setId: definition.setId,
            outcomeKey: definition.key,
            repNumber: definition.repNumber,
          })
        : renderLegacyStatefulSandboxV1StudentBehavior({
            phase: definition.phase,
            setId: definition.setId,
            outcomeKey: definition.key,
            repNumber: definition.repNumber,
            repCount: currentSet.reps,
          })
      : null;
  if (scenarioTruthAudit && !auditedStudentBehavior) {
    throw new Error(
      `Sandbox outcome ${definition.key} could not render its audited student behavior.`,
    );
  }

  // A scene alone can omit a dimension the runner requires (for example,
  // immediate application in Light Apply). Describe every exposed observation
  // without publishing private option IDs or changing its scoring truth.
  const observationDetails = behaviorModelVersion === 2
    ? currentFields.map(field => {
        const canonical = canonicalObservations[field.fieldKey];
        const resolved = resolveEvidenceSelection({
          mode: "training", phase: definition.phase, setId: definition.setId,
          repIndex, fieldKey: field.fieldKey, optionId: canonical.optionId,
          schemaVersion: currentSchema.schemaVersion,
        });
        if (!resolved) throw new Error("Sandbox response has unknown observation truth.");
        const dimension = getTrainingObservationDefinitionV2(field.dimensionId as TrainingDimensionId);
        const label = resolved.field.optionLabels?.[resolved.optionIndex];
        const status = normalizeStatus(canonical.evidenceStatus);
        const detail = status === "observed" && field.dimensionId === "time.pace" && resolved.evidenceClass === "breakdown"
          ? "The student panicked or rushed uncontrollably; deliberate pace control was lost."
          : status === "observed"
          ? (label && (resolved.field.optionDetails?.[label] ||
              dimension?.options.find(option => option.label === label)?.detail))
          : (DIAGNOSIS_OBSERVATION_MATRIX[field.dimensionId as DiagnosisDimensionId]
              ?.options.find(option => option.id === status)?.detail ||
              (field.dimensionId === "condition.required_structure.step_plan_accuracy" && status === "confounded"
                ? "A visible worked example supplied the step plan; independent planning cannot be established."
                : null));
        if (!detail) throw new Error("Sandbox response has no observable behavior description.");
        return `${dimension?.label || field.observationQuestion}: ${detail}`;
      })
    : [];

  // Rescue-seeking is independently scored in TPS. It must be observable in
  // the issued response rather than inferred from pace, silence, or completion.
  if (behaviorModelVersion === 2 && definition.phase === "Time Pressure Stability" &&
      definition.canonicalInheritedRescueSignal !== undefined) {
    const rescue = TRAINING_INHERITED_RESCUE_SIGNAL_OPTIONS.find(
      option => option.id === definition.canonicalInheritedRescueSignal,
    );
    if (!rescue) throw new Error("Sandbox response has unknown rescue behavior.");
    observationDetails.push(`Help-seeking during the timed attempt: ${rescue.detail}`);
  }

  const continuityTags = new Set(definition.emitsContinuityTags || []);
  if (auditedTrajectoryClass === "breakdown") {
    continuityTags.add("recent_breakdown");
  } else {
    continuityTags.delete("recent_breakdown");
  }

  const requiresPrerequisiteCheck = currentFields.some(field => {
    const canonical = canonicalObservations[field.fieldKey];
    const resolved = resolveEvidenceSelection({
      mode: "training", phase: definition.phase, setId: definition.setId,
      repIndex, fieldKey: field.fieldKey, optionId: canonical.optionId,
      schemaVersion: currentSchema.schemaVersion,
    });
    return Boolean(resolved && trainingRawObservationRequiresPrerequisiteSentinel({
      phase: definition.phase, fieldKey: field.fieldKey,
      rawOption: resolved.field.optionLabels?.[resolved.optionIndex] || "",
      explicitStatus: canonical.evidenceStatus,
    }));
  });

  return {
    ...definition,
    studentBehavior: [auditedStudentBehavior || definition.studentBehavior, ...observationDetails].join("\n\n"),
    canonicalObservations,
    trajectoryClass: auditedTrajectoryClass,
    emitsContinuityTags: [...continuityTags],
    ...(behaviorModelVersion === 2 ? {
      // A historical bank auxiliary result is not an observation opportunity.
      // Match the current runner's applicability; preserve V1 and stored events.
      ...(definition.canonicalPrerequisiteSentinel !== undefined ? {
        canonicalPrerequisiteSentinel: requiresPrerequisiteCheck
          ? definition.canonicalPrerequisiteSentinel : undefined,
      } : {}),
      ...(definition.canonicalInheritedRescueSignal !== undefined ? {
        canonicalInheritedRescueSignal: definition.phase === "Time Pressure Stability"
          ? definition.canonicalInheritedRescueSignal : undefined,
      } : {}),
    } : {}),
  };
}

export function validateSandboxOutcomeDefinition(definition: SandboxOutcomeDefinition) {
  if (!definition.key.trim()) throw new Error("Sandbox outcome key is required.");
  if (!Number.isInteger(definition.version) || definition.version < 1) {
    throw new Error("Sandbox outcome version must be a positive integer.");
  }
  if (!definition.studentBehavior.trim()) {
    throw new Error("Sandbox outcome student behaviour is required.");
  }
  if (!Number.isFinite(definition.weight) || definition.weight <= 0) {
    throw new Error("Sandbox outcome weight must be positive.");
  }
  if (!PHASES.includes(definition.phase)) {
    throw new Error("Sandbox outcome phase is invalid.");
  }

  const schema = getDrillSchemaDefinition("training", definition.phase);
  const set = schema.sets.find((candidate) => candidate.setId === definition.setId);
  if (!set || set.modelingOnly) {
    throw new Error(`Sandbox outcome set ${definition.setId} is not a scored ${definition.phase} Training set.`);
  }
  if (!Number.isInteger(definition.repNumber) || definition.repNumber < 1 || definition.repNumber > set.reps) {
    throw new Error(`Sandbox outcome rep ${definition.repNumber} is invalid for ${definition.setId}.`);
  }

  const repIndex = definition.repNumber - 1;
  const repFields = getFieldDefinitionsForRep(set, repIndex);
  for (const field of repFields) {
    const canonical = definition.canonicalObservations[field.fieldKey];
    if (!canonical?.optionId) {
      throw new Error(
        `Sandbox outcome ${definition.key} is missing canonical observation ${field.fieldKey}.`,
      );
    }
    const resolved = resolveEvidenceSelection({
      mode: "training",
      phase: definition.phase,
      setId: definition.setId,
      repIndex,
      fieldKey: field.fieldKey,
      optionId: canonical.optionId,
      schemaVersion: schema.schemaVersion,
    });
    if (!resolved) {
      throw new Error(
        `Sandbox outcome ${definition.key} has an invalid option for ${field.fieldKey}.`,
      );
    }
    normalizeStatus(canonical.evidenceStatus);
  }

  const canonicalKeys = Object.keys(definition.canonicalObservations);
  const registeredKeys = repFields.map((field) => field.fieldKey);
  for (const key of canonicalKeys) {
    if (!registeredKeys.includes(key)) {
      throw new Error(`Sandbox outcome ${definition.key} contains unknown observation ${key}.`);
    }
  }

  for (const phase of definition.allowedCanonicalPhases || []) {
    if (!PHASES.includes(phase)) throw new Error("Sandbox outcome has an invalid canonical-phase constraint.");
  }
  for (const capability of definition.challengeCapabilities || []) {
    if (!SANDBOX_CAPABILITY_LAYERS.includes(capability)) {
      throw new Error("Sandbox outcome has an invalid Specialist capability target.");
    }
  }
}

const matchesContinuity = (
  definition: SandboxOutcomeDefinition,
  context: SandboxOutcomeSelectionContext,
) => {
  if (
    definition.allowedCanonicalPhases?.length &&
    !definition.allowedCanonicalPhases.includes(context.canonicalPhase)
  ) return false;
  if (
    definition.allowedCanonicalStabilities?.length &&
    !definition.allowedCanonicalStabilities.includes(context.canonicalStability)
  ) return false;
  if (
    definition.compatiblePreviousTrajectoryClasses?.length &&
    context.previousTrajectoryClass &&
    !definition.compatiblePreviousTrajectoryClasses.includes(context.previousTrajectoryClass)
  ) return false;

  const tags = new Set(nonEmptyStrings(context.continuityTags));
  const required = nonEmptyStrings(definition.requiresAnyContinuityTags);
  if (required.length && !required.some((tag) => tags.has(tag))) return false;
  if (nonEmptyStrings(definition.excludesContinuityTags).some((tag) => tags.has(tag))) return false;
  return true;
};

function hasAuthoredPrerequisiteTrigger(definition: SandboxOutcomeDefinition): boolean {
  if (!definition.canonicalPrerequisiteSentinel ||
      !getTrainingPrerequisiteSentinelDefinition(definition.phase)) return false;
  const schema = getDrillSchemaDefinition("training", definition.phase);
  const set = schema.sets.find((candidate) => candidate.setId === definition.setId);
  if (!set || set.modelingOnly) return false;
  const repIndex = definition.repNumber - 1;
  return getFieldDefinitionsForRep(set, repIndex).some((field) => {
    const canonical = definition.canonicalObservations[field.fieldKey];
    if (!canonical?.optionId) return false;
    const resolved = resolveEvidenceSelection({
      mode: "training", phase: definition.phase, setId: definition.setId,
      repIndex, fieldKey: field.fieldKey, optionId: canonical.optionId,
      schemaVersion: schema.schemaVersion,
    });
    return Boolean(resolved && trainingRawObservationRequiresPrerequisiteSentinel({
      phase: definition.phase,
      fieldKey: field.fieldKey,
      rawOption: resolved.field.optionLabels?.[resolved.optionIndex] || "",
      explicitStatus: canonical.evidenceStatus,
    }));
  });
}

export function selectSandboxOutcome(input: {
  seed: string;
  outcomes: SandboxOutcomeDefinition[];
  context: SandboxOutcomeSelectionContext;
}): SandboxOutcomeDefinition {
  const baseCandidates = input.outcomes.filter((definition) =>
    definition.phase === input.context.prescribedPhase &&
    definition.setId === input.context.setId &&
    definition.repNumber === input.context.repNumber
  );
  if (!baseCandidates.length) {
    throw new Error(
      `Sandbox Outcome Matrix has no outcomes for ${input.context.prescribedPhase} / ${input.context.setId} / rep ${input.context.repNumber}.`,
    );
  }

  const compatible = baseCandidates.filter((definition) => matchesContinuity(definition, input.context));
  if (!compatible.length) {
    throw new Error(
      `Sandbox Outcome Matrix has no state-compatible outcomes for ${input.context.prescribedPhase} / ${input.context.setId} / rep ${input.context.repNumber}.`,
    );
  }

  // V2 does not manufacture missing observations as simulated student
  // personalities. Genuine missing evidence remains a possible observation
  // status in the Specialist's evidence workflow, never a generated student
  // outcome. V1 historical outcome selection is left unchanged.
  //
  // The only authored V2 evidence incident is a reference/worked example
  // compromising independence. A deterministic 2% eligibility *window*
  // allows it to compete with routine student behaviour exceptionally; it
  // neither guarantees a 2% incidence nor describes real-world prevalence.
  const v2ConfoundEligibilityWindow =
    input.context.behaviorModelVersion === 2 &&
    hashUnit([
      "sandbox-v2-rare-evidence-integrity-v1",
      input.seed,
      input.context.sequenceNumber,
      input.context.prescribedPhase,
      input.context.setId,
      input.context.repNumber,
    ].join(":")) < 0.02;
  const plausible = input.context.behaviorModelVersion === 2
    ? compatible.filter((definition) => {
        // Keep legacy pattern 7 in the historical bank, but never select it
        // for a V2 student. There is no fabricated "not observed" scenario.
        if (
          /\.pattern_7$/.test(definition.key) ||
          definition.trajectoryClass === "not_observed"
        ) return false;

        const confoundedIncident =
          /\.pattern_8$/.test(definition.key) ||
          definition.trajectoryClass === "confounded";
        if (confoundedIncident && !v2ConfoundEligibilityWindow) return false;

        return isSandboxBehaviorTransitionPlausible({
          trajectoryClass: definition.trajectoryClass,
          previousTrajectoryClass: input.context.previousTrajectoryClass,
          continuityTags: input.context.continuityTags,
        });
      })
    : compatible;
  if (!plausible.length) {
    throw new Error(
      `Sandbox Outcome Matrix has no plausible behavioural continuation for ${input.context.prescribedPhase} / ${input.context.setId} / rep ${input.context.repNumber}.`,
    );
  }

  if (hasSandboxDevelopmentPlan(input.context.continuityTags)) {
    if (input.context.behaviorModelVersion !== 2 || !input.context.developmentTopicKey ||
        !Number.isInteger(input.context.developmentRepIndex) || input.context.developmentRepIndex! < 0) {
      throw new Error("Sandbox development plan requires versioned, owned lesson context.");
    }
    const completedLessons = sandboxDevelopmentLessons(input.context.continuityTags!, input.context.developmentTopicKey, input.context.prescribedPhase);
    const targetsRecovery = (input.context.developmentCoverageTarget === "recovery" ||
      input.context.developmentCoverageTarget === "prerequisite_and_recovery") &&
      input.context.behaviorModelVersion === 2 &&
      hasSandboxRecoveryContinuation(input.context.continuityTags) &&
      input.context.developmentBankKey === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankKey &&
      input.context.developmentBankVersion === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankVersion;
    const planned = sandboxDevelopmentCandidates({
      seed: input.seed, candidates: plausible, phase: input.context.prescribedPhase,
      completedLessons,
      recoveryCoverageUnmet: targetsRecovery,
      repIndex: input.context.developmentRepIndex!, previous: input.context.previousTrajectoryClass,
    });
    // Coverage may rank equivalent developmental scenes, never change the response class.
    const targetsPrerequisite = (input.context.developmentCoverageTarget === "prerequisite" ||
      input.context.developmentCoverageTarget === "prerequisite_and_recovery") &&
      input.context.behaviorModelVersion === 2 &&
      input.context.developmentBankKey === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankKey &&
      input.context.developmentBankVersion === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankVersion &&
      getTrainingPrerequisiteSentinelDefinition(input.context.prescribedPhase) !== null;
    if (targetsRecovery && !sandboxDevelopmentRecoveryLesson({
      seed: input.seed,
      completedLessons,
      recoveryCoverageUnmet: true,
    })) {
      throw new Error("Sandbox recovery coverage can only route to the existing authored recovery lesson; it cannot force a breakdown.");
    }
    if (targetsPrerequisite) {
      const seen = new Set(input.context.seenPrerequisiteOpportunityKeys || []);
      const eligible = planned.filter((item) => {
        if (!hasAuthoredPrerequisiteTrigger(item)) return false;
        const opportunityKey = sandboxTrainingOpportunityKey({
          bankKey: input.context.developmentBankKey!,
          bankVersion: input.context.developmentBankVersion!,
          phase: item.phase,
          setId: item.setId,
          repNumber: item.repNumber,
          outcomeKey: item.key,
          outcomeVersion: item.version,
        });
        return !seen.has(opportunityKey);
      });
      if (eligible.length) {
        // The private bank already authored both the breakdown and its separate
        // prerequisite response. Select an unseen authored opportunity when
        // coverage needs it; the Specialist still earns credit only through
        // the normal observation and evidence checks.
        const score = (item: SandboxOutcomeDefinition) => -Math.log(sandboxDevelopmentDraw([
          "sandbox-coverage-prerequisite-v1", input.seed,
          input.context.sequenceNumber, item.key, item.version,
        ].join(":"))) / Math.max(0.05, item.weight);
        return [...eligible].sort((a, b) => score(a) - score(b) || a.key.localeCompare(b.key))[0];
      }
    }
    if (targetsRecovery) {
      // Recovery is a session-level opportunity: an authored challenge lesson
      // preserves breakdown -> intermediate -> supported. The versioned
      // continuation schedule may author this arc on the next lesson while
      // Recovery is unmet; it never changes another profile or grants credit.
      const recent = new Set(input.context.recentOutcomeKeys || []);
      const fresh = planned.filter((item) => !recent.has(item.key));
      const scenes = fresh.length ? fresh : planned;
      const score = (item: SandboxOutcomeDefinition) => -Math.log(sandboxDevelopmentDraw([
        "sandbox-coverage-recovery-v1", input.seed, input.context.sequenceNumber,
        input.context.developmentTopicKey, item.key, item.version,
      ].join(":"))) / Math.max(0.05, item.weight);
      return [...scenes].sort((a, b) => score(a) - score(b) || a.key.localeCompare(b.key))[0];
    }
    // Retain the already-gated exceptional worked-example incident during
    // initial development only, after the profile's opening opportunities.
    if (input.context.developmentRepIndex === 2 &&
        sandboxDevelopmentLessons(input.context.continuityTags!, input.context.developmentTopicKey, input.context.prescribedPhase) === 0) {
      planned.push(...plausible.filter(item => item.trajectoryClass === "confounded"));
    }
    const recent = new Set(input.context.recentOutcomeKeys || []);
    const fresh = planned.filter(item => !recent.has(item.key));
    const scenes = fresh.length ? fresh : planned;
    const score = (item: SandboxOutcomeDefinition) => -Math.log(sandboxDevelopmentDraw([
      "sandbox-development-selection-v1", input.seed, input.context.sequenceNumber,
      input.context.developmentTopicKey, item.key, item.version,
    ].join(":"))) / Math.max(0.05, item.weight);
    return [...scenes].sort((a, b) => score(a) - score(b) || a.key.localeCompare(b.key))[0];
  }

  const recent = new Set(input.context.recentOutcomeKeys || []);
  const nonRepeated = plausible.filter((definition) => !recent.has(definition.key));
  const repetitionEligible = nonRepeated.length ? nonRepeated : plausible;
  const target = input.context.earliestUnsupportedCapability || null;
  const targeted = target
    ? repetitionEligible.filter((definition) =>
        definition.challengeCapabilities?.includes(target)
      )
    : [];
  // Keep V2 recovery, retained support and observable uneven continuation
  // eligible beside capability challenges.
  // Hard targeting must not suppress the very transitions that make recovery
  // and subsequent phase development possible. State compatibility, repetition
  // and the prohibition on an immediate breakdown-to-supported jump were
  // already applied above. Eligibility never guarantees a recovery outcome.
  const recoveryCandidates = input.context.behaviorModelVersion === 2
    ? repetitionEligible.filter((definition) => {
        const previous = input.context.previousTrajectoryClass;
        if (previous === "breakdown") {
          return definition.trajectoryClass === "conditional" || definition.trajectoryClass === "near_stable";
        }
        if (previous === "conditional") {
          return definition.trajectoryClass === "near_stable" || definition.trajectoryClass === "supported";
        }
        if (previous === "near_stable") {
          return definition.trajectoryClass === "supported";
        }
        if (previous === "supported") {
          // A supported response must be allowed either to hold or to weaken
          // naturally. Otherwise hard capability targeting can make the
          // uneven-performer signature unobservable by excluding every
          // supported -> near-stable/conditional transition.
          return definition.trajectoryClass === "supported" ||
            definition.trajectoryClass === "near_stable" ||
            definition.trajectoryClass === "conditional";
        }
        return false;
      })
    : [];
  const profileSignatureCandidates = input.context.behaviorModelVersion === 2
    ? repetitionEligible.filter((definition) =>
        sandboxBehaviorObservableSignatureMultiplier({
          seed: input.seed,
          phase: definition.phase,
          trajectoryClass: definition.trajectoryClass,
          previousTrajectoryClass: input.context.previousTrajectoryClass,
          continuityTags: input.context.continuityTags,
          outcomeKey: definition.key,
        }) > 1
      )
    : [];
  const candidates = targeted.length
    ? [...new Set([...targeted, ...recoveryCandidates, ...profileSignatureCandidates])]
    : repetitionEligible;

  return [...candidates].sort((a, b) => {
    const scoreFor = (definition: SandboxOutcomeDefinition) =>
      hashUnit(
        [
          input.seed,
          input.context.sequenceNumber,
          input.context.prescribedPhase,
          input.context.setId,
          input.context.repNumber,
          definition.key,
          definition.version,
        ].join(":"),
      ) / Math.max(
        0.05,
        definition.weight *
          sandboxBehaviorProfileMultiplier({
            seed: input.seed,
            phase: definition.phase,
            trajectoryClass: definition.trajectoryClass,
          }) *
          (input.context.behaviorModelVersion === 2 ? sandboxBehaviorTransitionMultiplier({
            seed: input.seed,
            phase: definition.phase,
            trajectoryClass: definition.trajectoryClass,
            previousTrajectoryClass: input.context.previousTrajectoryClass,
            continuityTags: input.context.continuityTags,
            outcomeKey: definition.key,
          }) : 1),
      );
    return scoreFor(a) - scoreFor(b) || a.key.localeCompare(b.key);
  })[0];
}

export function nextSandboxContinuityState(input: {
  currentTags?: string[];
  outcome: SandboxOutcomeDefinition;
}) {
  const tags = new Set(nonEmptyStrings(input.currentTags));
  for (const tag of nonEmptyStrings(input.outcome.clearsContinuityTags)) tags.delete(tag);
  for (const tag of nonEmptyStrings(input.outcome.emitsContinuityTags)) tags.add(tag);
  return {
    trajectoryClass: input.outcome.trajectoryClass,
    continuityTags: [...tags].sort(),
  };
}

export function compareSandboxTurn(turn: SandboxCompletedTurn): SandboxTurnComparison {
  validateSandboxOutcomeDefinition(turn.outcome);
  const canonical = turn.outcome.canonicalObservations;
  const fieldKeys = Object.keys(canonical);
  let matchingOptions = 0;
  let matchingEvidenceStatuses = 0;

  for (const fieldKey of fieldKeys) {
    const expected = canonical[fieldKey];
    const recorded = turn.specialistObservations[fieldKey];
    const expectedStatus = normalizeStatus(expected.evidenceStatus);
    const recordedStatus = normalizeStatus(recorded?.evidenceStatus);
    const statusMatches = recordedStatus === expectedStatus;

    // When the simulated evidence is explicitly not observed or confounded,
    // the underlying behavior option is unknowable by design. Grade the
    // Specialist on recognizing the evidence-validity boundary, not on a
    // hidden placeholder option stored for wire compatibility.
    const optionMatches =
      expectedStatus === "observed"
        ? recorded?.optionId === expected.optionId
        : statusMatches;

    if (optionMatches) matchingOptions += 1;
    if (statusMatches) matchingEvidenceStatuses += 1;
  }

  const observationExact = matchingOptions === fieldKeys.length;
  const interventionRecordExact =
    turn.recordedInterventionEvent === turn.actualInterventionEvent;
  const prerequisiteSentinelExact =
    (turn.specialistPrerequisiteSentinel || null) ===
    (turn.outcome.canonicalPrerequisiteSentinel || null);
  const inheritedRescueSignalExact =
    (turn.specialistInheritedRescueSignal || null) ===
    (turn.outcome.canonicalInheritedRescueSignal || null);
  const evidenceExact =
    observationExact &&
    matchingEvidenceStatuses === fieldKeys.length &&
    interventionRecordExact &&
    prerequisiteSentinelExact &&
    inheritedRescueSignalExact;

  const event = (
    layer: SandboxCapabilityLayer,
    evidenceClass: ResponseEvidenceClass,
    reason: string,
  ): SandboxCapabilityOccurrence => ({
    layer,
    evidenceClass,
    sequenceNumber: turn.sequenceNumber,
    sessionNumber: turn.sessionNumber,
    phase: turn.phase,
    setId: turn.setId,
    repNumber: turn.repNumber,
    reason,
  });

  const conditionClass: ResponseEvidenceClass =
    turn.conditionConformed === null
      ? "not_observed"
      : turn.conditionConformed
        ? "supported"
        : "breakdown";

  return {
    totalObservations: fieldKeys.length,
    matchingOptions,
    matchingEvidenceStatuses,
    observationExact,
    evidenceExact,
    interventionRecordExact,
    capabilityEvidence: [
      event(
        "condition_integrity",
        conditionClass,
        turn.conditionConformed === null
          ? "The opportunity did not establish whether the prescribed condition was preserved."
          : turn.conditionConformed
            ? "The prescribed condition was preserved."
            : "The prescribed condition was materially changed.",
      ),
      event(
        "observation_integrity",
        observationExact ? "supported" : "breakdown",
        observationExact
          ? "Recorded concrete behaviour matched the simulated student behaviour."
          : "At least one concrete behaviour observation did not match what occurred.",
      ),
      event(
        "evidence_integrity",
        evidenceExact ? "supported" : "breakdown",
        evidenceExact
          ? "Observation status, intervention truth, prerequisite verification, and rescue-signal truth preserved decision eligibility."
          : "The evidence record changed, omitted, or overclaimed decision-relevant truth, including any required prerequisite or rescue evidence.",
      ),
    ],
  };
}

const evidenceRowForTurn = (
  turn: SandboxCompletedTurn,
  source: "canonical" | "specialist",
): Record<string, string> => {
  const schema = getDrillSchemaDefinition("training", turn.phase);
  const set = schema.sets.find((candidate) => candidate.setId === turn.setId);
  if (!set) throw new Error(`Unknown Sandbox Training set ${turn.setId}.`);
  const repIndex = turn.repNumber - 1;
  const row: Record<string, string> = {
    _rep_id: getRepPurposeId(set, repIndex),
    _rep_number: String(turn.repNumber),
    [TRAINING_INTERVENTION_FIELD]:
      source === "canonical" ? turn.actualInterventionEvent : turn.recordedInterventionEvent,
  };

  const observations =
    source === "canonical" ? turn.outcome.canonicalObservations : turn.specialistObservations;

  // Training V4 deliberately varies the observable dimensions by rep.
  // The session evaluator must use the same eligible field set as the live
  // rep form; falling back to the base set field would invent an observation
  // (for example Structured Execution repeatability on opportunity 1).
  for (const field of getFieldDefinitionsForRep(set, repIndex)) {
    const selected = observations[field.fieldKey];
    if (!selected?.optionId) {
      throw new Error(
        `Sandbox ${source} evidence is missing ${turn.setId} rep ${turn.repNumber} ${field.fieldKey}.`,
      );
    }
    const resolved = resolveEvidenceSelection({
      mode: "training",
      phase: turn.phase,
      setId: turn.setId,
      repIndex,
      fieldKey: field.fieldKey,
      optionId: selected.optionId,
      schemaVersion: schema.schemaVersion,
    });
    if (!resolved) {
      throw new Error(
        `Sandbox ${source} evidence selected an invalid option for ${field.fieldKey}.`,
      );
    }
    const rawOption = resolved.field.optionLabels?.[resolved.optionIndex];
    if (!rawOption) throw new Error("Sandbox evidence option has no registered raw label.");

    row[field.fieldKey] = rawOption;
    row[`${field.fieldKey}_option_id`] = selected.optionId;
    row[`${field.fieldKey}_dimension_id`] = resolved.field.dimensionId;
    row[`${field.fieldKey}_level`] = resolved.level;
    if (resolved.evidenceClass) {
      row[`${field.fieldKey}_evidence_class`] = resolved.evidenceClass;
    }
    row[trainingEvidenceStatusKey(field.fieldKey)] = normalizeStatus(selected.evidenceStatus);
  }

  const prerequisite =
    source === "canonical"
      ? turn.outcome.canonicalPrerequisiteSentinel
      : turn.specialistPrerequisiteSentinel;
  if (prerequisite) row[TRAINING_PREREQUISITE_SENTINEL_FIELD] = prerequisite;

  const rescue =
    source === "canonical"
      ? turn.outcome.canonicalInheritedRescueSignal
      : turn.specialistInheritedRescueSignal;
  if (rescue) row[TRAINING_INHERITED_RESCUE_SIGNAL_FIELD] = rescue;

  return row;
};

export function materializeSandboxTrainingEvidence(input: {
  phase: TopicPhase;
  turns: SandboxCompletedTurn[];
  source: "canonical" | "specialist";
}): SubmittedEvidenceSet[] {
  const schema = getDrillSchemaDefinition("training", input.phase);
  const relevant = input.turns.filter((turn) => turn.phase === input.phase);

  return schema.sets.map((set, setIndex) => {
    const observations = set.modelingOnly
      ? []
      : Array.from({ length: set.reps }, (_, repIndex) => {
          const turn = relevant.find(
            (candidate) =>
              candidate.setId === set.setId && candidate.repNumber === repIndex + 1,
          );
          if (!turn) {
            throw new Error(
              `Sandbox session is missing ${set.setId} rep ${repIndex + 1}.`,
            );
          }
          return evidenceRowForTurn(turn, input.source);
        });

    return {
      setName: set.setName,
      setId: set.setId,
      setOrder: setIndex + 1,
      drillSchemaId: schema.schemaId,
      drillSchemaVersion: schema.schemaVersion,
      drillDefinitionHash: schema.definitionHash,
      constraintProfile: { ...set.constraints },
      observations,
    };
  });
}

const routesMatch = (
  a: TrainingEvidenceAuthorityRoute,
  b: TrainingEvidenceAuthorityRoute,
) =>
  a.route === b.route &&
  a.nextPhase === b.nextPhase &&
  a.nextStability === b.nextStability &&
  a.nextCapabilityStability === b.nextCapabilityStability &&
  a.nextProgressionAuthority === b.nextProgressionAuthority &&
  a.targetPhase === b.targetPhase;

export function evaluateSandboxCompletedSession(input: {
  phase: TopicPhase;
  canonicalPreviousStability: TopicStability;
  specialistPreviousStability: TopicStability;
  canonicalPreviousProgressionAuthority?: ProgressionAuthority | null;
  specialistPreviousProgressionAuthority?: ProgressionAuthority | null;
  turns: SandboxCompletedTurn[];
  priorCompletedSessions: number;
  priorTracksDiverged: boolean;
}): SandboxSessionEvaluation {
  const canonicalEvidence = materializeSandboxTrainingEvidence({
    phase: input.phase,
    turns: input.turns,
    source: "canonical",
  });
  const specialistEvidence = materializeSandboxTrainingEvidence({
    phase: input.phase,
    turns: input.turns,
    source: "specialist",
  });

  const canonicalEvaluation = evaluateTrainingEvidence({
    phase: input.phase,
    previousStability: input.canonicalPreviousStability,
    previousProgressionAuthority: input.canonicalPreviousProgressionAuthority,
    sets: canonicalEvidence,
  });
  const specialistEvaluation = evaluateTrainingEvidence({
    phase: input.phase,
    previousStability: input.specialistPreviousStability,
    previousProgressionAuthority: input.specialistPreviousProgressionAuthority,
    sets: specialistEvidence,
  });

  if (canonicalEvaluation.status !== "evaluated") {
    throw new Error(`Canonical Sandbox session evidence is unavailable: ${canonicalEvaluation.reason}`);
  }
  if (specialistEvaluation.status !== "evaluated") {
    throw new Error(`Specialist Sandbox session evidence is unavailable: ${specialistEvaluation.reason}`);
  }

  const canonicalRoute = resolveTrainingEvidenceAuthorityRoute(canonicalEvaluation);
  const specialistRoute = resolveTrainingEvidenceAuthorityRoute(specialistEvaluation);
  const systemOutcomeMatched = routesMatch(canonicalRoute, specialistRoute);

  const finalTurn =
    [...input.turns].sort((a, b) => b.sequenceNumber - a.sequenceNumber)[0];
  if (!finalTurn) throw new Error("Sandbox session contains no completed turns.");

  const occurrence = (
    layer: SandboxCapabilityLayer,
    evidenceClass: ResponseEvidenceClass,
    reason: string,
  ): SandboxCapabilityOccurrence => ({
    layer,
    evidenceClass,
    sequenceNumber: finalTurn.sequenceNumber,
    sessionNumber: finalTurn.sessionNumber,
    phase: input.phase,
    setId: finalTurn.setId,
    repNumber: finalTurn.repNumber,
    reason,
  });

  // Compare independent state fields, not the legacy "High Maintenance" projection.
  // The repeatability checkpoint is a meaningful longitudinal change, but
  // holding that checkpoint in a later session is not a second state change.
  const canonicalPreviousState = normalizeCapabilityProgressionState({
    phase: input.phase,
    stability: input.canonicalPreviousStability,
    progression: input.canonicalPreviousProgressionAuthority,
  });
  const canonicalStateChanged =
    canonicalRoute.nextPhase !== canonicalPreviousState.phase ||
    canonicalRoute.nextCapabilityStability !== canonicalPreviousState.stability ||
    canonicalRoute.nextProgressionAuthority !== canonicalPreviousState.progression;

  // No new longitudinal condition is absence of fresh capability proof, not
  // weaker Specialist performance. Never reset demonstrated recovery on a hold.
  const continuityClass: ResponseEvidenceClass =
    !systemOutcomeMatched
      ? "breakdown"
      : input.priorCompletedSessions < 1 && !input.priorTracksDiverged
        ? "not_observed"
        : canonicalStateChanged || input.priorTracksDiverged
          ? "supported"
          : "not_observed";

  return {
    canonicalRoute,
    specialistRoute,
    systemOutcomeMatched,
    canonicalNext: {
      phase: canonicalRoute.nextPhase,
      stability: canonicalRoute.nextCapabilityStability,
      progressionAuthority: canonicalRoute.nextProgressionAuthority,
    },
    specialistNext: {
      phase: specialistRoute.nextPhase,
      stability: specialistRoute.nextCapabilityStability,
      progressionAuthority: specialistRoute.nextProgressionAuthority,
    },
    capabilityEvidence: [
      occurrence(
        "authority_integrity",
        systemOutcomeMatched ? "supported" : "breakdown",
        systemOutcomeMatched
          ? "The Specialist record preserved the RI authority route and next state."
          : "The Specialist record caused RI authority to diverge from canonical student truth.",
      ),
      occurrence(
        "continuity_integrity",
        continuityClass,
        continuityClass === "supported"
          ? "RI truth remained aligned through a longitudinal state condition."
          : continuityClass === "not_observed"
            ? input.priorCompletedSessions < 1
              ? "A prior session is required before continuity can be established."
              : "RI truth remained aligned without a new longitudinal state condition; holding adds no continuity proof and does not weaken existing evidence."
            : "The Specialist record broke longitudinal alignment with canonical student truth.",
      ),
    ],
    studentStateAuthoritative: false,
    evidenceScope: "sandbox",
  };
}

export function parseSandboxCapabilityReadinessPolicy(
  value: unknown,
): SandboxCapabilityReadinessPolicy {
  const candidate =
    (typeof value === "string" ? JSON.parse(value) : value) as
      | Partial<SandboxCapabilityReadinessPolicy>
      | null;
  if (!candidate || typeof candidate !== "object") {
    throw new Error("Sandbox capability readiness policy must be an object.");
  }
  if (!Number.isInteger(candidate.policyVersion) || Number(candidate.policyVersion) < 1) {
    throw new Error("Sandbox capability readiness policy version must be a positive integer.");
  }
  if (candidate.status !== "candidate" && candidate.status !== "approved") {
    throw new Error("Sandbox capability readiness policy status is invalid.");
  }
  if (candidate.nextStage !== "practicals") {
    throw new Error("Sandbox capability readiness may only open Practicals.");
  }

  const minimums = candidate.minimumValidOpportunitiesByCapability as
    | Partial<Record<SandboxCapabilityLayer, number>>
    | undefined;
  if (!minimums) {
    throw new Error("Sandbox capability opportunity minimums are required.");
  }
  const normalizedMinimums = Object.fromEntries(
    SANDBOX_CAPABILITY_LAYERS.map((layer) => {
      const count = Number(minimums[layer]);
      if (!Number.isInteger(count) || count < 1) {
        throw new Error(`Sandbox capability ${layer} requires a positive evidence minimum.`);
      }
      return [layer, count];
    }),
  ) as Record<SandboxCapabilityLayer, number>;

  const breadth = candidate.breadth;
  if (!breadth) throw new Error("Sandbox breadth policy is required.");
  const integerKeys = [
    "minimumDistinctPhases",
    "minimumDistinctSets",
    "minimumDistinctRepPositions",
    "minimumCompletedSessions",
  ] as const;
  for (const key of integerKeys) {
    const count = Number(breadth[key]);
    if (!Number.isInteger(count) || count < 1) {
      throw new Error(`Sandbox breadth ${key} must be a positive integer.`);
    }
  }
  if (breadth.minimumDistinctPhases > PHASES.length) {
    throw new Error("Sandbox breadth cannot require more RI phases than exist.");
  }

  return {
    policyVersion: Number(candidate.policyVersion),
    status: candidate.status,
    minimumValidOpportunitiesByCapability: normalizedMinimums,
    breadth: {
      minimumDistinctPhases: breadth.minimumDistinctPhases,
      minimumDistinctSets: breadth.minimumDistinctSets,
      minimumDistinctRepPositions: breadth.minimumDistinctRepPositions,
      minimumCompletedSessions: breadth.minimumCompletedSessions,
      requireStateChange: Boolean(breadth.requireStateChange),
      requireBreakdownRecovery: Boolean(breadth.requireBreakdownRecovery),
    },
    nextStage: "practicals",
  };
}

export function evaluateSandboxCapabilityReadiness(input: {
  policy: SandboxCapabilityReadinessPolicy;
  evidence: SandboxCapabilityOccurrence[];
  exposure: SandboxExposureSummary;
}): SandboxCapabilityReadinessEvaluation {
  const policy = parseSandboxCapabilityReadinessPolicy(input.policy);
  let prerequisiteSupported = true;

  const layers: SandboxCapabilityLayerStatus[] = SANDBOX_CAPABILITY_LAYERS.map((layer) => {
    const minimumValidOpportunities = policy.minimumValidOpportunitiesByCapability[layer];
    const resolution = resolveResponseEvidenceDimension({
      evidence: input.evidence.filter((occurrence) => occurrence.layer === layer),
      minimumValidOpportunities,
    });
    const authoritative = prerequisiteSupported;
    const currentPrerequisiteSupported = prerequisiteSupported;
    if (resolution.state !== "SUPPORTED") prerequisiteSupported = false;

    return {
      layer,
      state: resolution.state,
      validOpportunityCount: resolution.validOpportunityCount,
      supportedCount: resolution.supportedCount,
      breakdownCount: resolution.breakdownCount,
      recoveredAfterBreakdown: resolution.recoveredAfterBreakdown,
      minimumValidOpportunities,
      prerequisiteSupported: currentPrerequisiteSupported,
      authoritative,
    };
  });

  const earliestUnsupportedCapability =
    layers.find((layer) => layer.state !== "SUPPORTED")?.layer || null;
  const capabilityEvidenceReady = earliestUnsupportedCapability === null;

  const breadthReady =
    input.exposure.distinctPhases >= policy.breadth.minimumDistinctPhases &&
    input.exposure.distinctSets >= policy.breadth.minimumDistinctSets &&
    input.exposure.distinctRepPositions >= policy.breadth.minimumDistinctRepPositions;

  const longitudinalReady =
    input.exposure.completedSessions >= policy.breadth.minimumCompletedSessions &&
    (!policy.breadth.requireStateChange || input.exposure.stateChangeObserved) &&
    (!policy.breadth.requireBreakdownRecovery || input.exposure.breakdownRecoveryObserved);

  const evidenceReady = capabilityEvidenceReady && breadthReady && longitudinalReady;
  const practicalsReady = evidenceReady && policy.status === "approved";

  return {
    policyStatus: policy.status,
    layers,
    earliestUnsupportedCapability,
    capabilityEvidenceReady,
    breadthReady,
    longitudinalReady,
    evidenceReady,
    practicalsReady,
    automaticTransition: false,
    nextStage: "practicals",
    reason: practicalsReady
      ? "All ordered Sandbox capability layers and longitudinal exposure requirements satisfy the approved readiness policy. Practicals may be opened through explicit stage control."
      : evidenceReady
        ? "Sandbox evidence satisfies the candidate capability standard, but the readiness policy is not approved for stage progression."
        : earliestUnsupportedCapability
          ? `Sandbox must continue at the earliest unsupported Specialist capability: ${earliestUnsupportedCapability}.`
          : "Sandbox capability evidence is supported, but breadth or longitudinal trajectory evidence is still incomplete.",
  };
}
