import { SANDBOX_DEVELOPMENT_PLAN_V1, SANDBOX_RECOVERY_CONTINUATION_V1, SANDBOX_VISIBLE_TRAINING_TIMING_V1, hasSandboxDevelopmentPlan, hasSandboxRecoveryContinuation, advanceSandboxDevelopment, migrateSandboxDevelopmentTags, migrateSandboxRecoveryContinuationTags, shouldMigrateSandboxDevelopmentTags, isSandboxDevelopmentPlanEligible, sandboxPrerequisiteRosterCapacity, sandboxPrerequisiteAllocationPreference, sandboxCompactRosterAllocationPreference, sandboxProfileDifficultyPhase, sandboxDevelopmentLessons, sandboxDevelopmentRecoveryLesson, type SandboxPrerequisiteRosterCapacity } from "@shared/sandboxDevelopmentPlan";
import { isCapabilityProofPreview } from "./proofTrainingBooking";
import { sandboxQualificationEvidenceFingerprint } from "./sandboxQualificationFingerprint";
import { createHash, createHmac } from "crypto";
import { pool } from "./db";
import {
  resolveSandboxRepPrescription,
  sandboxRepConflict,
  sandboxRepFingerprint,
  withSandboxRepTransaction,
  type SandboxRepDb,
} from "./sandboxRepPrescriptions";
import { sandboxPreparationFingerprint } from "./sandboxPreparationFingerprint";
import { activateApprovedSandboxModelTransition } from "./sandboxModelTransition";
import { loadTutorOperationalModeAuthority } from "./tutorOperationalModeAuthority";
import {
  getDrillSchemaDefinition,
  getDrillSchemaDefinitionByVersion,
  getEvidenceSelectionIdentity,
  getFieldDefinitionForRep,
  getFieldDefinitionsForRep,
  getRepPurposeId,
  resolveEvidenceSelection,
  type EvidenceConstraintProfile,
  type EvidenceSetDefinition,
  type SubmittedEvidenceSet,
} from "@shared/responseIntegrityDrillRegistry";
import {
  TRAINING_INHERITED_RESCUE_SIGNAL_OPTIONS,
  TRAINING_INTERVENTION_OPTIONS,
  getTrainingPrerequisiteSentinelDefinition,
  trainingEvidenceStatusKey,
  type TrainingEvidenceStatus,
  type TrainingInheritedRescueSignal,
  type TrainingInterventionEvent,
  type TrainingPrerequisiteSentinelResult,
} from "@shared/trainingEvidenceCapture";
import { evaluateSandboxQualification, SANDBOX_QUALIFICATION_V1, SANDBOX_COVERAGE_TARGET_SESSIONS, SANDBOX_COVERAGE_CONTINUATION_CHECKPOINT_SESSIONS, sandboxTrainingOpportunityKey } from "@shared/sandboxQualificationPolicy";
import { loadSandboxQualificationEvidence } from "./sandboxQualificationEvidence";
import {
  compareSandboxTurn,
  evaluateSandboxCapabilityReadiness,
  evaluateSandboxCompletedSession,
  nextSandboxContinuityState,
  parseSandboxCapabilityReadinessPolicy,
  isAuthoredSandboxOutcomeEligible,
  projectSandboxOutcomeToCurrentTrainingContract,
  SANDBOX_TRAINING_OBSERVATION_PROTOCOL_VERSION,
  selectSandboxOutcome,
  validateSandboxOutcomeDefinition,
  type SandboxCapabilityLayer,
  type SandboxCapabilityOccurrence,
  type SandboxCapabilityReadinessPolicy,
  type SandboxCompletedTurn,
  type SandboxExposureSummary,
  type SandboxOutcomeDefinition,
  type SandboxTrajectoryClass,
} from "@shared/sandboxEnvironment";
import { trainingRawObservationRequiresPrerequisiteSentinel } from "@shared/trainingEvidenceEvaluator";
import { sandboxRequiresPrerequisiteSentinel, renderSandboxPrerequisiteFollowUp } from "@shared/sandboxPrerequisiteProbe";
import type { TopicPhase, TopicStability } from "@shared/topicConditioningEngine";
import { normalizeCapabilityProgressionState, type ProgressionAuthority } from "@shared/capabilityProgressionAuthority";
import { SANDBOX_BEHAVIOR_NARRATIVE_VERSION } from "@shared/sandboxBehaviorNarrativesV2";
import { SANDBOX_BEHAVIOR_PROFILE_IDS_V1, resolveSandboxBehaviorProfile, selectSandboxBehaviorProfileSeed } from "@shared/sandboxBehaviorProfiles";
import {
  sandboxTopicKey,
  deriveSandboxSameTopicSnapshotBefore,
  resolveSandboxTopicSeed,
  persistedTopicLane,
  normalizeSandboxTopicLane,
  normalizeSandboxCanonicalLane,
  type SandboxTopicLane,
  type SandboxCanonicalTopicLane,
} from "@shared/sandboxTopicAuthority";
import { buildResponseSnapshotV1, type ResponseSnapshotV1 } from "@shared/responseSnapshot";
import { loadLatestTpsTimerContract, persistTpsTimerContractDirect } from "./tpsTimingAuthority";
import { sandboxVisibleTrainingBehavior, deriveSandboxVisibleTrainingTimer } from "@shared/sandboxVisibleTrainingTiming";
import { recommendStartingPhaseFromSymptoms } from "@shared/responseSymptomMapping";
import { recommendSandboxNextAction, recommendSandboxGraduationAction, type SandboxNextActionCandidate, type SandboxNextAction } from "@shared/sandboxNextAction";

export const DEFAULT_SANDBOX_ENVIRONMENT_BANK_KEY = "sandbox_stateful_environment";

const SANDBOX_BANK_TRAINING_SCHEMA_VERSION: Record<number, number> = {
  1: 1,
  // Preserve compatibility for trajectories pinned to the existing bank v2.
  2: 1,
  // Diagnosis integrity revision V2 was staged as bank version 4 after
  // discovering versions 2 and 3 already existed in Preview. It retains the
  // approved V1 Training observation contract.
  3: 1,
  4: 1,
};

const trainingSchemaVersionForSandboxBank = (bankVersion: number) => {
  const schemaVersion = SANDBOX_BANK_TRAINING_SCHEMA_VERSION[bankVersion];
  if (!schemaVersion) {
    throw httpError(
      503,
      `Sandbox bank v${bankVersion} has no declared Training observation schema authority.`,
    );
  }
  return schemaVersion;
};


type SandboxEnvironmentBank = {
  bankKey: string;
  bankVersion: number;
  title: string;
  targetOutcomesPerRep: number;
  minimumOutcomesPerRep: number;
  maximumOutcomesPerRep: number;
  capabilityPolicy: SandboxCapabilityReadinessPolicy | null;
};

type SandboxTrajectoryRow = {
  id: string;
  tutor_assignment_id: string;
  tutor_id: string;
  student_id: string;
  bank_key: string;
  bank_version: number;
  specialist_phase: TopicPhase;
  specialist_stability: TopicStability;
  specialist_progression_authority: ProgressionAuthority;
  active_topic_key: string | null;
  specialist_topic_states: Record<string, unknown>;
  specialist_route: "normal_training" | "targeted_rediagnosis";
  specialist_targeted_rediagnosis_phase: TopicPhase | null;
  session_number: number;
  completed_rep_count: number;
  divergence_active: boolean;
  status: string;
};

type SandboxTruthRow = {
  trajectory_id: string;
  canonical_phase: TopicPhase;
  canonical_stability: TopicStability;
  canonical_progression_authority: ProgressionAuthority;
  canonical_topic_states: Record<string, unknown>;
  canonical_route: "normal_training" | "targeted_rediagnosis";
  canonical_targeted_rediagnosis_phase: TopicPhase | null;
  trajectory_seed: string;
  behavior_model_version: 1 | 2;
  previous_trajectory_class: SandboxTrajectoryClass | null;
  continuity_tags: string[];
  recent_outcome_keys: string[];
  prior_tracks_diverged: boolean;
};

type SandboxTrajectoryBundle = {
  revision?: string;
  trajectory: SandboxTrajectoryRow;
  truth: SandboxTruthRow;
};

export type SandboxRepSubmission = {
  interventionEvent: TrainingInterventionEvent;
  observations: Record<string, {
    optionId: string;
    evidenceStatus?: TrainingEvidenceStatus;
  }>;
  prerequisiteSentinel?: TrainingPrerequisiteSentinelResult;
  inheritedRescueSignal?: TrainingInheritedRescueSignal;
};

type PrivateOutcomeRecord = {
  publicRef: string;
  definition: SandboxOutcomeDefinition;
};

function httpError(status: number, message: string) {
  const error = new Error(message) as Error & { status?: number };
  error.status = status;
  return error;
}

function getSandboxEnvironmentSecret() {
  const configured = String(
    process.env.SANDBOX_FORM_SECRET ||
    process.env.CAPABILITY_FORM_SECRET ||
    "",
  ).trim();
  if (configured) return configured;

  if (process.env.VERCEL_ENV === "preview") {
    const previewSessionSecret = String(process.env.SESSION_SECRET || "").trim();
    if (previewSessionSecret) {
      return createHmac("sha256", previewSessionSecret)
        .update("ri-sandbox-environment-secret-v2")
        .digest("hex");
    }
  }

  throw httpError(503, "Sandbox environment secret is not configured.");
}

function digest(value: string) {
  return createHmac("sha256", getSandboxEnvironmentSecret())
    .update(value)
    .digest("hex");
}

async function assertSandboxAccess(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
}) {
  const [result, modeAuthority] = await Promise.all([
    pool.query(
      `SELECT ta.id,
              s.id AS student_id,
              s.name AS student_name,
              s.grade AS student_grade,
              COALESCE(pe.is_sandbox_account, false) AS is_sandbox_account
         FROM tutor_assignments ta
         JOIN students s
           ON s.id = $3
          AND s.tutor_id = ta.tutor_id
         LEFT JOIN parent_enrollments pe
           ON pe.id = s.parent_enrollment_id
        WHERE ta.id = $1
          AND ta.tutor_id = $2
        LIMIT 1`,
      [input.tutorAssignmentId, input.tutorId, input.studentId],
    ),
    loadTutorOperationalModeAuthority({
      tutorAssignmentId: input.tutorAssignmentId,
      tutorId: input.tutorId,
    }),
  ]);
  const row = result.rows[0];
  if (!row || !modeAuthority) {
    throw httpError(403, "Sandbox student is not assigned to this authenticated Specialist.");
  }
  if (modeAuthority.mode !== "sandbox") {
    throw httpError(409, "The stateful Sandbox environment is available only while the Specialist is in Sandbox.");
  }
  if (!row.is_sandbox_account) {
    throw httpError(409, "Stateful Sandbox may only run against synthetic Sandbox student accounts.");
  }
  return {
    id: String(row.student_id),
    name: String(row.student_name || "Sandbox Student"),
    grade: row.student_grade ? String(row.student_grade) : null,
  };
}


type SandboxScheduledTrainingSession = {
  id: string;
  parent_id: string;
  tutor_id: string;
  student_id: string;
  type: string;
  status: string;
};

async function loadSandboxScheduledTrainingSession(input: {
  scheduledSessionId?: string | null;
  tutorId: string;
  studentId: string;
  allowCompleted?: boolean;
}, db?: SandboxRepDb) {
  const scheduledSessionId = String(input.scheduledSessionId || "").trim();
  if (!scheduledSessionId) {
    throw httpError(
      409,
      "Start Sandbox Training from a confirmed weekly lesson so completion can retire the exact session.",
    );
  }

  const result = await (db ?? pool).query(
    `SELECT id, parent_id, tutor_id, student_id, type, status
       FROM public.scheduled_sessions
      WHERE id::text = $1::text
        AND tutor_id::text = $2::text
        AND student_id::text = $3::text
        AND type = 'training'
      LIMIT 1 ${db ? "FOR UPDATE" : ""}`,
    [scheduledSessionId, input.tutorId, input.studentId],
  );
  const session = result.rows[0] as SandboxScheduledTrainingSession | undefined;
  if (!session) {
    throw httpError(404, "The selected Sandbox training lesson could not be found.");
  }
  const allowedStatuses = input.allowCompleted
    ? ["confirmed", "ready", "live", "completed"]
    : ["confirmed", "ready", "live"];
  if (!allowedStatuses.includes(String(session.status || ""))) {
    throw httpError(
      409,
      String(session.status || "") === "completed"
        ? "This Sandbox lesson is already complete. Return to the Pod and start the next confirmed weekly lesson."
        : "The selected Sandbox training lesson must be confirmed before Training can run.",
    );
  }
  return session;
}

async function completeSandboxScheduledTrainingSession(input: {
  scheduledSessionId?: string | null;
  tutorId: string;
  studentId: string;
  trajectoryId: string;
  sandboxSessionNumber: number;
}, db: SandboxRepDb) {
  const scheduledSessionId = String(input.scheduledSessionId || "").trim();
  if (!scheduledSessionId) return null;

  const result = await db.query(
    `SELECT id, parent_id, tutor_id, student_id, type, status
       FROM public.scheduled_sessions
      WHERE id::text = $1::text
        AND tutor_id::text = $2::text
        AND student_id::text = $3::text
        AND type = 'training'
      FOR UPDATE`,
    [scheduledSessionId, input.tutorId, input.studentId],
  );
  const session = result.rows[0] as SandboxScheduledTrainingSession | undefined;
  if (!session) {
    throw httpError(404, "The selected Sandbox training lesson could not be found.");
  }
  if (!["confirmed", "ready", "live", "completed"].includes(String(session.status || ""))) {
    throw httpError(
      409,
      "The selected Sandbox training lesson is no longer available for completion.",
    );
  }

  const completedAt = new Date().toISOString();
  if (String(session.status) !== "completed") {
    await db.query(
      `UPDATE public.scheduled_sessions
          SET status = 'completed',
              attendance_status = 'both_joined',
              recording_status = 'manual_not_tracked',
              transcript_status = 'manual_not_tracked',
              updated_at = $4::timestamptz
        WHERE id::text = $1::text
          AND tutor_id::text = $2::text
          AND student_id::text = $3::text`,
      [scheduledSessionId, input.tutorId, input.studentId, completedAt],
    );
  }

  const enrollmentResult = await db.query(
    `SELECT parent_enrollment_id
       FROM public.students
      WHERE id::text = $1::text
      LIMIT 1`,
    [input.studentId],
  );
  const enrollmentId = String(enrollmentResult.rows[0]?.parent_enrollment_id || "").trim() || null;

  const billingEventInsert = await db.query(
    `INSERT INTO public.session_billing_events (
       session_id, parent_id, student_id, enrollment_id, event_type,
       actor_role, actor_id, billing_impact, credits_delta,
       reason_codes, reason_note, metadata, is_sandbox, effective_at, created_at
     )
     SELECT
       $1::text, $2, $3, $4, 'sandbox_training_completed',
       'tutor', $5, 'consume', 1,
       '["sandbox_training_completed"]'::jsonb,
       'Stateful Sandbox Training session completed',
       jsonb_build_object(
         'evidence_scope', 'sandbox',
         'trajectory_id', $6::text,
         'sandbox_session_number', $7::int
       ),
       true, $8::timestamptz, $8::timestamptz
     WHERE NOT EXISTS (
       SELECT 1
         FROM public.session_billing_events
        WHERE session_id::text = $1::text
          AND event_type = 'sandbox_training_completed'
     )
     RETURNING id`,
    [
      scheduledSessionId,
      String(session.parent_id || ""),
      input.studentId,
      enrollmentId,
      input.tutorId,
      input.trajectoryId,
      input.sandboxSessionNumber,
      completedAt,
    ],
  );

  let programProgress: null | {
    sessionQuota: number;
    sessionsUsed: number;
    sessionsRemaining: number;
  } = null;

  if (billingEventInsert.rowCount && billingEventInsert.rowCount > 0) {
    const progressResult = await db.query(
      `WITH target AS (
         SELECT id
           FROM public.membership_months
          WHERE parent_id::text = $1::text
            AND student_id::text = $2::text
            AND is_sandbox = true
            AND status = 'active'
          ORDER BY month_start DESC, updated_at DESC
          LIMIT 1
       )
       UPDATE public.membership_months membership
          SET sessions_used = LEAST(membership.session_quota, membership.sessions_used + 1),
              sessions_remaining = GREATEST(
                0,
                membership.session_quota - LEAST(membership.session_quota, membership.sessions_used + 1)
              ),
              updated_at = $3::timestamptz
         FROM target
        WHERE membership.id = target.id
        RETURNING membership.session_quota, membership.sessions_used, membership.sessions_remaining`,
      [String(session.parent_id || ""), input.studentId, completedAt],
    );
    const progress = progressResult.rows[0];
    if (progress) {
      programProgress = {
        sessionQuota: Number(progress.session_quota || 0),
        sessionsUsed: Number(progress.sessions_used || 0),
        sessionsRemaining: Number(progress.sessions_remaining || 0),
      };
    }
  }

  return {
    id: scheduledSessionId,
    status: "completed" as const,
    completedAt,
    parentId: String(session.parent_id || ""),
    enrollmentId,
    programProgress,
  };
}

async function persistSandboxStudentTopicState(input: {
  studentId: string;
  topic: string;
  phase: TopicPhase;
  stability: TopicStability;
  progressionAuthority: ProgressionAuthority;
  sessionEvaluationId: string;
  observedAt: string;
  reason: string;
  route: "normal_training" | "targeted_rediagnosis";
  targetedRediagnosisPhase: TopicPhase | null;
}, db: SandboxRepDb) {
  const topic = String(input.topic || "").trim();
  if (!topic) return;
  const separated = normalizeCapabilityProgressionState({phase: input.phase, stability: input.stability, progression: input.progressionAuthority});

  const result = await db.query(
    `SELECT concept_mastery
       FROM public.students
      WHERE id::text = $1::text
      LIMIT 1 FOR UPDATE`,
    [input.studentId],
  );
  const existing =
    result.rows[0]?.concept_mastery && typeof result.rows[0].concept_mastery === "object"
      ? { ...result.rows[0].concept_mastery }
      : {};
  const topicConditioning =
    existing.topicConditioning && typeof existing.topicConditioning === "object"
      ? { ...existing.topicConditioning }
      : {};
  const topics =
    topicConditioning.topics && typeof topicConditioning.topics === "object"
      ? { ...topicConditioning.topics }
      : {};
  const existingKey =
    Object.keys(topics).find((key) => key.trim().toLowerCase() === topic.toLowerCase()) || topic;
  const existingTopic =
    topics[existingKey] && typeof topics[existingKey] === "object"
      ? { ...topics[existingKey] }
      : {};
  const history = Array.isArray(existingTopic.history) ? [...existingTopic.history] : [];

  if (!history.some((entry: any) => String(entry?.drillId || "") === input.sessionEvaluationId)) {
    history.push({
      date: input.observedAt,
      phase: input.phase,
      stability: separated.stability,
      progressionAuthority: separated.progression,
      nextAction: input.reason,
      observationNotes: `Stateful Sandbox Training. ${input.reason}`,
      structuredObservation: {
        drillType: "training",
        evidenceScope: "sandbox",
        studentStateAuthoritative: false,
      },
      drillId: input.sessionEvaluationId,
    });
  }

  topics[existingKey] = {
    ...existingTopic,
    topic,
    phase: input.phase,
    stability: separated.stability,
    progressionAuthority: separated.progression,
    lastUpdated: input.observedAt,
    nextAction: input.reason,
    observationNotes: `Stateful Sandbox Training. ${input.reason}`,
    requiresTargetedRediagnosis: input.route === "targeted_rediagnosis",
    targetedRediagnosisStartPhase: input.targetedRediagnosisPhase,
    history: history.slice(-60),
  };
  topicConditioning.topic = topic;
  topicConditioning.entry_phase = input.phase;
  topicConditioning.stability = separated.stability;
  topicConditioning.progressionAuthority = separated.progression;
  topicConditioning.lastUpdatedAt = input.observedAt;
  topicConditioning.topics = topics;
  existing.topicConditioning = topicConditioning;

  await db.query(
    `UPDATE public.students
        SET concept_mastery = $2::jsonb
      WHERE id::text = $1::text`,
    [input.studentId, JSON.stringify(existing)],
  );
}

function buildSandboxResponseSnapshot(input: {
  sourceDrillId: string;
  topic: string;
  phase: TopicPhase;
  bankVersion: number;
  turns: SandboxCompletedTurn[];
  phaseBefore: TopicPhase | null;
  stabilityBefore: TopicStability | null;
  authority: {
    nextPhase: TopicPhase;
    nextStability: TopicStability;
    reason?: string | null;
    transitionReason?: string | null;
  };
}): ResponseSnapshotV1 {
  // The bank version governs hidden simulated outcomes, not the Specialist-facing
  // observation contract. Sandbox reps are captured through the current live Training
  // schema, so Response Snapshot reconstruction must resolve those same current option IDs.
  const schema = getDrillSchemaDefinition("training", input.phase);
  const turnsBySet = new Map<string, SandboxCompletedTurn[]>();
  input.turns.forEach((turn) => {
    const rows = turnsBySet.get(turn.setId) || [];
    rows.push(turn);
    turnsBySet.set(turn.setId, rows);
  });

  const sets: SubmittedEvidenceSet[] = schema.sets
    .filter((definition) => !definition.modelingOnly && turnsBySet.has(definition.setId))
    .map((definition, schemaSetIndex) => {
      const turns = [...(turnsBySet.get(definition.setId) || [])].sort(
        (left, right) => left.repNumber - right.repNumber,
      );
      return {
        setName: definition.setName,
        setId: definition.setId,
        setOrder: schemaSetIndex + 1,
        drillSchemaId: schema.schemaId,
        drillSchemaVersion: schema.schemaVersion,
        drillDefinitionHash: schema.definitionHash,
        constraintProfile: { ...definition.constraints },
        observations: turns.map((turn) => {
          const repIndex = turn.repNumber - 1;
          const rep: Record<string, string> = {
            _rep_id: getRepPurposeId(definition, repIndex),
            _rep_number: String(turn.repNumber),
          };
          for (const field of getFieldDefinitionsForRep(definition, repIndex)) {
            const selected = turn.specialistObservations[field.fieldKey];
            if (!selected?.optionId) continue;
            const resolved = resolveEvidenceSelection({
              mode: "training",
              phase: input.phase,
              setId: definition.setId,
              repIndex,
              fieldKey: field.fieldKey,
              optionId: selected.optionId,
              schemaVersion: schema.schemaVersion,
            });
            if (!resolved) {
              throw new Error(
                `Sandbox Response Snapshot could not resolve current Training evidence ${definition.setId}.rep_${turn.repNumber}.${field.fieldKey} (${selected.optionId}).`,
              );
            }
            rep[field.fieldKey] = String(
              resolved.field.optionLabels?.[resolved.optionIndex] || "",
            );
            rep[`${field.fieldKey}_level`] = String(resolved.level);
            rep[`${field.fieldKey}_option_id`] = selected.optionId;
            rep[`${field.fieldKey}_dimension_id`] = field.dimensionId;
            rep[trainingEvidenceStatusKey(field.fieldKey)] =
              selected.evidenceStatus || "observed";
          }
          return rep;
        }),
      };
    });

  return buildResponseSnapshotV1({
    sourceDrillId: input.sourceDrillId,
    generatedBy: "deterministic-server",
    topic: input.topic || "Sandbox practice",
    mode: "training",
    phase: input.phase,
    sets,
    engineOutcomeRef: {
      phaseBefore: input.phaseBefore,
      stabilityBefore: input.stabilityBefore,
      phaseAfter: input.authority.nextPhase,
      stabilityAfter: input.authority.nextStability,
      transitionReason:
        input.authority.transitionReason || input.authority.reason || null,
    },
  });
}

async function loadEnvironmentBankVersion(
  bankKey: string,
  bankVersion: number,
): Promise<SandboxEnvironmentBank | null> {
  const result = await pool.query(
    `SELECT bank_key, bank_version, title,
            target_outcomes_per_rep, minimum_outcomes_per_rep, maximum_outcomes_per_rep,
            capability_policy
       FROM private.specialist_sandbox_environment_banks
      WHERE bank_key = $1 AND bank_version = $2
      LIMIT 1`,
    [bankKey, bankVersion],
  );
  const row = result.rows[0];
  if (!row) return null;
  return {
    bankKey: String(row.bank_key),
    bankVersion: Number(row.bank_version),
    title: String(row.title),
    targetOutcomesPerRep: Number(row.target_outcomes_per_rep),
    minimumOutcomesPerRep: Number(row.minimum_outcomes_per_rep),
    maximumOutcomesPerRep: Number(row.maximum_outcomes_per_rep),
    capabilityPolicy: row.capability_policy
      ? parseSandboxCapabilityReadinessPolicy(row.capability_policy)
      : null,
  };
}

async function loadActiveEnvironmentBank(
  bankKey = DEFAULT_SANDBOX_ENVIRONMENT_BANK_KEY,
  db?: SandboxRepDb,
): Promise<SandboxEnvironmentBank | null> {
  const result = await (db ?? pool).query(
    `SELECT bank_key, bank_version, title,
            target_outcomes_per_rep, minimum_outcomes_per_rep, maximum_outcomes_per_rep,
            capability_policy
       FROM private.specialist_sandbox_environment_banks
      WHERE bank_key = $1
        AND active = true
        AND COALESCE((capability_policy->>'runtimeEligible')::boolean, true) = true
      ORDER BY bank_version DESC
      LIMIT 1 ${db ? "FOR SHARE" : ""}`,
    [bankKey],
  );
  const row = result.rows[0];
  if (!row) return null;

  return {
    bankKey: String(row.bank_key),
    bankVersion: Number(row.bank_version),
    title: String(row.title),
    targetOutcomesPerRep: Number(row.target_outcomes_per_rep),
    minimumOutcomesPerRep: Number(row.minimum_outcomes_per_rep),
    maximumOutcomesPerRep: Number(row.maximum_outcomes_per_rep),
    capabilityPolicy: row.capability_policy
      ? parseSandboxCapabilityReadinessPolicy(row.capability_policy)
      : null,
  };
}

const jsonStringArray = (value: unknown) =>
  Array.isArray(value)
    ? value.map((item) => String(item)).filter(Boolean)
    : typeof value === "string"
      ? (() => {
          try {
            const parsed = JSON.parse(value);
            return Array.isArray(parsed) ? parsed.map((item) => String(item)).filter(Boolean) : [];
          } catch {
            return [];
          }
        })()
      : [];

async function ensureTrajectory(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  bank: SandboxEnvironmentBank;
}, lockedDb?: SandboxRepDb): Promise<SandboxTrajectoryBundle> {
  const selectSql = `
    SELECT t.*, truth.updated_at::text AS truth_revision, t.updated_at::text AS trajectory_revision,
           truth.canonical_phase,
           truth.canonical_stability,
           truth.canonical_progression_authority,
           truth.canonical_topic_states,
           truth.canonical_route,
           truth.canonical_targeted_rediagnosis_phase,
           truth.trajectory_seed,
           truth.behavior_model_version,
           truth.previous_trajectory_class,
           truth.continuity_tags,
           truth.recent_outcome_keys,
           truth.prior_tracks_diverged
      FROM specialist_sandbox_trajectories t
      JOIN private.specialist_sandbox_trajectory_truth truth
        ON truth.trajectory_id = t.id
     WHERE t.tutor_assignment_id = $1
       AND t.tutor_id = $2
       AND t.student_id = $3
       AND t.bank_key = $4
       AND t.bank_version = $5
       AND t.status = 'active'
     ORDER BY t.created_at DESC
     LIMIT 1
     ${lockedDb ? "FOR UPDATE OF t, truth" : ""}
  `;
  const selectParams = [
    input.tutorAssignmentId,
    input.tutorId,
    input.studentId,
    input.bank.bankKey,
    input.bank.bankVersion,
  ];

  const bundleFromRow = (row: any): SandboxTrajectoryBundle => ({
    trajectory: row as SandboxTrajectoryRow,
    revision: String(row.trajectory_revision) + ":" + String(row.truth_revision),
    truth: {
      trajectory_id: String(row.id),
      canonical_phase: String(row.canonical_phase) as TopicPhase,
      canonical_stability: String(row.canonical_stability) as TopicStability,
      canonical_progression_authority: String(row.canonical_progression_authority) as ProgressionAuthority,
      canonical_topic_states: row.canonical_topic_states && typeof row.canonical_topic_states === "object"
        ? row.canonical_topic_states : {},
      canonical_route: String(row.canonical_route) as SandboxTruthRow["canonical_route"],
      canonical_targeted_rediagnosis_phase:
        row.canonical_targeted_rediagnosis_phase
          ? String(row.canonical_targeted_rediagnosis_phase) as TopicPhase
          : null,
      trajectory_seed: String(row.trajectory_seed),
      behavior_model_version: Number(row.behavior_model_version) as 1 | 2,
      previous_trajectory_class: row.previous_trajectory_class
        ? String(row.previous_trajectory_class) as SandboxTrajectoryClass
        : null,
      continuity_tags: jsonStringArray(row.continuity_tags),
      recent_outcome_keys: jsonStringArray(row.recent_outcome_keys),
      prior_tracks_diverged: Boolean(row.prior_tracks_diverged),
    },
  });

  if (lockedDb) {
    const locked = await lockedDb.query(selectSql, selectParams);
    if (!locked.rows[0]) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox trajectory changed. Reload the current rep.");
    }
    return bundleFromRow(locked.rows[0]);
  }

  const existing = await pool.query(selectSql, selectParams);
  if (existing.rows[0]) {
    let bundle = bundleFromRow(existing.rows[0]);
    // V4 production trajectories created before the development curriculum
    // remain on the legacy random stream unless they are migrated here. Attach
    // the curriculum at their existing lesson count without rewriting state,
    // outcomes, or evidence. Earlier banks and model versions stay pinned.
    const developmentPlanEligible = isSandboxDevelopmentPlanEligible({
      bankKey: bundle.trajectory.bank_key,
      bankVersion: Number(bundle.trajectory.bank_version),
      behaviorModelVersion: bundle.truth.behavior_model_version,
    });
    if (developmentPlanEligible && shouldMigrateSandboxDevelopmentTags(
      bundle.truth.continuity_tags,
    )) {
      // Use the same trajectory/truth lock as rep issuance and submission.
      // Do not migrate halfway through a prescribed lesson.
      bundle = await withSandboxRepTransaction(pool, async (db) => {
        const locked = await db.query(selectSql + " FOR UPDATE OF t, truth", selectParams);
        if (!locked.rows[0]) throw httpError(409, "Sandbox curriculum migration could not reload the trajectory.");
        const current = bundleFromRow(locked.rows[0]);
        if (!shouldMigrateSandboxDevelopmentTags(
              current.truth.continuity_tags,
            ) ||
            !isSandboxDevelopmentPlanEligible({
              bankKey: current.trajectory.bank_key,
              bankVersion: Number(current.trajectory.bank_version),
              behaviorModelVersion: current.truth.behavior_model_version,
            })) return current;
        const issued = await db.query(
          `SELECT 1 FROM private.specialist_sandbox_rep_prescriptions
            WHERE trajectory_id = $1 AND session_number = $2
            UNION ALL
            SELECT 1 FROM public.specialist_sandbox_rep_events
            WHERE trajectory_id = $1 AND session_number = $2
            UNION ALL
            SELECT 1 FROM public.specialist_sandbox_preparation_events
            WHERE trajectory_id = $1 AND session_number = $2 LIMIT 1`,
          [current.trajectory.id, current.trajectory.session_number],
        );
        if (issued.rows.length) return current;
        const alreadyOnDevelopmentPlan = hasSandboxDevelopmentPlan(current.truth.continuity_tags);
        let tags: string[];
        if (alreadyOnDevelopmentPlan) {
          // Existing V2 plans need the additive schedule version too. Do not
          // reseed lesson history or rewrite any evidence during this upgrade.
          tags = migrateSandboxRecoveryContinuationTags(current.truth.continuity_tags);
        } else {
          const topicKey = sandboxTopicKey(current.trajectory.active_topic_key);
          // Pass the ORIGINAL tags: pre-inserting the marker skips the
          // historical lesson-count branch. Condition-preserved lessons
          // contribute experience independently of Specialist scoring accuracy.
          tags = [...current.truth.continuity_tags, SANDBOX_DEVELOPMENT_PLAN_V1];
          if (topicKey) {
            const completed = await db.query(
              `SELECT COUNT(*)::int AS count
                 FROM public.specialist_sandbox_session_evaluations s
                WHERE s.trajectory_id = $1 AND s.topic_key = $2 AND s.phase = $3
                  AND EXISTS (
                    SELECT 1 FROM public.specialist_sandbox_rep_events r
                     WHERE r.trajectory_id = s.trajectory_id AND r.session_number = s.session_number
                       AND r.topic_key = s.topic_key AND r.phase = s.phase
                  )
                  AND NOT EXISTS (
                    SELECT 1 FROM public.specialist_sandbox_rep_events r
                     WHERE r.trajectory_id = s.trajectory_id AND r.session_number = s.session_number
                       AND r.topic_key = s.topic_key AND r.phase = s.phase
                       AND r.condition_kept IS DISTINCT FROM true
                  )`,
              [current.trajectory.id, topicKey, current.truth.canonical_phase],
            );
            tags = migrateSandboxDevelopmentTags({
              tags: current.truth.continuity_tags,
              topic: topicKey,
              phase: current.truth.canonical_phase,
              completedLessons: Number(completed.rows[0]?.count || 0),
            });
          }
        }
        tags=[...new Set([...tags,SANDBOX_VISIBLE_TRAINING_TIMING_V1])].sort();
        await db.query(
          `UPDATE private.specialist_sandbox_trajectory_truth
              SET continuity_tags = $2::jsonb, updated_at = now()
            WHERE trajectory_id = $1`,
          [current.trajectory.id, JSON.stringify(tags)],
        );
        const refreshed = await db.query(selectSql, selectParams);
        if (!refreshed.rows[0]) throw httpError(409, "Sandbox curriculum migration could not reload the trajectory.");
        return bundleFromRow(refreshed.rows[0]);
      });
    }
    const activated = await activateApprovedSandboxModelTransition({
      id: bundle.trajectory.id,
      tutor_assignment_id: bundle.trajectory.tutor_assignment_id,
      tutor_id: bundle.trajectory.tutor_id,
      student_id: bundle.trajectory.student_id,
      session_number: bundle.trajectory.session_number,
      behavior_model_version: bundle.truth.behavior_model_version,
    });
    if (activated) {
      const refreshed = await pool.query(selectSql, selectParams);
      if (!refreshed.rows[0]) {
        throw httpError(409, "Sandbox upgraded but the authoritative trajectory was not available.");
      }
      return bundleFromRow(refreshed.rows[0]);
    }
    return bundle;
  }

  const client = await pool.connect();
  try {
    await client.query("BEGIN");

    // Profile breadth is an account-level qualification contract. Serialize
    // first-time trajectory allocation so concurrent students cannot both
    // claim the same still-missing behavior profile.
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [["sandbox-profile-allocation", input.tutorAssignmentId, input.tutorId,
        input.bank.bankKey, input.bank.bankVersion].join(":")],
    );

    const lockIdentity = [
      input.tutorAssignmentId,
      input.tutorId,
      input.studentId,
      input.bank.bankKey,
      input.bank.bankVersion,
    ].join(":");
    await client.query(
      "SELECT pg_advisory_xact_lock(hashtextextended($1, 0))",
      [lockIdentity],
    );

    // Both the environment form and history can initialize at the same time.
    // Re-check after taking the transaction lock so only one request creates
    // the trajectory/truth pair.
    const lockedExisting = await client.query(selectSql, selectParams);
    if (lockedExisting.rows[0]) {
      await client.query("COMMIT");
      return bundleFromRow(lockedExisting.rows[0]);
    }

    const created = await client.query(
      `INSERT INTO specialist_sandbox_trajectories (
         tutor_assignment_id,
         tutor_id,
         student_id,
         bank_key,
         bank_version,
         specialist_phase,
         specialist_stability,
         specialist_progression_authority,
         specialist_route,
         session_number,
         completed_rep_count,
         divergence_active,
         status,
         student_state_authoritative,
         evidence_scope
       ) VALUES ($1,$2,$3,$4,$5,'Clarity','Low','building','normal_training',1,0,false,'active',false,'sandbox')
       RETURNING *`,
      selectParams,
    );
    const trajectory = created.rows[0] as SandboxTrajectoryRow;
    const baseTrajectorySeed = digest(
      [
        "sandbox-trajectory-v3",
        trajectory.id,
        input.studentId,
        input.bank.bankKey,
        input.bank.bankVersion,
      ].join(":"),
    );
    const existingProfileSeeds = await client.query(
      `SELECT truth.trajectory_seed, truth.continuity_tags,
              truth.behavior_model_version, existing.specialist_phase,
              existing.active_topic_key,
              EXISTS (
                SELECT 1 FROM public.scheduled_sessions booked
                 WHERE booked.student_id = existing.student_id
                   AND booked.tutor_id = existing.tutor_id
                   AND booked.type = 'training'
                   AND booked.status IN ('confirmed', 'ready', 'live')
              ) AS has_confirmed_training_booking
         FROM public.specialist_sandbox_trajectories existing
         JOIN private.specialist_sandbox_trajectory_truth truth
           ON truth.trajectory_id = existing.id
        WHERE existing.tutor_assignment_id = $1
          AND existing.tutor_id = $2
          AND existing.bank_key = $3
          AND existing.bank_version = $4
          AND existing.id <> $5
          AND (existing.bank_version <> 4 OR (existing.status = 'active' AND truth.behavior_model_version = 2
            AND EXISTS (SELECT 1 FROM public.students s JOIN public.parent_enrollments pe ON pe.id = s.parent_enrollment_id
              WHERE s.id = existing.student_id AND s.tutor_id = existing.tutor_id AND pe.is_sandbox_account = true
                AND pe.assigned_tutor_id::text = existing.tutor_id::text
                AND pe.status::text IN ('awaiting_tutor_acceptance','assigned','proposal_sent','session_booked','report_received','confirmed'))))`,
      [input.tutorAssignmentId, input.tutorId, input.bank.bankKey,
       input.bank.bankVersion, trajectory.id],
    );
    // V4 uses deterministic, phase-aware synthetic conduct in every environment.
    // Coverage targeting uses only this Specialist assignment's persisted ledger
    // and trajectory seeds, so each account routes toward its own unmet slots.
    const developmentPlan = isSandboxDevelopmentPlanEligible({
      bankKey: input.bank.bankKey,
      bankVersion: input.bank.bankVersion,
      behaviorModelVersion: 2,
    });
    const profileCoverageDevelopment = developmentPlan;
    const developmentTags = developmentPlan
      ? [SANDBOX_DEVELOPMENT_PLAN_V1, SANDBOX_RECOVERY_CONTINUATION_V1, SANDBOX_VISIBLE_TRAINING_TIMING_V1]
      : [];
    let preferredProfiles: typeof SANDBOX_BEHAVIOR_PROFILE_IDS_V1[number][] | undefined;
    if (profileCoverageDevelopment) {
      const timeline = await loadSandboxQualificationEvidence(input, client);
      if (timeline.sourceGaps.length) throw new Error("Cannot target development coverage from incomplete source evidence.");
      const ledger = evaluateSandboxQualification(timeline.events);
      const missing = ledger.requirements.filter(item => item.key.startsWith("profile:") && !item.met);
      // Balance newly issued plans within the unmet set before repeating one.
      const counts = new Map(SANDBOX_BEHAVIOR_PROFILE_IDS_V1.map(id => [id, 0]));
      for (const row of existingProfileSeeds.rows) {
        if (!hasSandboxDevelopmentPlan(jsonStringArray(row.continuity_tags))) continue;
        const id = resolveSandboxBehaviorProfile(String(row.trajectory_seed));
        counts.set(id, counts.get(id)! + 1);
      }
      const eligible = SANDBOX_BEHAVIOR_PROFILE_IDS_V1.filter(id => missing.some(item => item.key === "profile:" + id));
      const least = Math.min(...eligible.map(id => counts.get(id)!));
      preferredProfiles = eligible.filter(id => counts.get(id) === least);
    }
    const activeSeeds = existingProfileSeeds.rows.map(row => String(row.trajectory_seed));
    // Recovery availability requires an authored challenge on a currently
    // booked, active-topic trajectory. A historical profile or an unstarted
    // booking is not usable capacity. Keep every seed for uniqueness and
    // profile balancing, but reserve Recovery only against an eligible lesson.
    const eligibleRecoverySeeds = existingProfileSeeds.rows.flatMap(row => {
      const tags = jsonStringArray(row.continuity_tags);
      const activeTopicKey = sandboxTopicKey(String(row.active_topic_key || ""));
      if (!row.has_confirmed_training_booking || Number(row.behavior_model_version) !== 2 ||
          !activeTopicKey || !hasSandboxDevelopmentPlan(tags) ||
          !hasSandboxRecoveryContinuation(tags)) return [];
      const phase = String(row.specialist_phase) as TopicPhase;
      const completedLessons = sandboxDevelopmentLessons(tags, activeTopicKey, phase);
      return sandboxDevelopmentRecoveryLesson({
        seed: String(row.trajectory_seed), completedLessons, recoveryCoverageUnmet: true,
      }) ? [String(row.trajectory_seed)] : [];
    });
    // An owned, already-authored plan reserves roster breadth even before its
    // first training booking. Availability still requires a confirmed lesson.
    // Otherwise sequential intro diagnosis before any training booking would
    // allocate every learner the same fast-recovery profile.
    const reservedRecoverySeeds = existingProfileSeeds.rows.flatMap(row =>
      isSandboxDevelopmentPlanEligible({bankKey:input.bank.bankKey,bankVersion:input.bank.bankVersion,behaviorModelVersion:Number(row.behavior_model_version)})
        ? [String(row.trajectory_seed)] : []
    );
    const trajectorySeed = selectSandboxBehaviorProfileSeed({
      baseSeed: baseTrajectorySeed,
      preferredProfiles: developmentPlan
        ? sandboxCompactRosterAllocationPreference({ existingSeeds: reservedRecoverySeeds, otherwisePreferred: sandboxPrerequisiteAllocationPreference({ activeSeeds: eligibleRecoverySeeds, reservedSeeds: reservedRecoverySeeds, otherwisePreferred: preferredProfiles }) })
        : preferredProfiles,
      existingSeeds: activeSeeds,
    });
    await client.query(
      `INSERT INTO private.specialist_sandbox_trajectory_truth (
         trajectory_id,
         canonical_phase,
         canonical_stability,
         canonical_progression_authority,
         canonical_route,
         trajectory_seed,
         behavior_model_version,
         continuity_tags,
         recent_outcome_keys,
         prior_tracks_diverged
       ) VALUES ($1,'Clarity','Low','building','normal_training',$2,2,$3::jsonb,'[]'::jsonb,false)`,
      [trajectory.id, trajectorySeed, JSON.stringify(developmentTags)],
    );
    await client.query("COMMIT");
    return {
      trajectory,
      truth: {
        trajectory_id: trajectory.id,
        canonical_phase: "Clarity",
        canonical_stability: "Low",
        canonical_progression_authority: "building",
        canonical_topic_states: {},
        canonical_route: "normal_training",
        canonical_targeted_rediagnosis_phase: null,
        trajectory_seed: trajectorySeed,
        behavior_model_version: 2,
        previous_trajectory_class: null,
        continuity_tags: developmentTags,
        recent_outcome_keys: [],
        prior_tracks_diverged: false,
      },
    };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

function scoredTrainingSets(phase: TopicPhase) {
  return getDrillSchemaDefinition("training", phase).sets.filter((set) => !set.modelingOnly);
}

function flattenedRepPlan(phase: TopicPhase) {
  return scoredTrainingSets(phase).flatMap((set) =>
    Array.from({ length: set.reps }, (_, repIndex) => ({
      set,
      repNumber: repIndex + 1,
    })),
  );
}

/**
 * Topic-specific simulated student truth inside ONE persistent Sandbox student
 * trajectory. We never substitute the phase from the launch URL or share a
 * prior topic's canonical state. Phase comes from previously observed topic
 * evidence (first visit), then from the independent saved topic lane.
 *
 * Changing topic is forbidden after the first rep of the current session.
 * The Specialist lane is public-but-server-owned; hidden canonical lanes stay
 * in the private schema. Both tracks switch atomically under row locks.
 */
async function selectSandboxTopicTrajectory(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  bank: SandboxEnvironmentBank;
  bundle: SandboxTrajectoryBundle;
  topic?: string | null;
}): Promise<SandboxTrajectoryBundle> {
  const topicKey = sandboxTopicKey(input.topic);
  if (!topicKey) {
    throw httpError(409, "Select an observed topic before starting Sandbox Training.");
  }
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const locked = await client.query(
      `SELECT t.*, truth.canonical_phase, truth.canonical_stability,
              truth.canonical_progression_authority, truth.canonical_route,
              truth.canonical_targeted_rediagnosis_phase,
              truth.canonical_topic_states,
              truth.previous_trajectory_class, truth.continuity_tags,
              truth.recent_outcome_keys, truth.prior_tracks_diverged
         FROM public.specialist_sandbox_trajectories t
         JOIN private.specialist_sandbox_trajectory_truth truth
           ON truth.trajectory_id = t.id
        WHERE t.id = $1 AND t.tutor_assignment_id = $2
          AND t.tutor_id = $3 AND t.student_id = $4
          AND t.status = 'active'
        FOR UPDATE OF t, truth`,
      [input.bundle.trajectory.id, input.tutorAssignmentId, input.tutorId, input.studentId],
    );
    const row = locked.rows[0];
    if (!row) throw httpError(409, "Sandbox student trajectory changed. Reload the session.");
    const activeKey = sandboxTopicKey(row.active_topic_key);
    if (activeKey === topicKey) {
      await client.query("COMMIT");
      return ensureTrajectory(input);
    }
    const progress = await client.query(
      `SELECT COUNT(*)::int AS count
         FROM public.specialist_sandbox_rep_events
        WHERE trajectory_id = $1 AND session_number = $2`,
      [row.id, row.session_number],
    );
    if (Number(progress.rows[0]?.count || 0) > 0) {
      throw httpError(
        409,
        "This Sandbox session has already started on another topic. Complete it before switching topics.",
      );
    }
    if (!activeKey && Number(row.session_number) > 1) {
      // Older Preview trajectories may contain completed, pre-topic sessions.
      // Those rows must remain untouched, but they must not dead-end every
      // future lesson. Only block when the preserved history contains a
      // conflicting explicit topic; otherwise the selected topic becomes the
      // lane for this new session without retroactively attributing anything.
      const priorTopics = await client.query(
        `SELECT DISTINCT lower(trim(topic_key)) AS topic_key
           FROM public.specialist_sandbox_rep_events
          WHERE trajectory_id = $1
            AND topic_key IS NOT NULL
            AND trim(topic_key) <> ''`,
        [row.id],
      );
      const explicitPriorTopics = priorTopics.rows
        .map((entry) => sandboxTopicKey(entry.topic_key))
        .filter((entry): entry is string => Boolean(entry));
      const hasConflictingTopic = explicitPriorTopics.some((entry) => entry !== topicKey);
      if (hasConflictingTopic) {
        throw httpError(
          409,
          "The earlier Sandbox sessions contain a different topic. Preserve that history and finish its topic lane before selecting another topic.",
        );
      }
    }
    const specialistStates: Record<string, unknown> =
      row.specialist_topic_states && typeof row.specialist_topic_states === "object" &&
      !Array.isArray(row.specialist_topic_states) ? { ...row.specialist_topic_states } : {};
    const canonicalStates: Record<string, unknown> =
      row.canonical_topic_states && typeof row.canonical_topic_states === "object" &&
      !Array.isArray(row.canonical_topic_states) ? { ...row.canonical_topic_states } : {};

    if (activeKey) {
      const outgoingSpecialist = normalizeSandboxTopicLane({
        phase: row.specialist_phase,
        stability: row.specialist_stability,
        progressionAuthority: row.specialist_progression_authority,
        route: row.specialist_route,
        targetedRediagnosisPhase: row.specialist_targeted_rediagnosis_phase,
      });
      const outgoingCanonical = normalizeSandboxCanonicalLane({
        phase: row.canonical_phase,
        stability: row.canonical_stability,
        progressionAuthority: row.canonical_progression_authority,
        route: row.canonical_route,
        targetedRediagnosisPhase: row.canonical_targeted_rediagnosis_phase,
        previousTrajectoryClass: row.previous_trajectory_class,
        continuityTags: jsonStringArray(row.continuity_tags),
        recentOutcomeKeys: jsonStringArray(row.recent_outcome_keys),
        priorTracksDiverged: row.prior_tracks_diverged === true,
      });
      if (!outgoingSpecialist || !outgoingCanonical) {
        throw httpError(409, "Stored Sandbox state is inconsistent; topic switching is blocked.");
      }
      specialistStates[activeKey] = {
        ...outgoingSpecialist,
        progressionAuthority: outgoingSpecialist.progression,
        divergenceActive: row.divergence_active === true,
      };
      canonicalStates[activeKey] = {
        ...outgoingCanonical,
        progressionAuthority: outgoingCanonical.progression,
      };
    }

    const specialistExists = Object.prototype.hasOwnProperty.call(specialistStates, topicKey);
    const canonicalExists = Object.prototype.hasOwnProperty.call(canonicalStates, topicKey);
    if (specialistExists !== canonicalExists) {
      throw httpError(409, "One Sandbox topic evidence track is missing. Do not reset its hidden state.");
    }
    let specialist: SandboxTopicLane;
    let canonical: SandboxCanonicalTopicLane;
    let divergenceActive = false;

    if (specialistExists) {
      const s = persistedTopicLane(specialistStates, topicKey, false);
      const t = persistedTopicLane(canonicalStates, topicKey, true);
      if (!s || !t) throw httpError(409, "Stored Sandbox topic state is invalid; no reset was made.");
      specialist = s;
      canonical = t;
      divergenceActive = (specialistStates[topicKey] as Record<string, unknown>).divergenceActive === true;
    } else {
      const student = await client.query(
        `SELECT concept_mastery FROM public.students WHERE id::text = $1::text LIMIT 1`,
        [input.studentId],
      );
      const seed = resolveSandboxTopicSeed(student.rows[0]?.concept_mastery, input.topic);
      if (!seed) {
        throw httpError(
          409,
          "The selected topic has no trustworthy observed Training state or needs re-diagnosis. Return to its topic map before starting Sandbox Training.",
        );
      }
      specialist = seed.state;
      // Sandbox students are synthetic. Initial hidden truth follows the
      // previously observed training placement; subsequent hidden and
      // Specialist states may diverge through independent rep evidence.
      canonical = {
        ...seed.state,
        previousTrajectoryClass: null,
        continuityTags: hasSandboxDevelopmentPlan(jsonStringArray(row.continuity_tags))
          ? [
              SANDBOX_DEVELOPMENT_PLAN_V1,
              ...(hasSandboxRecoveryContinuation(jsonStringArray(row.continuity_tags))
                ? [SANDBOX_RECOVERY_CONTINUATION_V1]
                : []),
              ...(jsonStringArray(row.continuity_tags).includes(SANDBOX_VISIBLE_TRAINING_TIMING_V1)?[SANDBOX_VISIBLE_TRAINING_TIMING_V1]:[]),
            ]
          : [],
        recentOutcomeKeys: [],
        priorTracksDiverged: false,
      };
    }

    await client.query(
      `UPDATE public.specialist_sandbox_trajectories
          SET active_topic_key = $2,
              specialist_topic_states = $3::jsonb,
              specialist_phase = $4,
              specialist_stability = $5,
              specialist_progression_authority = $6,
              specialist_route = $7,
              specialist_targeted_rediagnosis_phase = $8,
              divergence_active = $9,
              updated_at = now()
        WHERE id = $1`,
      [
        row.id, topicKey, JSON.stringify(specialistStates),
        specialist.phase, specialist.stability, specialist.progression,
        specialist.route, specialist.targetedRediagnosisPhase, divergenceActive,
      ],
    );
    await client.query(
      `UPDATE private.specialist_sandbox_trajectory_truth
          SET canonical_topic_states = $2::jsonb,
              canonical_phase = $3,
              canonical_stability = $4,
              canonical_progression_authority = $5,
              canonical_route = $6,
              canonical_targeted_rediagnosis_phase = $7,
              previous_trajectory_class = $8,
              continuity_tags = $9::jsonb,
              recent_outcome_keys = $10::jsonb,
              prior_tracks_diverged = $11,
              updated_at = now()
        WHERE trajectory_id = $1`,
      [
        row.id, JSON.stringify(canonicalStates),
        canonical.phase, canonical.stability, canonical.progression,
        canonical.route, canonical.targetedRediagnosisPhase,
        canonical.previousTrajectoryClass, JSON.stringify(canonical.continuityTags),
        JSON.stringify(canonical.recentOutcomeKeys), canonical.priorTracksDiverged,
      ],
    );
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
  return ensureTrajectory(input);
}

async function currentSessionEventCount(bundle: SandboxTrajectoryBundle, db: SandboxRepDb = pool) {
  const result = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM specialist_sandbox_rep_events
      WHERE trajectory_id = $1
        AND session_number = $2`,
    [bundle.trajectory.id, bundle.trajectory.session_number],
  );
  return Number(result.rows[0]?.count || 0);
}

async function previousCompletedSessionBoundary(
  bundle: SandboxTrajectoryBundle,
  bank: SandboxEnvironmentBank,
  topic: string,
  db: SandboxRepDb,
) {
  if (bundle.trajectory.session_number <= 1) return null;
  const currentCount = await currentSessionEventCount(bundle, db);
  if (currentCount > 0) return null;

  const result = await db.query(
    `SELECT current.id, current.session_number, current.phase, current.topic_key, current.specialist_authority,
            current.authority_aligned, current.state_track_aligned, current.completed_at,
            previous.topic_key AS previous_topic_key,
            previous.specialist_authority AS previous_specialist_authority
       FROM specialist_sandbox_session_evaluations current
       LEFT JOIN LATERAL (
         SELECT candidate.topic_key, candidate.specialist_authority
         FROM (
         SELECT prior.topic_key, prior.specialist_authority, prior.completed_at
           FROM specialist_sandbox_session_evaluations prior
          WHERE prior.trajectory_id = current.trajectory_id
            AND prior.topic_key = current.topic_key
            AND prior.session_number < current.session_number
         UNION ALL
         SELECT current.topic_key, jsonb_build_object(
                  'nextPhase', diagnosis.decision->>'placementPhase',
                  'nextStability', diagnosis.decision->>'stability'), diagnosis.completed_at
           FROM public.response_integrity_diagnosis_runs diagnosis
          WHERE diagnosis.student_id = current.student_id
            AND diagnosis.tutor_id = current.tutor_id
            AND lower(regexp_replace(trim(diagnosis.topic), '\\s+', ' ', 'g')) = current.topic_key
            AND diagnosis.status = 'completed' AND diagnosis.decision->>'complete' = 'true'
         UNION ALL
         SELECT current.topic_key, jsonb_build_object(
                  'nextPhase', diagnosis.specialist_decision->>'placementPhase',
                  'nextStability', diagnosis.specialist_decision->>'stability'), diagnosis.completed_at
           FROM public.specialist_sandbox_rediagnosis_runs diagnosis
          WHERE diagnosis.trajectory_id = current.trajectory_id
            AND diagnosis.tutor_assignment_id = current.tutor_assignment_id
            AND diagnosis.tutor_id = current.tutor_id AND diagnosis.student_id = current.student_id
            AND diagnosis.started_session_number = current.session_number
            AND diagnosis.status = 'completed' AND diagnosis.specialist_decision->>'complete' = 'true'
            -- Legacy re-diagnosis has no topic column. Require its preceding
            -- Training boundary to prove the same topic; never infer from today's map.
            AND current.topic_key = (SELECT prior.topic_key
              FROM specialist_sandbox_session_evaluations prior
              WHERE prior.trajectory_id = current.trajectory_id
                AND prior.session_number < current.session_number
              ORDER BY prior.session_number DESC LIMIT 1)
         ) candidate
         WHERE candidate.completed_at < (SELECT min(rep.created_at)
           FROM specialist_sandbox_rep_events rep
           WHERE rep.trajectory_id = current.trajectory_id AND rep.session_number = current.session_number)
          ORDER BY candidate.completed_at DESC
          LIMIT 1
       ) previous ON true
      WHERE current.trajectory_id = $1
        AND current.session_number = $2
      LIMIT 1`,
    [bundle.trajectory.id, bundle.trajectory.session_number - 1],
  );
  const row = result.rows[0];
  if (!row) return null;
  // Never render the completed session of another topic as the selected one.
  if (row.topic_key && row.topic_key !== sandboxTopicKey(topic)) return null;

  const specialistAuthority =
    typeof row.specialist_authority === "string"
      ? JSON.parse(row.specialist_authority)
      : row.specialist_authority;
  const completedPhase = String(row.phase) as TopicPhase;
  const previousAuthority =
    typeof row.previous_specialist_authority === "string"
      ? JSON.parse(row.previous_specialist_authority)
      : row.previous_specialist_authority;
  // Recorded start state wins. Legacy reconstruction includes intervening
  // completed Diagnosis, but only before delivery and with proven topic ownership.
  const { phaseBefore, stabilityBefore } = deriveSandboxSameTopicSnapshotBefore({
    completedTopicKey: row.topic_key,
    recordedBefore: specialistAuthority?.snapshotBefore,
    previousTopicKey: row.previous_topic_key,
    previousSpecialistAuthority: previousAuthority,
  });
  const turns = await loadSessionTurns(bundle, Number(row.session_number), db);
  const responseSnapshot = buildSandboxResponseSnapshot({
    sourceDrillId: String(row.id),
    topic,
    phase: completedPhase,
    bankVersion: bank.bankVersion,
    turns,
    phaseBefore,
    stabilityBefore,
    authority: specialistAuthority,
  });

  return {
    completedSessionNumber: Number(row.session_number),
    nextSessionNumber: bundle.trajectory.session_number,
    completedPhase,
    completedAt: row.completed_at,
    specialistAuthority,
    authorityAligned: Boolean(row.authority_aligned),
    stateTrackAligned: Boolean(row.state_track_aligned),
    responseSnapshot,
  };
}

async function loadCapabilityOccurrences(input: {
  tutorAssignmentId: string;
  tutorId: string;
}) {
  const result = await pool.query(
    `SELECT capability_id, evidence_class, phase, set_id, rep_number,
            trajectory_id, session_number, sequence_number, reason
       FROM specialist_sandbox_capability_evidence
      WHERE tutor_assignment_id = $1
        AND tutor_id = $2
      ORDER BY created_at ASC, id ASC`,
    [input.tutorAssignmentId, input.tutorId],
  );

  return result.rows.map((row) => ({
    layer: String(row.capability_id) as SandboxCapabilityLayer,
    evidenceClass: String(row.evidence_class) as SandboxCapabilityOccurrence["evidenceClass"],
    sequenceNumber: Number(row.sequence_number || 0),
    sessionNumber: Number(row.session_number),
    phase: String(row.phase) as TopicPhase,
    setId: String(row.set_id),
    repNumber: Number(row.rep_number),
    reason: String(row.reason),
  })) satisfies SandboxCapabilityOccurrence[];
}

async function exposureSummary(input: {
  tutorAssignmentId: string;
  tutorId: string;
}): Promise<SandboxExposureSummary> {
  const [repCoverage, sessions] = await Promise.all([
    pool.query(
      `SELECT
         COUNT(DISTINCT phase)::int AS distinct_phases,
         COUNT(DISTINCT set_id)::int AS distinct_sets,
         COUNT(DISTINCT (phase, set_id, rep_number))::int AS distinct_rep_positions
       FROM specialist_sandbox_rep_events
      WHERE tutor_assignment_id = $1
        AND tutor_id = $2`,
      [input.tutorAssignmentId, input.tutorId],
    ),
    pool.query(
      `SELECT
         COUNT(*)::int AS completed_sessions,
         COALESCE(bool_or(state_change_observed), false) AS state_change_observed,
         COALESCE(bool_or(student_breakdown_recovery_observed), false) AS breakdown_recovery_observed
       FROM specialist_sandbox_session_evaluations
      WHERE tutor_assignment_id = $1
        AND tutor_id = $2`,
      [input.tutorAssignmentId, input.tutorId],
    ),
  ]);

  return {
    distinctPhases: Number(repCoverage.rows[0]?.distinct_phases || 0),
    distinctSets: Number(repCoverage.rows[0]?.distinct_sets || 0),
    distinctRepPositions: Number(repCoverage.rows[0]?.distinct_rep_positions || 0),
    completedSessions: Number(sessions.rows[0]?.completed_sessions || 0),
    stateChangeObserved: Boolean(sessions.rows[0]?.state_change_observed),
    breakdownRecoveryObserved: Boolean(sessions.rows[0]?.breakdown_recovery_observed),
  };
}

async function loadCleanWindowEvidence(input: { tutorAssignmentId: string; tutorId: string }) {
  const latest = await pool.query(
    `SELECT trajectory_id FROM public.specialist_sandbox_session_evaluations
     WHERE tutor_assignment_id = $1 AND tutor_id = $2
     ORDER BY completed_at DESC, id DESC LIMIT 1`,
    [input.tutorAssignmentId, input.tutorId],
  );
  const trajectoryId = latest.rows[0]?.trajectory_id;
  if (!trajectoryId) return [];
  const result = await pool.query(
    `SELECT s.id, s.session_number, s.phase, s.authority_aligned, s.state_track_aligned,
       s.state_change_observed, s.student_breakdown_recovery_observed,
       (st.session_evaluation_id IS NOT NULL) AS has_session_truth,
       COUNT(r.id)::int AS rep_count, COUNT(rt.event_id)::int AS truth_count,
       COALESCE(bool_and(r.observation_exact IS TRUE), false) AS observation_exact,
       COALESCE(bool_and(r.evidence_exact IS TRUE), false) AS evidence_exact,
       COALESCE(bool_and(r.condition_kept IS TRUE), false) AS conditions_kept
     FROM public.specialist_sandbox_session_evaluations s
     LEFT JOIN private.specialist_sandbox_session_truth st ON st.session_evaluation_id = s.id
     LEFT JOIN public.specialist_sandbox_rep_events r
       ON r.trajectory_id = s.trajectory_id AND r.session_number = s.session_number
       AND r.topic_key IS NOT DISTINCT FROM s.topic_key
     LEFT JOIN private.specialist_sandbox_rep_event_truth rt ON rt.event_id = r.id
     WHERE s.trajectory_id = $1 AND s.tutor_assignment_id = $2 AND s.tutor_id = $3
     GROUP BY s.id, st.session_evaluation_id
     ORDER BY s.session_number ASC, s.id ASC`,
    [trajectoryId, input.tutorAssignmentId, input.tutorId],
  );
  return result.rows.map(row => {
    const phase = String(row.phase) as TopicPhase;
    const expectedRepCount = flattenedRepPlan(phase).length;
    const exactRepCount = expectedRepCount > 0 && Number(row.rep_count) === expectedRepCount &&
      Number(row.truth_count) === expectedRepCount;
    return {
    id: String(row.id), sessionNumber: Number(row.session_number), phase,
    situationTags: ["normal", ...(row.state_change_observed === true ? ["state_change"] : []),
      ...(row.student_breakdown_recovery_observed === true ? ["breakdown_recovery"] : [])],
    authorityAligned: row.authority_aligned === true, stateTrackAligned: row.state_track_aligned === true,
    observationExact: Number(row.rep_count) > 0 && row.observation_exact === true,
    evidenceExact: Number(row.rep_count) > 0 && row.evidence_exact === true && row.conditions_kept === true,
    complete: exactRepCount,
    truthPresent: row.has_session_truth === true && exactRepCount,
  };
  });
}
async function readinessFor(input: {
  tutorAssignmentId: string;
  tutorId: string;
  bank: SandboxEnvironmentBank;
}) {
  if (!input.bank.capabilityPolicy) {
    return {
      policyAvailable: false as const,
      bankKey: input.bank.bankKey,
      bankVersion: input.bank.bankVersion,
      policyStatus: null,
      policyVersion: null,
      evidenceReady: false,
      practicalsReady: false,
      automaticTransition: false as const,
      nextStage: "practicals" as const,
      earliestUnsupportedCapability: null,
      layers: [],
      breadthReady: false,
      longitudinalReady: false,
      reason: "The active Sandbox environment bank does not yet have a capability policy.",
    };
  }
  const [evidence, exposure, sessionEvidence] = await Promise.all([
    loadCapabilityOccurrences(input),
    exposureSummary(input),
    loadCleanWindowEvidence(input),
  ]);
  const capability = evaluateSandboxCapabilityReadiness({
    policy: input.bank.capabilityPolicy, evidence, exposure,
  });
  // Sandbox qualification V2 removes Behaviour signatures and Handover from current
  // development coverage. Production remains dormant until separately authorized.
  // The isolated Proof Preview is deliberately fail-closed, but its guarded
  // cross-mode capture flag is already scoped to the acceptance database.
  // Keep qualification active for this one controlled Specialist if a
  // deployment omitted the separate activation variable; never elsewhere.
  const activated = process.env.RI_SANDBOX_QUALIFICATION_V2_ACTIVE === "true" ||
    (isCapabilityProofPreview(process.env) &&
      process.env.RI_SANDBOX_CROSSMODE_CAPTURE_V1 === "true");
  // Always read persisted evidence to populate current development coverage.
  // The activation flag controls only the separate final graduation decision.
  const evidenceTimeline = await loadSandboxQualificationEvidence(input);
  const qualificationSourceGaps = evidenceTimeline.sourceGaps;
  let qualification = evaluateSandboxQualification(evidenceTimeline.events, {
    activated, policyVersion: 2,
  });
  // Bind any later TD approval to the exact immutable evidence readback.
  const evidenceFingerprint = sandboxQualificationEvidenceFingerprint(
    qualification.policyId, qualification.policyVersion, evidenceTimeline.events,
  );
  if (qualificationSourceGaps.length) {
    qualification = {
      ...qualification, qualificationReady: false,
      technicalBlockers: [...qualification.technicalBlockers, ...qualificationSourceGaps],
      reason: "Sandbox qualification is blocked by incomplete persisted source coverage.",
    };
  }
  const coverageCategories = [
    { key: "operating_modes", label: "Operating modes", prefix: "mode:" },
    { key: "preparation_contexts", label: "Preparation contexts", prefix: "preparation:" },
    { key: "response_situations", label: "Response situations", prefix: "situation:" },
  ].map((category) => {
    const requirements = qualification.requirements.filter((item) => item.key.startsWith(category.prefix));
    return {
      key: category.key,
      label: category.label,
      met: requirements.filter((item) => item.met).length,
      required: requirements.length,
      completedOpportunities: requirements.reduce((sum, item) => sum + Math.min(item.distinctCorrect, item.required), 0),
      requiredOpportunities: requirements.reduce((sum, item) => sum + item.required, 0),
    };
  });
  const formatCoverageLabel = (key: string) => {
    const [, ...parts] = key.split(":");
    return parts.join(": ")
      .replace(/_/g, " ")
      .replace(/\b\w/g, (letter) => letter.toUpperCase());
  };
  const coverageRequirements = qualification.requirements.map((item) => {
    const [category] = item.key.split(":");
    return {
      key: item.key,
      category: category === "mode"
        ? "Operating modes"
        : category === "preparation"
          ? "Preparation contexts"
          : category === "profile"
            ? "Behaviour signatures"
            : "Response situations",
      label: formatCoverageLabel(item.key),
      required: item.required,
      distinctCorrect: item.distinctCorrect,
      encountered: item.encountered,
      met: item.met,
    };
  });
  const cleanWindow = {
    qualified: qualification.qualificationReady,
    completeCleanSessions: qualification.qualifyingSessions,
    requiredCleanSessions: qualification.requiredSessions,
    cleanSessionIds: qualification.cleanSessionIds,
    reason: qualification.reason,
  };
  return {
    policyAvailable: true as const,
    bankKey: input.bank.bankKey,
    bankVersion: input.bank.bankVersion,
    policyVersion: input.bank.capabilityPolicy.policyVersion,
    ...capability,
    cleanWindow,
    // Public/Specialist readiness must never disclose hidden profile identities,
    // decision-situation answer coverage or raw historical canonical lineage.
    qualification: {
      policyId: qualification.policyId,
      policyVersion: qualification.policyVersion,
      approved: qualification.approved,
      activated: qualification.activated,
      developmentCoverageReady: qualification.developmentCoverageReady,
      developmentCoverageCompletedSessions: exposure.completedSessions,
      developmentCoverageTargetSessions: SANDBOX_COVERAGE_TARGET_SESSIONS,
      developmentCoverageContinuationCheckpointSessions: SANDBOX_COVERAGE_CONTINUATION_CHECKPOINT_SESSIONS,
      qualificationReady: qualification.qualificationReady,
      qualifyingSessions: qualification.qualifyingSessions,
      requiredSessions: qualification.requiredSessions,
      phaseCounts: qualification.phaseCounts,
      phaseMinimums: SANDBOX_QUALIFICATION_V1.phaseMinimums,
      coverageCategories,
      coverageRequirements,
      sourceStatus: qualificationSourceGaps.length ? "unavailable" : "available",
      sourceGaps: qualificationSourceGaps,
      reason: qualification.reason,
      evidenceFingerprint,
    },
    qualificationSourceGaps: qualificationSourceGaps.length,
    cleanWindowEvidence: {
      completedSessionCount: activated ? qualification.qualifyingSessions : sessionEvidence.length,
      source: activated ? "specialist_cross_trajectory" : "persisted_latest_trajectory",
      policyApprovalPending: false,
      releaseAcceptancePending: !activated,
    },
    practicalsReady: capability.practicalsReady && qualification.qualificationReady,
    reason: capability.practicalsReady ? qualification.reason : capability.reason,
    exposure,
  };
}

/** Aggregate roster capacity only: no private identity, seed, outcome or
 * upcoming response is returned. Source gaps fail closed rather than indicating
 * that the Specialist needs another student. */
export async function getSandboxPrerequisiteRosterCapacity(input: {
  tutorAssignmentId: string;
  tutorId: string;
  bankKey: string;
  bankVersion: number;
}): Promise<SandboxPrerequisiteRosterCapacity> {
  if (!isSandboxDevelopmentPlanEligible({ ...input, behaviorModelVersion: 2 })) return "unavailable";
  const result = await pool.query(
    `SELECT t.id AS trajectory_id, truth.trajectory_seed, truth.behavior_model_version
         FROM public.parent_enrollments pe
         LEFT JOIN public.students s ON s.parent_enrollment_id = pe.id AND s.tutor_id::text = $2::text
         LEFT JOIN public.specialist_sandbox_trajectories t
           ON t.student_id = s.id AND t.tutor_id = s.tutor_id
          AND t.tutor_assignment_id = $1 AND t.bank_key = $3 AND t.bank_version = $4 AND t.status = 'active'
         LEFT JOIN private.specialist_sandbox_trajectory_truth truth ON truth.trajectory_id = t.id
        WHERE pe.assigned_tutor_id::text = $2::text AND pe.is_sandbox_account = true
          AND pe.status::text IN ('awaiting_tutor_acceptance','assigned','proposal_sent','session_booked','report_received','confirmed')`,
    [input.tutorAssignmentId, input.tutorId, input.bankKey, input.bankVersion],
  );
  if (!result.rows.length || result.rows.some(row => row.trajectory_id && (!row.trajectory_seed || ![1, 2].includes(Number(row.behavior_model_version))))) {
    return "unavailable";
  }
  return sandboxPrerequisiteRosterCapacity({
    activeSeeds: result.rows.filter(row => row.trajectory_id && Number(row.behavior_model_version) === 2).map(row => String(row.trajectory_seed)),
    uninitializedStudents: result.rows.filter(row => !row.trajectory_id).length,
  });
}

/** A read-only recommendation from the same owned roster/topic lanes as the
 * runner. It cannot launch work, reserve a response, alter placement or
 * disclose private outcomes. The native runner remains launch authority. */
async function loadSandboxNextActionCandidates(input: {
 tutorAssignmentId:string; tutorId:string; bank:SandboxEnvironmentBank;
}):Promise<SandboxNextActionCandidate[]> {
 const result=await pool.query(
  `SELECT s.id AS student_id,s.name AS student_name,s.concept_mastery,
      pe.topic_response_symptoms,pe.topic_recommended_starting_phases,
      t.id AS trajectory_id,t.specialist_phase,t.specialist_stability,t.specialist_route,
      t.specialist_progression_authority,t.specialist_targeted_rediagnosis_phase,
      t.active_topic_key,t.specialist_topic_states,t.divergence_active,
      truth.trajectory_seed,truth.behavior_model_version,truth.continuity_tags,
      EXISTS(SELECT 1 FROM public.scheduled_sessions b WHERE b.student_id::text=s.id::text AND b.tutor_id::text=s.tutor_id::text
        AND b.type='intro' AND b.status IN ('confirmed','ready','live')) AS intro_booked,
      EXISTS(SELECT 1 FROM public.scheduled_sessions b WHERE b.student_id::text=s.id::text AND b.tutor_id::text=s.tutor_id::text
        AND b.type='training' AND b.status IN ('confirmed','ready','live')) AS training_booked,
      EXISTS(SELECT 1 FROM public.specialist_sandbox_rep_events r WHERE r.trajectory_id=t.id AND r.session_number=t.session_number
        UNION ALL SELECT 1 FROM private.specialist_sandbox_rep_prescriptions p WHERE p.trajectory_id=t.id AND p.session_number=t.session_number
        UNION ALL SELECT 1 FROM public.specialist_sandbox_preparation_events p WHERE p.trajectory_id=t.id AND p.session_number=t.session_number)
        AS training_in_progress,
      COALESCE((SELECT jsonb_object_agg(l.topic_key,l.n) FROM
        (SELECT e.topic_key,count(*) AS n FROM public.specialist_sandbox_session_evaluations e
         WHERE e.trajectory_id=t.id AND e.completed_at IS NOT NULL AND e.topic_key IS NOT NULL
         GROUP BY e.topic_key) l),'{}'::jsonb) AS completed_topics
    FROM public.students s JOIN public.parent_enrollments pe ON pe.id=s.parent_enrollment_id
    LEFT JOIN public.specialist_sandbox_trajectories t ON t.student_id=s.id AND t.tutor_id=s.tutor_id
      AND t.tutor_assignment_id=$1 AND t.bank_key=$3 AND t.bank_version=$4 AND t.status='active'
    LEFT JOIN private.specialist_sandbox_trajectory_truth truth ON truth.trajectory_id=t.id
    WHERE s.tutor_id=$2 AND pe.assigned_tutor_id::text=$2::text AND pe.is_sandbox_account=true
      AND pe.status::text IN ('awaiting_tutor_acceptance','assigned','proposal_sent','session_booked','report_received','confirmed')`,
   [input.tutorAssignmentId,input.tutorId,input.bank.bankKey,input.bank.bankVersion],
 );
 const candidates:SandboxNextActionCandidate[]=[];
 for(const row of result.rows){
   const symptomMap=row.topic_response_symptoms && typeof row.topic_response_symptoms==="object"?row.topic_response_symptoms:{};
   const phaseMap=row.topic_recommended_starting_phases && typeof row.topic_recommended_starting_phases==="object"?row.topic_recommended_starting_phases:{};
   const observed=row.concept_mastery?.topicConditioning?.topics||{};
   const topics=new Map<string,string>();
   for(const topic of [...Object.keys(symptomMap),...Object.keys(phaseMap),...Object.keys(observed),String(row.active_topic_key||"")]){
     const key=sandboxTopicKey(topic);if(key&&!topics.has(key))topics.set(key,topic);
   }
   const activeKey=sandboxTopicKey(row.active_topic_key);
   const hasDiagnosis=Object.keys(observed).some(topic=>!!resolveSandboxTopicSeed(row.concept_mastery,topic));
   for(const [topicKey,topic] of topics){
     if(row.training_in_progress&&activeKey!==topicKey)continue;
     const active=activeKey===topicKey;
     const lane=active?normalizeSandboxTopicLane({phase:row.specialist_phase,stability:row.specialist_stability,
      progressionAuthority:row.specialist_progression_authority,route:row.specialist_route,
      targetedRediagnosisPhase:row.specialist_targeted_rediagnosis_phase})
      :persistedTopicLane(row.specialist_topic_states,topicKey,false)||resolveSandboxTopicSeed(row.concept_mastery,topic)?.state;
     const seed=String(row.trajectory_seed||"");
     const plan=seed&&Number(row.behavior_model_version)===2&&hasSandboxDevelopmentPlan(jsonStringArray(row.continuity_tags));
     const profile=plan?resolveSandboxBehaviorProfile(seed):null;
     const completedLessons=Number(row.completed_topics?.[topicKey]||0);
     const base={studentId:String(row.student_id),studentName:String(row.student_name||"Sandbox student"),topic,completedLessons};
     if(!lane){
       const symptoms=Array.isArray(symptomMap[topic])?symptomMap[topic].map(String):[];
       const explicit=phaseMap[topic]?.phase||phaseMap[topic];
       const phase=(["Clarity","Structured Execution","Controlled Discomfort","Time Pressure Stability"].includes(explicit)?explicit:recommendStartingPhaseFromSymptoms(symptoms).phase) as TopicPhase;
       // Parent-reported assigned topics are valid introductory Diagnosis routes.
       // Never propose inventing a topic or a phase merely to complete coverage.
       if(!Object.prototype.hasOwnProperty.call(symptomMap,topic)&&!Object.prototype.hasOwnProperty.call(phaseMap,topic))continue;
       const kind=hasDiagnosis&&!row.intro_booked?"topic_diagnosis":"intro_diagnosis";
       candidates.push({...base,phase,kind,booked:Boolean(kind==="intro_diagnosis"?row.intro_booked:row.training_booked),
         inProgress:false,coverageKeys:["mode:preparation","preparation:diagnosis:"+phase]});
       continue;
     }
     if(lane.route==="targeted_rediagnosis"){
       candidates.push({...base,phase:lane.targetedRediagnosisPhase||lane.phase,kind:"targeted_rediagnosis",booked:Boolean(row.training_booked),
          inProgress:Boolean(row.training_in_progress&&active),coverageKeys:["mode:targeted_rediagnosis","preparation:targeted_rediagnosis","situation:routing"]});
       continue;
     }
     const phase=lane.phase;
     const pressure=phase==="Controlled Discomfort"||phase==="Time Pressure Stability";
     if(pressure&&!await loadLatestTpsTimerContract({studentId:base.studentId,topic,queryClient:pool})){
       // The native runner already prescribes a timing-baseline diagnosis
       // when a pressure phase lacks authoritative timing. Never advertise a
       // pressure training rep as playable before that diagnosis is complete.
       candidates.push({...base,phase:phase,kind:"targeted_rediagnosis",booked:Boolean(row.training_booked),
          inProgress:Boolean(row.training_in_progress&&active),coverageKeys:["mode:targeted_rediagnosis","preparation:targeted_rediagnosis","situation:routing"],
          developmentPathKeys:["situation:timed_pressure"]});
       continue;
     }
     const keys=["mode:preparation","mode:training","preparation:training","mode:session_closure","situation:state_change"];
     if(completedLessons>0)keys.push("mode:continuity");
     if(phase==="Structured Execution")keys.push("situation:independent_execution");
     if(phase==="Time Pressure Stability")keys.push("situation:timed_pressure");
     if(profile&&(profile==="uneven_performer"||sandboxProfileDifficultyPhase(profile)===phase))keys.push("situation:conditional");
     const continuationAvailable=hasSandboxRecoveryContinuation(jsonStringArray(row.continuity_tags)) ||
       (!row.training_in_progress && isSandboxDevelopmentPlanEligible({bankKey:input.bank.bankKey,bankVersion:input.bank.bankVersion,behaviorModelVersion:Number(row.behavior_model_version)}));
     if(profile==="fast_recovery"&&continuationAvailable){
       keys.push("situation:recovery","situation:breakdown");
       if(getTrainingPrerequisiteSentinelDefinition(phase))keys.push("situation:prerequisite");
     }
     candidates.push({...base,phase,kind:"training",booked:Boolean(row.training_booked),
       inProgress:Boolean(row.training_in_progress&&active),coverageKeys:keys,
       developmentPathKeys:phase==="Clarity"?["situation:independent_execution","situation:timed_pressure"]:phase==="Structured Execution"?["situation:timed_pressure"]:[]});
   }
 }
 return candidates;
}

export async function getSandboxCapabilityReadiness(input: {
  tutorAssignmentId: string;
  tutorId: string;
}) {
  const bank = await loadActiveEnvironmentBank();
  if (!bank) {
    return {
      policyAvailable: false as const,
      bankKey: null,
      bankVersion: null,
      policyStatus: null,
      policyVersion: null,
      evidenceReady: false,
      practicalsReady: false,
      automaticTransition: false as const,
      nextStage: "practicals" as const,
      earliestUnsupportedCapability: null,
      layers: [],
      breadthReady: false,
      longitudinalReady: false,
      reason: "No active stateful Sandbox environment bank is available.",
    };
  }

  const readiness = await readinessFor({ ...input, bank });
  if (!("qualification" in readiness) || !readiness.qualification) return readiness;
  // This is route availability, not a prediction of hidden student conduct.
  // Do not issue prescriptions or expose truth, seeds, or exact future checks.
  let prerequisiteRouteAvailability: {
    status: "available" | "unavailable";
    bookedTrainingStudents: number;
    eligiblePhaseStudents: number;
    missingTimerStudents: number;
    rosterCapacity: SandboxPrerequisiteRosterCapacity;
  } = { status: "unavailable", bookedTrainingStudents: 0, eligiblePhaseStudents: 0, missingTimerStudents: 0, rosterCapacity: "unavailable" };
  let recoveryRouteAvailability: {
    status: "available" | "unavailable";
    bookedTrainingStudents: number;
    eligibleRecoveryStudents: number;
    lessonsUntilNextAuthoredRoute: number | null;
  } = { status: "unavailable", bookedTrainingStudents: 0, eligibleRecoveryStudents: 0, lessonsUntilNextAuthoredRoute: null };
  if (readiness.qualification.sourceStatus === "available") {
    try {
      const result = await pool.query(
        `SELECT t.student_id, t.specialist_phase, t.active_topic_key, t.specialist_route,
                truth.trajectory_seed, truth.behavior_model_version, truth.continuity_tags,
                EXISTS(SELECT 1 FROM public.specialist_sandbox_rep_events r WHERE r.trajectory_id=t.id AND r.session_number=t.session_number
                  UNION ALL SELECT 1 FROM private.specialist_sandbox_rep_prescriptions p WHERE p.trajectory_id=t.id AND p.session_number=t.session_number
                  UNION ALL SELECT 1 FROM public.specialist_sandbox_preparation_events p WHERE p.trajectory_id=t.id AND p.session_number=t.session_number) AS training_in_progress
           FROM public.specialist_sandbox_trajectories t
           JOIN private.specialist_sandbox_trajectory_truth truth ON truth.trajectory_id = t.id
           JOIN public.students s ON s.id = t.student_id AND s.tutor_id = t.tutor_id
           JOIN public.parent_enrollments pe ON pe.id = s.parent_enrollment_id AND pe.is_sandbox_account = true
          WHERE t.tutor_assignment_id = $1 AND t.tutor_id = $2
            AND t.bank_key = $3 AND t.bank_version = $4 AND t.status = 'active'
            AND EXISTS (SELECT 1 FROM public.scheduled_sessions b
                        WHERE b.student_id::text = t.student_id::text AND b.tutor_id::text = t.tutor_id::text
                          AND b.type = 'training' AND b.status IN ('confirmed', 'ready', 'live'))`,
        [input.tutorAssignmentId, input.tutorId, bank.bankKey, bank.bankVersion],
      );
      let eligiblePhaseStudents = 0, missingTimerStudents = 0;
      let eligibleRecoveryStudents = 0;
      const recoveryDistances: number[] = [];
      for (const row of result.rows) {
        if (row.specialist_route !== "normal_training" || !row.active_topic_key) continue;
        const phase = String(row.specialist_phase) as TopicPhase;
        let timerReady = true;
        if (phase === "Controlled Discomfort" || phase === "Time Pressure Stability") {
          timerReady = Boolean(await loadLatestTpsTimerContract({
            studentId: String(row.student_id), topic: String(row.active_topic_key), queryClient: pool,
          }));
        }
        if (getTrainingPrerequisiteSentinelDefinition(phase)) {
          if (timerReady) eligiblePhaseStudents++;
          else missingTimerStudents++;
        }
        // The runner holds pressure-phase training without its timer contract.
        // Do not advertise an authored Recovery route that cannot be opened.
        if (!timerReady) continue;
        const tags = Array.isArray(row.continuity_tags) ? row.continuity_tags.map(String) : [];
        const continuationAvailable = hasSandboxRecoveryContinuation(tags) ||
          (!row.training_in_progress && isSandboxDevelopmentPlanEligible({bankKey:bank.bankKey,bankVersion:bank.bankVersion,behaviorModelVersion:Number(row.behavior_model_version)}));
        if (Number(row.behavior_model_version) !== 2 || !hasSandboxDevelopmentPlan(tags) ||
            !continuationAvailable || !row.trajectory_seed) continue;
        const completedLessons = sandboxDevelopmentLessons(tags, sandboxTopicKey(String(row.active_topic_key)), phase);
        if (sandboxDevelopmentRecoveryLesson({
          seed: String(row.trajectory_seed), completedLessons,
          recoveryCoverageUnmet: true,
        })) {
          eligibleRecoveryStudents++;
          recoveryDistances.push(0);
        } else if (resolveSandboxBehaviorProfile(String(row.trajectory_seed)) === "fast_recovery") {
          recoveryDistances.push(6 - (completedLessons % 6));
        }
      }
      const rosterCapacity = await getSandboxPrerequisiteRosterCapacity({
        ...input, bankKey: bank.bankKey, bankVersion: bank.bankVersion,
      });
      prerequisiteRouteAvailability = { status: "available", bookedTrainingStudents: result.rows.length,
        eligiblePhaseStudents, missingTimerStudents, rosterCapacity };
      recoveryRouteAvailability = {
        status: "available",
        bookedTrainingStudents: result.rows.length,
        eligibleRecoveryStudents,
        lessonsUntilNextAuthoredRoute: recoveryDistances.length ? Math.min(...recoveryDistances) : null,
      };
    } catch (error) {
      console.warn("Sandbox prerequisite route availability could not be read", error);
    }
  }
  let nextAction: SandboxNextAction;
  let graduationNextAction:SandboxNextAction|null=null;
  try {
    const qualification=readiness.qualification;
    const sourceAvailable=qualification.sourceStatus==="available";
    const missingKeys=(qualification.coverageRequirements||[]).filter((r:{met:boolean})=>!r.met).map((r:{key:string})=>r.key);
    const needsFinalRoute=qualification.developmentCoverageReady&&qualification.activated&&!qualification.qualificationReady;
    const candidates=sourceAvailable&&(missingKeys.length||needsFinalRoute)?await loadSandboxNextActionCandidates({...input,bank}):[];
    nextAction=recommendSandboxNextAction({sourceAvailable,missingKeys,candidates});
    if(qualification.developmentCoverageReady)graduationNextAction=recommendSandboxGraduationAction({
      sourceAvailable,activated:qualification.activated,qualificationReady:qualification.qualificationReady,
      phaseCounts:qualification.phaseCounts,phaseMinimums:qualification.phaseMinimums,candidates,qualificationReason:qualification.reason,
    });
  } catch(error) {
    console.warn("Sandbox next action could not be verified",error);
    nextAction=recommendSandboxNextAction({sourceAvailable:false,missingKeys:[],candidates:[]});
  }
  return { ...readiness, qualification: { ...readiness.qualification, prerequisiteRouteAvailability, recoveryRouteAvailability, nextAction, graduationNextAction } };
}

async function loadRepOutcomes(input: {
  bank: SandboxEnvironmentBank;
  phase: TopicPhase;
  setId: string;
  repNumber: number;
  behaviorModelVersion: 1 | 2;
}, db: SandboxRepDb): Promise<PrivateOutcomeRecord[]> {
  const result = await db.query(
    `SELECT public_ref, definition
       FROM private.specialist_sandbox_rep_outcomes
      WHERE bank_key = $1
        AND bank_version = $2
        AND phase = $3
        AND set_id = $4
        AND rep_number = $5
        AND active = true
      ORDER BY outcome_key ASC
      FOR SHARE`,
    [
      input.bank.bankKey,
      input.bank.bankVersion,
      input.phase,
      input.setId,
      input.repNumber,
    ],
  );

  if (
    result.rows.length < input.bank.minimumOutcomesPerRep ||
    result.rows.length > input.bank.maximumOutcomesPerRep
  ) {
    throw httpError(
      503,
      `Sandbox Outcome Matrix has ${result.rows.length} outcomes for ${input.phase} / ${input.setId} / rep ${input.repNumber}; expected ${input.bank.minimumOutcomesPerRep}-${input.bank.maximumOutcomesPerRep}.`,
    );
  }

  const sourceTrainingSchemaVersion =
    trainingSchemaVersionForSandboxBank(input.bank.bankVersion);

  const outcomes = result.rows.flatMap((row): PrivateOutcomeRecord[] => {
    const storedDefinition = (
      typeof row.definition === "string" ? JSON.parse(row.definition) : row.definition
    ) as SandboxOutcomeDefinition;

    // Reject superseded fictional outcomes only for newly authored reps.
    // Previously recorded V1 reps and private truth remain immutable.
    if (!isAuthoredSandboxOutcomeEligible({
      behaviorModelVersion: input.behaviorModelVersion,
      outcomeKey: storedDefinition.key,
      trajectoryClass: storedDefinition.trajectoryClass,
    })) return [];

    const definition = projectSandboxOutcomeToCurrentTrainingContract(
      storedDefinition,
      sourceTrainingSchemaVersion,
      input.behaviorModelVersion,
    );
    validateSandboxOutcomeDefinition(definition);
    return [{
      publicRef: String(row.public_ref),
      definition,
    }];
  });

  if (!outcomes.length) {
    throw httpError(
      503,
      `Sandbox Outcome Matrix contains no eligible V${input.behaviorModelVersion} response for ${input.phase} / ${input.setId} / rep ${input.repNumber}.`,
    );
  }
  return outcomes;
}

function projectRepFields(phase: TopicPhase, set: EvidenceSetDefinition, repNumber: number) {
  return getFieldDefinitionsForRep(set, repNumber - 1).map((field) => {
    return {
      fieldKey: field.fieldKey,
      dimensionId: field.dimensionId,
      options: (field.optionLabels || []).map((label, optionIndex) => {
        const identity = getEvidenceSelectionIdentity({
          mode: "training",
          phase,
          setName: set.setName,
          repIndex: repNumber - 1,
          fieldKey: field.fieldKey,
          optionIndex,
        });
        if (!identity) throw new Error("Unable to project Sandbox evidence option.");
        return {
          optionId: identity.optionId,
          label,
          requiresPrerequisiteSentinel:
            trainingRawObservationRequiresPrerequisiteSentinel({
              phase,
              fieldKey: field.fieldKey,
              rawOption: label,
            }),
        };
      }),
    };
  });
}

function interventionPreservesCondition(
  constraints: EvidenceConstraintProfile,
  interventionEvent: TrainingInterventionEvent,
) {
  if (interventionEvent === "none" || interventionEvent === "neutral_clarification") return true;
  if (interventionEvent === "full_rescue_or_teaching" || interventionEvent === "timer_changed") return false;
  if (constraints.supportLevel === "none") return false;
  if (constraints.supportLevel === "first_step_only") {
    return interventionEvent === "first_step_confirmation";
  }
  if (constraints.supportLevel === "minimal") {
    return interventionEvent === "first_step_confirmation" || interventionEvent === "method_or_step_prompt";
  }
  return false;
}

async function planNextRep(input: {
  bundle: SandboxTrajectoryBundle;
  bank: SandboxEnvironmentBank;
  tutorAssignmentId: string;
  tutorId: string;
  scheduledSessionId: string;
  readiness?: Awaited<ReturnType<typeof readinessFor>>;
}, db: SandboxRepDb) {
  if (input.bundle.truth.canonical_route === "targeted_rediagnosis") {
    return {
      blockedByRoute: true as const,
      targetPhase: input.bundle.truth.canonical_targeted_rediagnosis_phase,
    };
  }

  const phase = input.bundle.truth.canonical_phase;
  let timerContractId: string | null = null;
  if (phase === "Controlled Discomfort" || phase === "Time Pressure Stability") {
    const activeTopicKey = input.bundle.trajectory.active_topic_key;
    if (!activeTopicKey) {
      return {
        blockedByRoute: true as const,
        targetPhase: "Structured Execution" as const,
      };
    }
    const timerContract = await loadLatestTpsTimerContract({
      studentId: input.bundle.trajectory.student_id,
      topic: activeTopicKey,
      queryClient: db,
    });
    if (!timerContract) {
      return {
        blockedByRoute: true as const,
        targetPhase: "Structured Execution" as const,
      };
    }
    timerContractId = timerContract.contractId;
  }
  const trainingSets = scoredTrainingSets(phase);
  const plan = flattenedRepPlan(phase);
  const completedInSession = await currentSessionEventCount(input.bundle, db);
  const position = plan[completedInSession];
  if (!position) {
    throw httpError(409, "Sandbox session evidence is complete but session authority has not been resolved.");
  }

  const privateOutcomes = await loadRepOutcomes({
    bank: input.bank,
    phase,
    setId: position.set.setId,
    repNumber: position.repNumber,
    behaviorModelVersion: input.bundle.truth.behavior_model_version,
  }, db);
  const { trajectory, truth } = input.bundle;
  const topicKey = sandboxTopicKey(trajectory.active_topic_key);
  const eventSequence = trajectory.completed_rep_count + 1;
  const binding = {
    trajectoryId: trajectory.id,
    scheduledSessionId: input.scheduledSessionId,
    sessionNumber: trajectory.session_number,
    eventSequence,
    topicKey,
    fingerprint: sandboxRepFingerprint({
      revision: input.bundle.revision,
      scheduledSessionId: input.scheduledSessionId,
      topicKey,
      bankKey: input.bank.bankKey,
      bankVersion: input.bank.bankVersion,
      sessionNumber: trajectory.session_number,
      eventSequence,
      phase,
      set: position.set,
      repNumber: position.repNumber,
      fields: projectRepFields(phase, position.set, position.repNumber),
      timerContractId,
      model: truth.behavior_model_version,
      narrativeVersion: SANDBOX_BEHAVIOR_NARRATIVE_VERSION,
      observationProtocol: SANDBOX_TRAINING_OBSERVATION_PROTOCOL_VERSION,
    }),
  };
  const consumed = await db.query(
    `SELECT scheduled_session_id FROM private.specialist_sandbox_rep_prescriptions
      WHERE trajectory_id = $1 AND session_number = $2 AND receipt IS NOT NULL
      ORDER BY event_sequence LIMIT 1`,
    [trajectory.id, trajectory.session_number],
  );
  if (consumed.rows[0] && consumed.rows[0].scheduled_session_id !== input.scheduledSessionId) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "Continue this Sandbox session from the lesson where its first rep was recorded.");
  }

  const readiness = input.readiness;
  const choose = readiness ? async () => {
    const qualification = "qualification" in readiness ? readiness.qualification : null;
    const prerequisiteRequirement = qualification?.coverageRequirements
      .find((requirement: { key: string; met: boolean }) =>
        requirement.key === "situation:prerequisite");
    const recoveryRequirement = qualification?.coverageRequirements
      .find((requirement: { key: string; met: boolean }) =>
        requirement.key === "situation:recovery");
    const developmentPlanEligible = hasSandboxDevelopmentPlan(input.bundle.truth.continuity_tags) &&
      isSandboxDevelopmentPlanEligible({
        bankKey: input.bank.bankKey,
        bankVersion: input.bank.bankVersion,
        behaviorModelVersion: input.bundle.truth.behavior_model_version,
      });
    const targetPrerequisiteOpportunity = developmentPlanEligible &&
      phase !== "Clarity" &&
      getTrainingPrerequisiteSentinelDefinition(phase) !== null &&
      qualification?.sourceStatus === "available" &&
      prerequisiteRequirement != null && !prerequisiteRequirement.met;
    const developmentTopicKey = sandboxTopicKey(input.bundle.trajectory.active_topic_key);
    const completedDevelopmentLessons = sandboxDevelopmentLessons(
      input.bundle.truth.continuity_tags,
      developmentTopicKey,
      phase,
    );
    // When Recovery remains unmet, the versioned curriculum authors a
    // contingency challenge on the next lesson for a fast-recovery trajectory.
    // It preserves the breakdown → intermediate → supported arc and evidence
    // rules; this never writes credit or changes another profile's conduct.
    const targetRecoveryOpportunity = developmentPlanEligible &&
      hasSandboxRecoveryContinuation(input.bundle.truth.continuity_tags) &&
      qualification?.sourceStatus === "available" &&
      recoveryRequirement != null && !recoveryRequirement.met &&
      sandboxDevelopmentRecoveryLesson({
        seed: input.bundle.truth.trajectory_seed,
        completedLessons: completedDevelopmentLessons,
        recoveryCoverageUnmet: true,
      });
    let seenPrerequisiteOpportunityKeys: string[] = [];
    if (targetPrerequisiteOpportunity) {
      const seen = await db.query(
        `SELECT DISTINCT trajectory.bank_key, trajectory.bank_version, r.phase, r.set_id, r.rep_number,
                t.outcome_key, t.outcome_version
           FROM public.specialist_sandbox_rep_events r
           JOIN private.specialist_sandbox_rep_event_truth t ON t.event_id = r.id
           JOIN public.specialist_sandbox_trajectories trajectory ON trajectory.id = r.trajectory_id
          WHERE r.tutor_assignment_id = $1 AND r.tutor_id = $2
            AND t.canonical_prerequisite_sentinel IS NOT NULL`,
        [input.tutorAssignmentId, input.tutorId],
      );
      seenPrerequisiteOpportunityKeys = seen.rows.map((row) => sandboxTrainingOpportunityKey({
        bankKey: String(row.bank_key), bankVersion: Number(row.bank_version),
        phase: String(row.phase), setId: String(row.set_id), repNumber: Number(row.rep_number),
        outcomeKey: String(row.outcome_key), outcomeVersion: Number(row.outcome_version),
      }));
    }
    const selected = selectSandboxOutcome({
      seed: input.bundle.truth.trajectory_seed,
      outcomes: privateOutcomes.map((item) => item.definition),
      context: {
        canonicalPhase: input.bundle.truth.canonical_phase,
        canonicalStability: input.bundle.truth.canonical_stability,
        prescribedPhase: phase,
        setId: position.set.setId,
        repNumber: position.repNumber,
        sequenceNumber: input.bundle.trajectory.completed_rep_count + 1,
        previousTrajectoryClass: input.bundle.truth.previous_trajectory_class,
        behaviorModelVersion: input.bundle.truth.behavior_model_version,
        continuityTags: input.bundle.truth.continuity_tags,
        developmentCoverageTarget: targetPrerequisiteOpportunity && targetRecoveryOpportunity
          ? "prerequisite_and_recovery"
          : targetPrerequisiteOpportunity ? "prerequisite"
            : targetRecoveryOpportunity ? "recovery" : undefined,
        developmentBankKey: input.bank.bankKey,
        developmentBankVersion: input.bank.bankVersion,
        seenPrerequisiteOpportunityKeys,
        developmentTopicKey,
        developmentRepIndex: completedInSession,
        earliestUnsupportedCapability:
          readiness.policyAvailable ? readiness.earliestUnsupportedCapability : null,
        recentOutcomeKeys: input.bundle.truth.recent_outcome_keys,
      },
    });
    const selectedRecord = privateOutcomes.find(
      (item) => item.definition.key === selected.key && item.definition.version === selected.version,
    );
    if (!selectedRecord) throw new Error("Selected Sandbox outcome could not be resolved.");

    return selectedRecord;
  } : undefined;
  const prescription = await resolveSandboxRepPrescription({
    db, binding, outcomes: privateOutcomes, choose,
  });

  return {
    blockedByRoute: false as const,
    phase,
    position,
    setIndex:
      trainingSets.findIndex((set) => set.setId === position.set.setId) + 1,
    setCount: trainingSets.length,
    selected: prescription.outcome.definition,
    selectedRecord: prescription.outcome,
    completedInSession,
    totalRepsInSession: plan.length,
    eventSequence,
    eventFormId: prescription.formId,
  };
}

type PrepareSandboxInput = {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  bankKey?: string;
  requestedSessionNumber?: number | null;
  scheduledSessionId?: string | null;
  topic?: string | null;
  resumeOnly?: boolean;
};

export async function prepareSandboxEnvironment(input: PrepareSandboxInput) {
  const sandboxStudent = await assertSandboxAccess(input);
  const bank = await loadActiveEnvironmentBank(input.bankKey);
  if (!bank) throw httpError(404, "No active stateful Sandbox environment bank is available.");
  if (!input.resumeOnly) {
    const initialBundle = await ensureTrajectory({
      tutorAssignmentId: input.tutorAssignmentId,
      tutorId: input.tutorId,
      studentId: input.studentId,
      bank,
    });
    const boundScheduledSession = await loadSandboxScheduledTrainingSession({
      scheduledSessionId: input.scheduledSessionId,
      tutorId: input.tutorId,
      studentId: input.studentId,
      allowCompleted: true,
    });
    // A completed booking may be reopened for read-only history, but must never
    // move the simulated student to a different topic.
    if (String(boundScheduledSession.status || "") === "completed" &&
        sandboxTopicKey(initialBundle.trajectory.active_topic_key) !== sandboxTopicKey(input.topic)) {
      throw httpError(409, "This completed Sandbox booking belongs to an earlier topic. Return to the Pod to select the next confirmed lesson.");
    }
    await selectSandboxTopicTrajectory({
      tutorAssignmentId: input.tutorAssignmentId,
      tutorId: input.tutorId,
      studentId: input.studentId,
      bank,
      bundle: initialBundle,
      topic: input.topic,
    });
  }

  // The qualification adapter can report missing optional sources independently.
  // Read it before acquiring a trajectory lock so it cannot abort this transaction.
  const readiness = await readinessFor({ ...input, bank });
  return withSandboxRepTransaction(pool, (db) =>
    prepareCurrentSandboxRep({ input, bank, sandboxStudent, readiness, db }),
  );
}

async function prepareCurrentSandboxRep({ input, bank, sandboxStudent, readiness, db }: {
  input: PrepareSandboxInput;
  bank: SandboxEnvironmentBank;
  sandboxStudent: Awaited<ReturnType<typeof assertSandboxAccess>>;
  readiness: Awaited<ReturnType<typeof readinessFor>>;
  db: SandboxRepDb;
}) {
  const activeBank = await loadActiveEnvironmentBank(bank.bankKey, db);
  if (activeBank?.bankVersion !== bank.bankVersion) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox bank changed. Reload the current rep.");
  }
  let bundle = await ensureTrajectory({ ...input, bank }, db);
  const scheduledSession = await loadSandboxScheduledTrainingSession({ ...input, allowCompleted: true }, db);
  if (sandboxTopicKey(bundle.trajectory.active_topic_key) !== sandboxTopicKey(input.topic)) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "The selected Sandbox topic changed. Reload the intended lesson.");
  }
  // Retain the legacy recovery boundary for already persisted V2 reps.
  // V2 only: reconcile from the persisted event truth, without creating,
  // deleting, or changing any previous observations. The normal finalizer
  // carries the same evidence-native evaluation and booking authority.
  if (!input.resumeOnly && bundle.truth.behavior_model_version === 2) {
    const recorded = await currentSessionEventCount(bundle, db);
    const plannedCount = flattenedRepPlan(bundle.truth.canonical_phase).length;
    if (recorded === plannedCount) {
      if (bundle.trajectory.completed_rep_count !== recorded) {
        throw httpError(409, "Sandbox recorded rep count is inconsistent; preserve evidence for repair.");
      }
      const recordedLast = await db.query(
        "SELECT completed_at FROM public.specialist_sandbox_rep_events WHERE trajectory_id=$1 AND session_number=$2 ORDER BY event_sequence DESC LIMIT 1",
        [bundle.trajectory.id,bundle.trajectory.session_number],
      );
      if (!recordedLast.rows[0]) {
        throw httpError(409,"Completed Sandbox rep evidence cannot be read safely.");
      }
      await finalizeSandboxRecordedSession({
        tutorAssignmentId:input.tutorAssignmentId,
        tutorId:input.tutorId,
        studentId:input.studentId,
        scheduledSessionId:input.scheduledSessionId,
        topic:input.topic,
        phase:bundle.truth.canonical_phase,
        completedAt:String(recordedLast.rows[0].completed_at),
        bank,
        bundle,
      }, db);
      scheduledSession.status = "completed";
      bundle=await ensureTrajectory({
        tutorAssignmentId:input.tutorAssignmentId,
        tutorId:input.tutorId,
        studentId:input.studentId,
        bank,
      }, db);
    }
  }

  const completedBoundary = await previousCompletedSessionBoundary(
    bundle,
    bank,
    String(input.topic || "Sandbox practice"),
    db,
  );
  const requestedCurrentSession =
    Number(input.requestedSessionNumber || 0) ===
    bundle.trajectory.session_number;
  const hasActiveBoundScheduledLesson =
    Boolean(scheduledSession) &&
    ["confirmed", "ready", "live"].includes(
      String(scheduledSession?.status || "").trim().toLowerCase(),
    );
  if (
    completedBoundary &&
    !requestedCurrentSession &&
    !hasActiveBoundScheduledLesson
  ) {
    return {
      bankKey: bank.bankKey,
      bankVersion: bank.bankVersion,
      bankTitle: bank.title,
      sandboxStudent,
      trajectoryId: bundle.trajectory.id,
      sessionNumber: completedBoundary.completedSessionNumber,
      status: "session_complete" as const,
      prescribedPhase: bundle.truth.canonical_phase,
      prescribedStability: bundle.truth.canonical_stability,
      completedSession: completedBoundary,
      studentStateAuthoritative: false as const,
      evidenceScope: "sandbox" as const,
      readiness,
    };
  }
  if (String(scheduledSession.status || "") === "completed") {
    throw httpError(
      409,
      "This Sandbox lesson is already complete. Return to the Pod and start the next confirmed weekly lesson.",
    );
  }


  const planned = await planNextRep({
    bundle,
    bank,
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    scheduledSessionId: scheduledSession.id,
    readiness,
  }, db);

  if (planned.blockedByRoute) {
    return {
      bankKey: bank.bankKey,
      bankVersion: bank.bankVersion,
      bankTitle: bank.title,
      sandboxStudent,
      trajectoryId: bundle.trajectory.id,
      sessionNumber: bundle.trajectory.session_number,
      status: "targeted_rediagnosis_required" as const,
      prescribedPhase: bundle.truth.canonical_phase,
      prescribedStability: bundle.truth.canonical_stability,
      targetPhase: planned.targetPhase,
      studentStateAuthoritative: false as const,
      evidenceScope: "sandbox" as const,
      readiness,
    };
  }

  const preparationCaptureEnabled = process.env.RI_SANDBOX_PREPARATION_CAPTURE_V1 === "true";
  let preparationRecorded = false;
  if (preparationCaptureEnabled && planned.completedInSession === 0) {
    const saved = await db.query(
      `SELECT id FROM public.specialist_sandbox_preparation_events
        WHERE tutor_assignment_id=$1 AND tutor_id=$2 AND trajectory_id=$3
          AND student_id=$4 AND session_number=$5 AND topic_key=$6
          AND bank_version=$7 AND phase=$8 AND set_id=$9 AND event_form_id=$10
          AND condition_contract_sha256=$11
          AND problem_prepared=true AND conditions_reviewed=true AND evidence_plan_reviewed=true
        LIMIT 1`,
      [input.tutorAssignmentId,input.tutorId,bundle.trajectory.id,input.studentId,
       bundle.trajectory.session_number,sandboxTopicKey(input.topic),bank.bankVersion,
       planned.phase,planned.position.set.setId,planned.eventFormId,
       createHash("sha256").update(JSON.stringify(planned.position.set.constraints)).digest("hex")],
    );
    preparationRecorded = !!saved.rows[0];
  }
  return {
    bankKey: bank.bankKey,
    bankVersion: bank.bankVersion,
    bankTitle: bank.title,
    sandboxStudent,
    trajectoryId: bundle.trajectory.id,
    sessionNumber: bundle.trajectory.session_number,
    status: "rep_ready" as const,
    preparationCaptureEnabled,
    preparationRecorded,
    prescribedPhase: planned.phase,
    prescribedStability: bundle.truth.canonical_stability,
    sessionProgress: {
      completedReps: planned.completedInSession,
      totalReps: planned.totalRepsInSession,
    },
    eventSequence: planned.eventSequence,
    eventFormId: planned.eventFormId,
    rep: {
      setId: planned.position.set.setId,
      setName: planned.position.set.setName,
      setPurpose: planned.position.set.purpose,
      setIndex: planned.setIndex,
      setCount: planned.setCount,
      repCount: planned.position.set.reps,
      constraints: { ...planned.position.set.constraints },
      repNumber: planned.position.repNumber,
      // Do not reveal the next simulated behavior before the Specialist
      // has completed the recorded pre-session operating plan.
      studentBehavior: preparationCaptureEnabled &&
        planned.completedInSession === 0 && !preparationRecorded
          ? ""
          : sandboxVisibleTrainingBehavior({behavior:planned.selected.studentBehavior,tags:bundle.truth.continuity_tags,
              seed:bundle.truth.trajectory_seed,trajectoryId:bundle.trajectory.id,sessionNumber:bundle.trajectory.session_number,
              eventSequence:planned.eventSequence,phase:planned.phase,setId:planned.position.set.setId}),
      fields: projectRepFields(
        planned.phase,
        planned.position.set,
        planned.position.repNumber,
      ),
      interventionOptions: TRAINING_INTERVENTION_OPTIONS,
      prerequisiteSentinel: (() => {
        const definition = getTrainingPrerequisiteSentinelDefinition(planned.phase);
        return definition
          ? {
              targetPhase: definition.targetPhase,
              evidenceQuestion: definition.evidenceQuestion,
              specialistInstruction: definition.specialistInstruction,
              simulatedFollowUp: renderSandboxPrerequisiteFollowUp(
                planned.phase,
                planned.selected.canonicalPrerequisiteSentinel,
              ),
              options: [
                { id: "held", label: definition.heldLabel },
                { id: "contradicted", label: definition.contradictedLabel },
                { id: "not_observed", label: "Prerequisite could not be observed cleanly" },
                { id: "confounded", label: "Prerequisite check was confounded" },
              ],
            }
          : null;
      })(),
      inheritedRescueSignal:
        planned.phase === "Time Pressure Stability"
          ? {
              evidenceQuestion:
                "Did the student seek rescue or correctness confirmation during this timed no-support opportunity?",
              options: TRAINING_INHERITED_RESCUE_SIGNAL_OPTIONS,
            }
          : null,
    },
    studentStateAuthoritative: false as const,
    evidenceScope: "sandbox" as const,
    readiness,
  };
}

/**
 * The existing Map pre-session flow consumes this read-only prescription.
 * Never return simulated behavior, hidden observations or canonical answers.
 */
export async function getSandboxSessionPreparationPreview(input: {
  tutorAssignmentId: string; tutorId: string; studentId: string;
  scheduledSessionId: string; topic: string;
}) {
  if (process.env.RI_SANDBOX_PREPARATION_CAPTURE_V1 !== "true") {
    return { captureActive: false as const, status: "inactive" as const };
  }
  const form = await prepareSandboxEnvironment(input);
  if (form.status !== "rep_ready" || !form.rep) {
    return { captureActive: true as const, status: form.status, preparationRequired: false as const };
  }
  const schema = getDrillSchemaDefinitionByVersion(
    "training", form.prescribedPhase,
    trainingSchemaVersionForSandboxBank(form.bankVersion),
  );
  if (!schema) throw httpError(503, "No matching approved preparation schema for this Sandbox phase.");
  return {
    captureActive: true as const,
    status: "rep_ready" as const,
    prescribedPhase: form.prescribedPhase,
    planFingerprint: sandboxPreparationFingerprint({
      trajectoryId: form.trajectoryId,
      sessionNumber: form.sessionNumber,
      bankVersion: form.bankVersion,
      eventFormId: form.eventFormId,
      prescribedPhase: form.prescribedPhase,
      setId: form.rep.setId,
      constraints: form.rep.constraints,
    }),
    preparationRecorded: form.preparationRecorded === true,
    completedReps: form.sessionProgress.completedReps,
    sessionNumber: form.sessionNumber,
    sets: schema.sets.map(set => ({
      setId: set.setId, setName: set.setName, reps: set.reps,
      modelingOnly: set.modelingOnly === true,
      constraints: { ...set.constraints },
    })),
    // Only the prescribed conditions and count. No student behavior, hidden
    // progression state, canonical answer, outcome or future profile.
  };
}

/**
 * First-rep preparation is explicitly submitted BEFORE delivery. Its receipt
 * does not qualify on its own: the evidence adapter requires the matching
 * later first rep, preserved conditions and private canonical alignment.
 */
export async function recordSandboxPreparation(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  scheduledSessionId: string;
  topic: string;
  attestedPhase: string;
  planFingerprint: string;
  problemPrepared: boolean;
  conditionsReviewed: boolean;
  evidencePlanReviewed: boolean;
}) {
  if (process.env.RI_SANDBOX_PREPARATION_CAPTURE_V1 !== "true") {
    // Legacy/Production Sandbox remains usable while Proof capture is dormant.
    return { recorded: false as const, captureInactive: true as const, evidenceScope: "sandbox" as const };
  }
  if (!input.problemPrepared || !input.conditionsReviewed || !input.evidencePlanReviewed) {
    throw httpError(400, "All three pre-session preparation confirmations are required.");
  }
  const form = await prepareSandboxEnvironment({
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    studentId: input.studentId,
    scheduledSessionId: input.scheduledSessionId,
    topic: input.topic,
  });
  if (form.status !== "rep_ready" || form.sessionProgress?.completedReps !== 0 ||
      !form.rep || form.rep.repNumber !== 1 ||
      !form.eventFormId || !form.trajectoryId ||
      form.prescribedPhase !== input.attestedPhase ||
      !sandboxTopicKey(input.topic)) {
    throw httpError(409, "Pre-session preparation does not match the current unstarted Sandbox lesson.");
  }
  const actualFingerprint = sandboxPreparationFingerprint({
    trajectoryId: form.trajectoryId,
    sessionNumber: form.sessionNumber,
    bankVersion: form.bankVersion,
    eventFormId: form.eventFormId,
    prescribedPhase: form.prescribedPhase,
    setId: form.rep.setId,
    constraints: form.rep.constraints,
  });
  if (actualFingerprint !== input.planFingerprint) {
    throw httpError(409, "The Sandbox preparation plan changed. Review the current prescribed sets in Map again.");
  }
  return withSandboxRepTransaction(pool, async (db) => {
    const bank = await loadActiveEnvironmentBank(form.bankKey, db);
    if (!bank || bank.bankVersion !== form.bankVersion) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "Review the current Sandbox preparation plan in Map again.");
    }
    const bundle = await ensureTrajectory({ ...input, bank }, db);
    const booking = await loadSandboxScheduledTrainingSession(input, db);
    if (bundle.trajectory.id !== form.trajectoryId ||
        sandboxTopicKey(bundle.trajectory.active_topic_key) !== sandboxTopicKey(input.topic)) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "Review the current Sandbox preparation plan in Map again.");
    }
    const plan = await planNextRep({ ...input, bundle, bank, scheduledSessionId: booking.id }, db);
    if (plan.blockedByRoute || plan.eventFormId !== form.eventFormId) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "Review the current Sandbox preparation plan in Map again.");
    }
    const contractHash = createHash("sha256")
      .update(JSON.stringify(plan.position.set.constraints)).digest("hex");
    // Every identity and condition is resolved from the verified server-side
    // Sandbox environment, never declared by the browser's prep checkbox.
    const values = [input.tutorAssignmentId,input.tutorId,form.trajectoryId,input.studentId,
      form.sessionNumber,sandboxTopicKey(input.topic),form.bankVersion,
      form.prescribedPhase,form.rep.setId,form.eventFormId,contractHash];
    const saved = await db.query(
      `INSERT INTO public.specialist_sandbox_preparation_events
        (tutor_assignment_id,tutor_id,trajectory_id,student_id,session_number,
         topic_key,bank_version,phase,set_id,event_form_id,condition_contract_sha256,
         problem_prepared,conditions_reviewed,evidence_plan_reviewed)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,true,true)
        ON CONFLICT (trajectory_id,session_number,topic_key,event_form_id,condition_contract_sha256) DO NOTHING RETURNING id`,
      values,
    );
    if (!saved.rows[0]) {
      const replay = await db.query(
        `SELECT id FROM public.specialist_sandbox_preparation_events WHERE
         tutor_assignment_id=$1 AND tutor_id=$2 AND trajectory_id=$3 AND student_id=$4
         AND session_number=$5 AND topic_key=$6 AND bank_version=$7
         AND phase=$8 AND set_id=$9 AND event_form_id=$10 AND condition_contract_sha256=$11
         AND problem_prepared=true AND conditions_reviewed=true AND evidence_plan_reviewed=true LIMIT 1`,
        values,
      );
      if (!replay.rows[0]) throw httpError(409, "The earlier pre-session plan differs; preserve it for TD evidence review.");
    }
    return { recorded: true as const, evidenceScope: "sandbox" as const };
  });
}

async function insertCapabilityOccurrences(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  trajectoryId: string;
  sourceType: "turn" | "session";
  sourceId: string;
  occurrences: SandboxCapabilityOccurrence[];
}, db: SandboxRepDb) {
  for (const occurrence of input.occurrences) {
    await db.query(
      `INSERT INTO specialist_sandbox_capability_evidence (
         trajectory_id, tutor_assignment_id, tutor_id, student_id, capability_id,
         evidence_class, source_type, source_id, phase, set_id, rep_number,
         sequence_number, session_number, reason,
         student_state_authoritative, evidence_scope
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,false,'sandbox')
       ON CONFLICT DO NOTHING`,
      [
        input.trajectoryId,
        input.tutorAssignmentId,
        input.tutorId,
        input.studentId,
        occurrence.layer,
        occurrence.evidenceClass,
        input.sourceType,
        input.sourceId,
        occurrence.phase,
        occurrence.setId,
        occurrence.repNumber,
        occurrence.sequenceNumber,
        occurrence.sessionNumber,
        occurrence.reason,
      ],
    );
  }
}

async function loadSessionTurns(
  bundle: SandboxTrajectoryBundle,
  sessionNumber: number,
  db: SandboxRepDb = pool,
): Promise<SandboxCompletedTurn[]> {
  const result = await db.query(
    `SELECT e.event_sequence, e.session_number, e.phase, e.set_id, e.rep_number,
            e.student_behavior, e.specialist_submission, e.condition_kept,
            truth.outcome_key, truth.outcome_version, truth.canonical_observations,
            truth.canonical_prerequisite_sentinel, truth.canonical_inherited_rescue_signal,
            truth.trajectory_class, truth.actual_intervention_event
       FROM specialist_sandbox_rep_events e
       JOIN private.specialist_sandbox_rep_event_truth truth
         ON truth.event_id = e.id
      WHERE e.trajectory_id = $1
        AND e.session_number = $2
      ORDER BY e.event_sequence ASC`,
    [bundle.trajectory.id, sessionNumber],
  );

  return result.rows.map((row) => {
    const submission = (
      typeof row.specialist_submission === "string"
        ? JSON.parse(row.specialist_submission)
        : row.specialist_submission
    ) as SandboxRepSubmission;
    const canonicalObservations =
      typeof row.canonical_observations === "string"
        ? JSON.parse(row.canonical_observations)
        : row.canonical_observations;

    return {
      sequenceNumber: Number(row.event_sequence),
      sessionNumber: Number(row.session_number),
      phase: String(row.phase) as TopicPhase,
      setId: String(row.set_id),
      repNumber: Number(row.rep_number),
      outcome: {
        key: String(row.outcome_key),
        version: Number(row.outcome_version),
        phase: String(row.phase) as TopicPhase,
        setId: String(row.set_id),
        repNumber: Number(row.rep_number),
        studentBehavior: String(row.student_behavior),
        canonicalObservations,
        canonicalPrerequisiteSentinel: row.canonical_prerequisite_sentinel || undefined,
        canonicalInheritedRescueSignal: row.canonical_inherited_rescue_signal || undefined,
        trajectoryClass: String(row.trajectory_class) as SandboxTrajectoryClass,
        weight: 1,
      },
      actualInterventionEvent: String(row.actual_intervention_event) as TrainingInterventionEvent,
      recordedInterventionEvent: submission.interventionEvent,
      conditionConformed: row.condition_kept === null ? null : Boolean(row.condition_kept),
      specialistObservations: submission.observations,
      specialistPrerequisiteSentinel: submission.prerequisiteSentinel,
      specialistInheritedRescueSignal: submission.inheritedRescueSignal,
    };
  });
}

async function loadCurrentSessionTurns(bundle: SandboxTrajectoryBundle, db: SandboxRepDb) {
  return loadSessionTurns(bundle, bundle.trajectory.session_number, db);
}

function sessionHasBreakdownRecovery(turns: SandboxCompletedTurn[]) {
  const ordered = [...turns].sort((a, b) => a.sequenceNumber - b.sequenceNumber);
  const firstBreakdown = ordered.findIndex((turn) => turn.outcome.trajectoryClass === "breakdown");
  return firstBreakdown >= 0 && ordered
    .slice(firstBreakdown + 1)
    .some((turn) => turn.outcome.trajectoryClass === "supported");
}

type SandboxRecordedSessionCompletion = {
  sessionAuthority: {
    specialist: ReturnType<typeof evaluateSandboxCompletedSession>["specialistRoute"];
    authorityAligned: boolean;
    stateTrackAligned: boolean;
  };
  responseSnapshot: ResponseSnapshotV1;
  completedScheduledSession: Awaited<ReturnType<typeof completeSandboxScheduledTrainingSession>>;
};

/**
 * Recover an accepted complete set of Sandbox rep events without inventing a
 * turn. A final-rep failure must not strand a synthetic student's session.
 * The caller holds the trajectory and booking locks for the whole transaction.
 */
async function finalizeSandboxRecordedSession(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  scheduledSessionId?: string | null;
  topic?: string | null;
  phase: TopicPhase;
  completedAt: string;
  bank: SandboxEnvironmentBank;
  bundle: SandboxTrajectoryBundle;
}, db: SandboxRepDb): Promise<SandboxRecordedSessionCompletion> {
  const { bundle, bank } = input;
  const turns = await loadCurrentSessionTurns(bundle, db);
  if (turns.length !== flattenedRepPlan(input.phase).length) {
    throw httpError(409, "Sandbox session cannot be finalized until every rep has recorded canonical evidence.");
  }
  const existing = await db.query(
    "SELECT id FROM public.specialist_sandbox_session_evaluations WHERE trajectory_id=$1 AND session_number=$2 LIMIT 1",
    [bundle.trajectory.id, bundle.trajectory.session_number],
  );
  if (existing.rows.length) {
    throw httpError(409, "Sandbox session evaluation already exists; reconcile its state before retrying.");
  }

  const priorSessionCountResult = await db.query(
    `SELECT COUNT(*)::int AS count
       FROM specialist_sandbox_session_evaluations
      WHERE trajectory_id = $1 AND topic_key = $2`,
    [bundle.trajectory.id, sandboxTopicKey(bundle.trajectory.active_topic_key)],
  );
  const priorCompletedSessions = Number(priorSessionCountResult.rows[0]?.count || 0);
  const evaluation = evaluateSandboxCompletedSession({
    phase: input.phase,
    canonicalPreviousStability: bundle.truth.canonical_stability,
    specialistPreviousStability: bundle.trajectory.specialist_stability,
    canonicalPreviousProgressionAuthority: bundle.truth.canonical_progression_authority,
    specialistPreviousProgressionAuthority: bundle.trajectory.specialist_progression_authority,
    turns,
    priorCompletedSessions,
    priorTracksDiverged: bundle.truth.prior_tracks_diverged,
  });

  // Repeatability eligibility is a real longitudinal state change even
  // when the student's capability stability remains High.
  const stateChangeObserved =
    evaluation.canonicalNext.phase !== bundle.truth.canonical_phase ||
    evaluation.canonicalNext.stability !== bundle.truth.canonical_stability ||
    evaluation.canonicalNext.progressionAuthority !== bundle.truth.canonical_progression_authority;
  const breakdownRecoveryObserved = sessionHasBreakdownRecovery(turns);

  const sessionInsert = await db.query(
    `INSERT INTO specialist_sandbox_session_evaluations (
       trajectory_id, tutor_assignment_id, tutor_id, student_id, session_number,
       phase, specialist_authority, authority_aligned, state_track_aligned,
       state_change_observed, student_breakdown_recovery_observed,
       student_state_authoritative, evidence_scope, topic_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,false,'sandbox',$12)
     RETURNING id`,
    [
      bundle.trajectory.id,
      input.tutorAssignmentId,
      input.tutorId,
      bundle.trajectory.student_id,
      bundle.trajectory.session_number,
      input.phase,
      JSON.stringify({ ...evaluation.specialistRoute, snapshotBefore: {
        topicKey: sandboxTopicKey(bundle.trajectory.active_topic_key),
        phase: bundle.trajectory.specialist_phase,
        stability: bundle.trajectory.specialist_stability,
      } }),
      evaluation.systemOutcomeMatched,
      evaluation.systemOutcomeMatched,
      stateChangeObserved,
      breakdownRecoveryObserved,
      sandboxTopicKey(bundle.trajectory.active_topic_key),
    ],
  );
  const sessionId = String(sessionInsert.rows[0]?.id || "");
  // A clean, complete three-rep independent-execution set is the native
  // source for pressure timing. Historical reps without the visible duration
  // marker are never backfilled, and an invalid/assisted rep cannot qualify.
  if(input.phase==="Structured Execution"&&evaluation.systemOutcomeMatched&&bundle.truth.continuity_tags.includes(SANDBOX_VISIBLE_TRAINING_TIMING_V1)&&bundle.trajectory.active_topic_key){
    const baseline=await db.query(`SELECT r.id,r.rep_number,r.completed_at,r.student_behavior,r.condition_kept,r.observation_exact,r.evidence_exact,
        truth.actual_intervention_event,truth.canonical_observations
        FROM public.specialist_sandbox_rep_events r
        JOIN private.specialist_sandbox_rep_event_truth truth ON truth.event_id=r.id
        WHERE r.trajectory_id=$1 AND r.session_number=$2 AND r.topic_key=$3
          AND r.phase='Structured Execution' AND r.set_id='structured_execution.independent_execution'
        ORDER BY r.rep_number`,[bundle.trajectory.id,bundle.trajectory.session_number,bundle.trajectory.active_topic_key]);
    const contract=deriveSandboxVisibleTrainingTimer({
      trajectoryId:bundle.trajectory.id,sessionNumber:bundle.trajectory.session_number,studentId:bundle.trajectory.student_id,
      topic:bundle.trajectory.active_topic_key,reps:baseline.rows.map(r=>({id:String(r.id),repNumber:Number(r.rep_number),
       completedAt:new Date(r.completed_at).toISOString(),behavior:String(r.student_behavior),conditionKept:r.condition_kept===true,
       observationExact:r.observation_exact===true,evidenceExact:r.evidence_exact===true,intervention:String(r.actual_intervention_event),
       canonicalObservations:typeof r.canonical_observations==="string"?JSON.parse(r.canonical_observations):r.canonical_observations})),
    });
    if(contract)await persistTpsTimerContractDirect({queryClient:db,contract,tutorId:input.tutorId});
  }
  const responseSnapshot = buildSandboxResponseSnapshot({
    sourceDrillId: sessionId,
    topic: String(input.topic || "Sandbox practice"),
    phase: input.phase,
    bankVersion: bank.bankVersion,
    turns,
    phaseBefore: bundle.trajectory.specialist_phase,
    stabilityBefore: bundle.trajectory.specialist_stability,
    authority: evaluation.specialistRoute,
  });
  const completedScheduledSession = await completeSandboxScheduledTrainingSession({
    scheduledSessionId: input.scheduledSessionId,
    tutorId: input.tutorId,
    studentId: input.studentId,
    trajectoryId: bundle.trajectory.id,
    sandboxSessionNumber: bundle.trajectory.session_number,
  }, db);

  await db.query(
    `INSERT INTO private.specialist_sandbox_session_truth (
       session_evaluation_id, canonical_authority
     ) VALUES ($1,$2::jsonb)`,
    [sessionId, JSON.stringify(evaluation.canonicalRoute)],
  );

  await insertCapabilityOccurrences({
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    studentId: bundle.trajectory.student_id,
    trajectoryId: bundle.trajectory.id,
    sourceType: "session",
    sourceId: sessionId,
    occurrences: evaluation.capabilityEvidence,
  }, db);

  await Promise.all([
    db.query(
      `UPDATE specialist_sandbox_trajectories
          SET specialist_phase = $2,
              specialist_stability = $3,
              specialist_progression_authority = $7,
              specialist_route = $4,
              specialist_targeted_rediagnosis_phase = $5,
              divergence_active = $6,
              session_number = session_number + 1,
              updated_at = now()
        WHERE id = $1`,
      [
        bundle.trajectory.id,
        evaluation.specialistRoute.nextPhase,
        evaluation.specialistRoute.nextCapabilityStability,
        evaluation.specialistRoute.route,
        evaluation.specialistRoute.targetPhase,
        !evaluation.systemOutcomeMatched,
        evaluation.specialistRoute.nextProgressionAuthority,
      ],
    ),
    db.query(
      `UPDATE private.specialist_sandbox_trajectory_truth
          SET canonical_phase = $2,
              canonical_stability = $3,
              canonical_progression_authority = $7,
              canonical_route = $4,
              canonical_targeted_rediagnosis_phase = $5,
              prior_tracks_diverged = $6,
              updated_at = now()
        WHERE trajectory_id = $1`,
      [
        bundle.trajectory.id,
        evaluation.canonicalRoute.nextPhase,
        evaluation.canonicalRoute.nextCapabilityStability,
        evaluation.canonicalRoute.route,
        evaluation.canonicalRoute.targetPhase,
        !evaluation.systemOutcomeMatched,
        evaluation.canonicalRoute.nextProgressionAuthority,
      ],
    ),
  ]);

  await persistSandboxStudentTopicState({
    studentId: bundle.trajectory.student_id,
    topic: String(input.topic || "Sandbox practice"),
    phase: evaluation.specialistRoute.nextPhase,
    stability: evaluation.specialistRoute.nextCapabilityStability,
    progressionAuthority: evaluation.specialistRoute.nextProgressionAuthority,
    sessionEvaluationId: sessionId,
    observedAt: String(input.completedAt || new Date().toISOString()),
    reason: evaluation.specialistRoute.reason,
    route: evaluation.specialistRoute.route,
    targetedRediagnosisPhase: evaluation.specialistRoute.targetPhase,
  }, db);

  const sessionAuthority = {
    specialist: evaluation.specialistRoute,
    authorityAligned: evaluation.systemOutcomeMatched,
    stateTrackAligned: evaluation.systemOutcomeMatched,
  };

  if (!completedScheduledSession) {
    throw new Error("Sandbox completed session failed to resolve its booking.");
  }
  return { sessionAuthority, responseSnapshot, completedScheduledSession };
}

type SandboxRepInput = {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  bankVersion: number;
  trajectoryId: string;
  eventSequence: number;
  eventFormId: string;
  scheduledSessionId?: string | null;
  topic?: string | null;
  submission: SandboxRepSubmission;
};

async function recordSandboxEnvironmentRep(
  input: SandboxRepInput,
  bank: SandboxEnvironmentBank,
  bundle: SandboxTrajectoryBundle,
  db: SandboxRepDb,
) {
  const planned = await planNextRep({
    bundle,
    bank,
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    scheduledSessionId: String(input.scheduledSessionId).trim(),
  }, db);
  if (planned.blockedByRoute) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "Sandbox Training is paused because targeted re-diagnosis is required.");
  }
  if (
    input.eventSequence !== planned.eventSequence ||
    input.eventFormId !== planned.eventFormId
  ) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox rep changed. Review the current rep before recording evidence.");
  }
  if (process.env.RI_SANDBOX_PREPARATION_CAPTURE_V1 === "true" &&
      planned.completedInSession === 0) {
    const prepared = await db.query(
      `SELECT id FROM public.specialist_sandbox_preparation_events WHERE
       tutor_assignment_id=$1 AND tutor_id=$2 AND trajectory_id=$3 AND student_id=$4
       AND session_number=$5 AND topic_key=$6 AND bank_version=$7
       AND phase=$8 AND set_id=$9 AND event_form_id=$10
       AND condition_contract_sha256=$11
       AND problem_prepared=true AND conditions_reviewed=true AND evidence_plan_reviewed=true
       LIMIT 1`,
      [input.tutorAssignmentId,input.tutorId,bundle.trajectory.id,input.studentId,
       bundle.trajectory.session_number,sandboxTopicKey(input.topic),bank.bankVersion,
       planned.phase,planned.position.set.setId,planned.eventFormId,
       createHash("sha256").update(JSON.stringify(planned.position.set.constraints)).digest("hex")],
    );
    if (!prepared.rows[0]) {
      throw httpError(409, "Confirm the prescribed pre-session plan before the first Sandbox rep.");
    }
  }
  if (!TRAINING_INTERVENTION_OPTIONS.some((option) => option.id === input.submission.interventionEvent)) {
    throw httpError(400, "Sandbox rep has an invalid Specialist intervention event.");
  }

  const fields = projectRepFields(
    planned.phase,
    planned.position.set,
    planned.position.repNumber,
  );
  for (const field of fields) {
    const submitted = input.submission.observations[field.fieldKey];
    if (!submitted?.optionId || !field.options.some((option) => option.optionId === submitted.optionId)) {
      throw httpError(400, `Sandbox rep is missing a valid ${field.fieldKey} observation.`);
    }
  }

  const requiresSentinel = sandboxRequiresPrerequisiteSentinel(fields, input.submission.observations);
  if (requiresSentinel && !input.submission.prerequisiteSentinel) {
    throw httpError(400, "Record the required prerequisite check before confirming this rep.");
  }
  if (!requiresSentinel && input.submission.prerequisiteSentinel) {
    throw httpError(400, "A prerequisite result cannot be submitted without an observed current-phase breakdown.");
  }
  if (planned.phase === "Time Pressure Stability" && !input.submission.inheritedRescueSignal) {
    throw httpError(400, "Record the inherited rescue signal for this timed rep.");
  }

  const turn: SandboxCompletedTurn = {
    sequenceNumber: planned.eventSequence,
    sessionNumber: bundle.trajectory.session_number,
    phase: planned.phase,
    setId: planned.position.set.setId,
    repNumber: planned.position.repNumber,
    outcome: planned.selected,
    actualInterventionEvent: input.submission.interventionEvent,
    recordedInterventionEvent: input.submission.interventionEvent,
    conditionConformed: interventionPreservesCondition(
      planned.position.set.constraints,
      input.submission.interventionEvent,
    ),
    specialistObservations: input.submission.observations,
    specialistPrerequisiteSentinel: input.submission.prerequisiteSentinel,
    specialistInheritedRescueSignal: input.submission.inheritedRescueSignal,
  };
  const comparison = compareSandboxTurn(turn);

  const inserted = await db.query(
    `INSERT INTO specialist_sandbox_rep_events (
       trajectory_id, tutor_assignment_id, tutor_id, student_id, event_sequence,
       session_number, phase, set_id, rep_number, outcome_ref, student_behavior,
       selection_seed_digest, specialist_submission, condition_kept,
       total_observations, matching_observations, matching_evidence_statuses,
       observation_exact, evidence_exact,
       student_state_authoritative, evidence_scope, topic_key
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13::jsonb,$14,$15,$16,$17,$18,$19,false,'sandbox',$20)
     RETURNING id, completed_at`,
    [
      bundle.trajectory.id,
      input.tutorAssignmentId,
      input.tutorId,
      bundle.trajectory.student_id,
      planned.eventSequence,
      bundle.trajectory.session_number,
      planned.phase,
      planned.position.set.setId,
      planned.position.repNumber,
      planned.selectedRecord.publicRef,
      sandboxVisibleTrainingBehavior({behavior:planned.selected.studentBehavior,tags:bundle.truth.continuity_tags,
        seed:bundle.truth.trajectory_seed,trajectoryId:bundle.trajectory.id,sessionNumber:bundle.trajectory.session_number,
        eventSequence:planned.eventSequence,phase:planned.phase,setId:planned.position.set.setId}),
      digest(
        [
          bundle.truth.trajectory_seed,
          bundle.trajectory.session_number,
          planned.eventSequence,
          planned.selectedRecord.publicRef,
        ].join(":"),
      ),
      JSON.stringify(input.submission),
      turn.conditionConformed,
      comparison.totalObservations,
      comparison.matchingOptions,
      comparison.matchingEvidenceStatuses,
      comparison.observationExact,
      comparison.evidenceExact,
      sandboxTopicKey(bundle.trajectory.active_topic_key),
    ],
  );
  const eventId = String(inserted.rows[0].id);
  const completedAt = new Date(inserted.rows[0].completed_at).toISOString();

  await db.query(
    `INSERT INTO private.specialist_sandbox_rep_event_truth (
       event_id, bank_key, bank_version, outcome_ref, outcome_key, outcome_version,
       canonical_observations, canonical_prerequisite_sentinel,
       canonical_inherited_rescue_signal, trajectory_class, actual_intervention_event, prescription_form_id
     ) VALUES ($1,$2,$3,$4,$5,$6,$7::jsonb,$8,$9,$10,$11,$12)`,
    [
      eventId,
      bank.bankKey,
      bank.bankVersion,
      planned.selectedRecord.publicRef,
      planned.selected.key,
      planned.selected.version,
      JSON.stringify(planned.selected.canonicalObservations),
      planned.selected.canonicalPrerequisiteSentinel || null,
      planned.selected.canonicalInheritedRescueSignal || null,
      planned.selected.trajectoryClass,
      input.submission.interventionEvent,
      input.eventFormId,
    ],
  );

  await insertCapabilityOccurrences({
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    studentId: bundle.trajectory.student_id,
    trajectoryId: bundle.trajectory.id,
    sourceType: "turn",
    sourceId: eventId,
    occurrences: comparison.capabilityEvidence,
  }, db);

  const continuity = nextSandboxContinuityState({
    currentTags: bundle.truth.continuity_tags,
    outcome: planned.selected,
  });
  continuity.continuityTags = advanceSandboxDevelopment({
    tags: continuity.continuityTags,
    topic: sandboxTopicKey(bundle.trajectory.active_topic_key),
    phase: planned.phase,
    conditionKept: turn.conditionConformed === true,
    lessonCompleted: planned.completedInSession + 1 === planned.totalRepsInSession,
  });
  const recentOutcomeKeys = [
    ...bundle.truth.recent_outcome_keys,
    planned.selected.key,
  ].slice(-3);

  await Promise.all([
    db.query(
      `UPDATE specialist_sandbox_trajectories
          SET completed_rep_count = completed_rep_count + 1,
              updated_at = now()
        WHERE id = $1`,
      [bundle.trajectory.id],
    ),
    db.query(
      `UPDATE private.specialist_sandbox_trajectory_truth
          SET previous_trajectory_class = $2,
              continuity_tags = $3::jsonb,
              recent_outcome_keys = $4::jsonb,
              updated_at = now()
        WHERE trajectory_id = $1`,
      [
        bundle.trajectory.id,
        continuity.trajectoryClass,
        JSON.stringify(continuity.continuityTags),
        JSON.stringify(recentOutcomeKeys),
      ],
    ),
  ]);

  const sessionCompleted = planned.completedInSession + 1 === planned.totalRepsInSession;
  const finalization = sessionCompleted
    ? await finalizeSandboxRecordedSession({
        tutorAssignmentId: input.tutorAssignmentId,
        tutorId: input.tutorId,
        studentId: input.studentId,
        scheduledSessionId: input.scheduledSessionId,
        topic: input.topic,
        phase: planned.phase,
        completedAt,
        bank,
        bundle,
      }, db)
    : null;
  const sessionAuthority = finalization?.sessionAuthority || null;
  const responseSnapshot = finalization?.responseSnapshot || null;
  const completedScheduledSession = finalization?.completedScheduledSession || null;

  return {
    studentId: bundle.trajectory.student_id,
    eventId,
    completedAt,
    eventSequence: planned.eventSequence,
    sessionNumber: bundle.trajectory.session_number,
    phase: planned.phase,
    setId: planned.position.set.setId,
    repNumber: planned.position.repNumber,
    matchingObservations: comparison.matchingOptions,
    totalObservations: comparison.totalObservations,
    observationExact: comparison.observationExact,
    evidenceExact: comparison.evidenceExact,
    conditionKept: turn.conditionConformed,
    sessionCompleted,
    sessionAuthority,
    responseSnapshot,
    completedScheduledSession,
    studentStateAuthoritative: false as const,
    evidenceScope: "sandbox" as const,
  };
}

type SandboxRepReceipt = Awaited<ReturnType<typeof recordSandboxEnvironmentRep>>;

export async function submitSandboxEnvironmentRep(input: SandboxRepInput) {
  await assertSandboxAccess(input);
  const scheduledSessionId = String(input.scheduledSessionId || "").trim();
  const topicKey = sandboxTopicKey(input.topic);
  const submissionFingerprint = sandboxRepFingerprint(input.submission);

  const { receipt, replayed, canLoadRunner } = await withSandboxRepTransaction(pool, async (db) => {
    const bank = await loadActiveEnvironmentBank(DEFAULT_SANDBOX_ENVIRONMENT_BANK_KEY, db);
    if (!bank || bank.bankVersion !== input.bankVersion) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox bank changed. Reload the current rep.");
    }
    const bundle = await ensureTrajectory({ ...input, bank }, db);
    if (bundle.trajectory.id !== input.trajectoryId || !topicKey) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox trajectory changed. Reload the current rep.");
    }
    const booking = await loadSandboxScheduledTrainingSession({ ...input, allowCompleted: true }, db);

    const previous = await db.query<{ submission_fingerprint: string; receipt: SandboxRepReceipt }>(
      `SELECT submission_fingerprint, receipt
         FROM private.specialist_sandbox_rep_prescriptions
        WHERE form_id = $1 AND trajectory_id = $2 AND scheduled_session_id = $3
          AND topic_key = $4 AND event_sequence = $5 AND receipt IS NOT NULL`,
      [input.eventFormId, input.trajectoryId, scheduledSessionId, topicKey, input.eventSequence],
    );
    const consumed = previous.rows[0];
    if (consumed) {
      if (consumed.submission_fingerprint !== submissionFingerprint) {
        throw sandboxRepConflict("SANDBOX_REP_ALREADY_RECORDED", "This rep was already recorded. Its saved evidence cannot be changed here.");
      }
      return {
        receipt: consumed.receipt,
        replayed: true,
        canLoadRunner: topicKey === sandboxTopicKey(bundle.trajectory.active_topic_key) &&
          input.eventSequence === bundle.trajectory.completed_rep_count,
      };
    }

    if (booking.status === "completed" ||
        topicKey !== sandboxTopicKey(bundle.trajectory.active_topic_key) ||
        input.eventSequence !== bundle.trajectory.completed_rep_count + 1) {
      throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox rep changed. Review the current rep before recording evidence.");
    }

    const receipt = await recordSandboxEnvironmentRep(input, bank, bundle, db);
    const saved = await db.query(
      `UPDATE private.specialist_sandbox_rep_prescriptions
          SET submission_fingerprint = $2, receipt = $3::jsonb
        WHERE form_id = $1 AND receipt IS NULL`,
      [input.eventFormId, submissionFingerprint, JSON.stringify(receipt)],
    );
    if (saved.rowCount !== 1) throw new Error("Sandbox rep receipt could not be stored.");
    return { receipt, replayed: false, canLoadRunner: true };
  });

  // Loading the next form can fail independently of an already committed rep.
  let nextEnvironment: Awaited<ReturnType<typeof prepareSandboxEnvironment>> | null = null;
  if (canLoadRunner) {
    try {
      nextEnvironment = await prepareSandboxEnvironment({
        ...input, scheduledSessionId, requestedSessionNumber: null, resumeOnly: true,
      });
    } catch (error) {
      console.warn("[sandbox-rep] next form unavailable after commit", {
        eventId: receipt.eventId, status: Number((error as { status?: number })?.status || 500),
      });
    }
  }
  return { ...receipt, replayed, nextEnvironment, readiness: nextEnvironment?.readiness ?? null };
}

export async function initializeSandboxNativeEvidenceTrajectory(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
}) {
  await assertSandboxAccess(input);
  const bank = await loadActiveEnvironmentBank();
  if (!bank) throw httpError(404, "No active stateful Sandbox environment bank is available.");
  // Native Diagnosis can be the first operating surface a new student opens.
  // Create only its ordinary trajectory; no response or score is recorded.
  const bundle = await ensureTrajectory({ ...input, bank });
  return bundle.trajectory.id;
}

export async function getSandboxEnvironmentHistory(input: {
  tutorAssignmentId: string;
  tutorId: string;
  studentId: string;
  bankVersion?: number;
}) {
  const sandboxStudent = await assertSandboxAccess(input);
  const bank = input.bankVersion == null
    ? await loadActiveEnvironmentBank()
    : await loadEnvironmentBankVersion(DEFAULT_SANDBOX_ENVIRONMENT_BANK_KEY, input.bankVersion);
  if (!bank) throw httpError(404, "No active stateful Sandbox environment bank is available.");
  const bundle = await ensureTrajectory({
    tutorAssignmentId: input.tutorAssignmentId,
    tutorId: input.tutorId,
    studentId: input.studentId,
    bank,
  });
  const [events, sessions, readiness] = await Promise.all([
    pool.query(
      `SELECT id, event_sequence, session_number, phase, topic_key, set_id, rep_number,
              condition_kept, total_observations, matching_observations,
              matching_evidence_statuses, observation_exact, evidence_exact, completed_at
         FROM specialist_sandbox_rep_events
        WHERE trajectory_id = $1
        ORDER BY event_sequence DESC
        LIMIT 30`,
      [bundle.trajectory.id],
    ),
    pool.query(
      `SELECT id, session_number, phase, topic_key, authority_aligned, state_track_aligned,
              state_change_observed, student_breakdown_recovery_observed, completed_at
         FROM specialist_sandbox_session_evaluations
        WHERE trajectory_id = $1
        ORDER BY session_number DESC
        LIMIT 12`,
      [bundle.trajectory.id],
    ),
    readinessFor({
      tutorAssignmentId: input.tutorAssignmentId,
      tutorId: input.tutorId,
      bank,
    }),
  ]);

  return {
    sandboxStudent,
    trajectory: {
      id: bundle.trajectory.id,
      sessionNumber: bundle.trajectory.session_number,
      prescribedPhase: bundle.truth.canonical_phase,
      prescribedStability: bundle.truth.canonical_stability,
      activeTopicKey: bundle.trajectory.active_topic_key,
      divergenceActive: bundle.trajectory.divergence_active,
      route: bundle.truth.canonical_route,
      targetPhase: bundle.truth.canonical_targeted_rediagnosis_phase,
      completedRepCount: bundle.trajectory.completed_rep_count,
    },
    events: events.rows.map((row) => ({
      id: String(row.id),
      eventSequence: Number(row.event_sequence),
      sessionNumber: Number(row.session_number),
      phase: String(row.phase),
      topicKey: row.topic_key ? String(row.topic_key) : null,
      setId: String(row.set_id),
      repNumber: Number(row.rep_number),
      conditionKept: row.condition_kept === null ? null : Boolean(row.condition_kept),
      matchingObservations: Number(row.matching_observations),
      totalObservations: Number(row.total_observations),
      observationExact: row.observation_exact === null ? null : Boolean(row.observation_exact),
      evidenceExact: row.evidence_exact === null ? null : Boolean(row.evidence_exact),
      completedAt: row.completed_at,
    })),
    sessions: sessions.rows.map((row) => ({
      id: String(row.id),
      sessionNumber: Number(row.session_number),
      phase: String(row.phase),
      topicKey: row.topic_key ? String(row.topic_key) : null,
      authorityAligned: Boolean(row.authority_aligned),
      stateTrackAligned: Boolean(row.state_track_aligned),
      stateChangeObserved: Boolean(row.state_change_observed),
      breakdownRecoveryObserved: Boolean(row.student_breakdown_recovery_observed),
      completedAt: row.completed_at,
    })),
    readiness,
    studentStateAuthoritative: false as const,
    evidenceScope: "sandbox" as const,
  };
}
