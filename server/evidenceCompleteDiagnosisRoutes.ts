import type { Express, Request, Response } from "express";
import { diagnosisContinuationContext, diagnosisDecisionWithContext, diagnosisSessionKindForPendingRun, authorizeDiagnosisContinuation, bindDiagnosisOpportunitySession } from "./diagnosisContinuation";
import { isAuthenticated } from "./supabaseAuth";
import { isSandboxCrossModeCaptureEnabled } from "./sandboxCrossModeCapture";
import { storage, supabase } from "./storage";
import { pool } from "./db";
import { isEmergencyDbMode } from "./emergencyMode";
import { diagnosisScheduledSessionQuery } from "./diagnosisScheduledSessionQuery";
import { selectAuthoritativeSandboxCycle } from "./sandboxPackageCycle";
import {
  NEXT_ACTION_ENGINE,
  tryParsePhase,
  type TopicPhase,
} from "@shared/topicConditioningEngine";
import {
  DIAGNOSIS_PROBES,
  getDiagnosisProbeOpportunityPurpose,
  isDiagnosisBaselineTimingOpportunity,
  isDiagnosisTimedProbe,
  type DiagnosisDimensionId,
  type DiagnosisProbeResult,
} from "@shared/evidenceCompleteDiagnosis";
import {
  behaviorClassToLegacyLevel,
  getDiagnosisObservationOption,
} from "@shared/diagnosisObservationMatrix";
import {
  EVIDENCE_COMPLETE_DIAGNOSIS_DEFINITION_HASH,
  EVIDENCE_COMPLETE_DIAGNOSIS_SCHEMA_ID,
  EVIDENCE_COMPLETE_DIAGNOSIS_SCHEMA_VERSION,
  buildEvidenceCompleteDiagnosisLedgerRows,
  canonicalizeEvidenceJson,
  replayEvidenceCompleteDiagnosis,
  diagnosisReplayInheritedBaselineSeconds,
} from "@shared/evidenceCompleteDiagnosisSubmission";
import { deriveDiagnosisTpsTimerContract } from "@shared/tpsTimingRuntime";
import {
  normalizeResponseSymptoms,
  recommendStartingPhaseFromSymptoms,
} from "@shared/responseSymptomMapping";
import {
  loadLatestTpsTimerContract,
  loadTpsTimerContractById,
  persistTpsTimerContract,
  validateDiagnosisPassiveTimingAttemptLineage,
  type PersistedTpsTimerContract,
} from "./tpsTimingAuthority";

type DiagnosisSessionContainer =
  | "intro_session"
  | "scheduled_training_session"
  | "handover_session";
type DiagnosisActivityKind = "intro_diagnosis" | "targeted_rediagnosis";
type DiagnosisSessionKind = "intro" | "training" | "handover" | "sandbox_entry_diagnosis";

type DiagnosisRunRow = {
  id: string;
  student_id: string;
  tutor_id: string;
  topic: string;
  starting_phase: TopicPhase;
  scheduled_session_id?: string | null;
  // Legacy compatibility lineage. Do not interpret this field as the activity performed.
  session_context: "intro" | "active_training" | "handover_verification" | "sandbox_entry_diagnosis";
  session_container?: DiagnosisSessionContainer | null;
  activity_kind?: DiagnosisActivityKind | null;
  status: "in_progress" | "blocked" | "completed" | "superseded";
  probe_history: DiagnosisProbeResult[] | string | null;
  decision: Record<string, unknown> | string | null;
  source_drill_id?: string | null;
  created_at?: string;
  updated_at?: string;
  completed_at?: string | null;
  timing_policy_version?: number | null;
  timing_authority_contract_id?: string | null;
  timing_authority_baseline_seconds?: number | null;
};

type ScheduledSession = {
  id: string;
  tutor_id: string;
  student_id: string;
  type: "intro" | "training" | "handover";
  status: string;
  scheduled_time?: string | null;
};

const RUN_TABLE = "response_integrity_diagnosis_runs";
const LAUNCHABLE_SESSION_STATUSES = new Set(["confirmed", "scheduled", "ready", "live"]);
const isLaunchableDiagnosisSessionStatus = (
  status: unknown,
  requestedKind: "intro" | "training" | "handover" | "sandbox_entry_diagnosis",
) =>
  LAUNCHABLE_SESSION_STATUSES.has(String(status || "")) ||
  (requestedKind === "handover" && String(status || "") === "completed");
const LIVE_SCHEDULING_MODES = new Set(["trial", "certified_live"]);
const ACCEPTED_ASSIGNMENT_STATUSES = new Set([
  "assigned",
  "proposal_sent",
  "session_booked",
  "report_received",
  "confirmed",
]);

const diagnosisSemanticsForSessionKind = (
  kind: DiagnosisSessionKind,
): {
  sessionContainer: DiagnosisSessionContainer;
  activityKind: DiagnosisActivityKind;
} =>
  kind === "sandbox_entry_diagnosis"
    ? {
        sessionContainer: "scheduled_training_session",
        activityKind: "intro_diagnosis",
      }
    : kind === "training"
      ? {
          sessionContainer: "scheduled_training_session",
          activityKind: "targeted_rediagnosis",
        }
      : kind === "handover"
        ? {
            sessionContainer: "handover_session",
            activityKind: "targeted_rediagnosis",
          }
        : {
            sessionContainer: "intro_session",
            activityKind: "intro_diagnosis",
          };

const isScheduledTrainingRediagnosisRun = (run: DiagnosisRunRow) =>
  (run.session_container === "scheduled_training_session" &&
    run.activity_kind === "targeted_rediagnosis") ||
  (
    // Backward compatibility before/without the semantic-column migration.
    !run.session_container &&
    !run.activity_kind &&
    run.session_context === "active_training"
  );

const isUuid = (value: string) =>
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(value);

const parseJsonValue = <T,>(value: unknown, fallback: T): T => {
  if (value && typeof value === "object") return value as T;
  if (typeof value === "string" && value.trim()) {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return fallback;
};

type ParentDiagnosisAuthority = {
  kind: "parent_report";
  topic: string;
  symptoms: string[];
  startingPhase: TopicPhase;
};

type SandboxEntryDiagnosisAuthority = {
  kind: "sandbox_entry";
  topic: string;
  symptoms: string[];
  startingPhase: TopicPhase;
  scheduledSessionId: string;
};

type DiagnosisAuthority = ParentDiagnosisAuthority | SandboxEntryDiagnosisAuthority;

const loadParentDiagnosisAuthority = async ({
  studentId, tutorId, topic,
}: { studentId: string; tutorId: string; topic: string }): Promise<ParentDiagnosisAuthority | null> => {
  const result = await pool.query(
    `SELECT pe.topic_response_symptoms, pe.topic_recommended_starting_phases
       FROM public.students s
       JOIN public.parent_enrollments pe ON pe.id = s.parent_enrollment_id
      WHERE s.id::text = $1 AND s.tutor_id::text = $2 LIMIT 1`,
    [studentId, tutorId],
  );
  const enrollment = result.rows[0];
  if (!enrollment) return null;
  const symptomMap = parseJsonValue<Record<string, unknown>>(enrollment.topic_response_symptoms, {});
  const phaseMap = parseJsonValue<Record<string, unknown>>(enrollment.topic_recommended_starting_phases, {});
  const key = Object.keys(symptomMap).find(k => k.trim().toLowerCase() === topic.trim().toLowerCase())
    || Object.keys(phaseMap).find(k => k.trim().toLowerCase() === topic.trim().toLowerCase());
  if (!key) return null;
  const symptoms = normalizeResponseSymptoms(symptomMap[key]);
  const recommendation = phaseMap[key];
  const recommendedPhase = recommendation && typeof recommendation === "object"
    ? (recommendation as Record<string, unknown>).phase : recommendation;
  const startingPhase = tryParsePhase(String(recommendedPhase || ""))
    || recommendStartingPhaseFromSymptoms(symptoms).phase;
  return { kind: "parent_report", topic: key, symptoms, startingPhase };
};

const loadDiagnosisAuthority = async (input: {
  studentId: string;
  tutorId: string;
  topic: string;
  requestedKind: DiagnosisSessionKind;
  scheduledSessionId?: string | null;
}): Promise<DiagnosisAuthority | null> => {
  const parentAuthority = await loadParentDiagnosisAuthority(input);
  if (parentAuthority) return parentAuthority;
  const scheduledSessionId = String(input.scheduledSessionId || "").trim();
  if (input.requestedKind !== "sandbox_entry_diagnosis" || !scheduledSessionId) return null;

  // An unobserved Sandbox topic has no parent-report signal. Its entry diagnosis
  // starts from the neutral Clarity baseline and is authorized only by the
  // existing confirmed Sandbox Training booking and Sandbox student checks.
  const session = await resolveSessionContext({
    tutorId: input.tutorId,
    studentId: input.studentId,
    scheduledSessionId,
    requestedKind: "sandbox_entry_diagnosis",
  });
  if ((session as any).error) return null;
  return {
    kind: "sandbox_entry",
    topic: input.topic,
    symptoms: [],
    startingPhase: "Clarity",
    scheduledSessionId,
  };
};

const sameDiagnosisAuthority = (decision: unknown, authority: DiagnosisAuthority): boolean => {
  const parsed = parseJsonValue<Record<string, unknown> | null>(decision, null);
  const field = authority.kind === "parent_report" ? "parentReportAuthority" : "sandboxEntryAuthority";
  const stored = parsed?.[field] as
    | { topic?: unknown; symptoms?: unknown; startingPhase?: unknown; version?: unknown; scheduledSessionId?: unknown } | undefined;
  if (!stored || stored.version !== 1) return false;
  const symptoms = Array.isArray(stored.symptoms) ? stored.symptoms.map(String) : [];
  const matches = String(stored.topic || "").trim().toLowerCase() === authority.topic.trim().toLowerCase()
    && String(stored.startingPhase || "") === authority.startingPhase
    && JSON.stringify(symptoms) === JSON.stringify(authority.symptoms);
  return matches && (authority.kind === "parent_report" ||
    String(stored.scheduledSessionId || "") === authority.scheduledSessionId);
};

const attachDiagnosisAuthority = (decision: Record<string, unknown>, authority: DiagnosisAuthority) => {
  const field = authority.kind === "parent_report" ? "parentReportAuthority" : "sandboxEntryAuthority";
  return {
    ...decision,
    [field]: {
      version: 1,
      topic: authority.topic,
      symptoms: authority.symptoms,
      startingPhase: authority.startingPhase,
      ...(authority.kind === "sandbox_entry" ? { scheduledSessionId: authority.scheduledSessionId } : {}),
    },
  };
};

const requireTutor = (req: Request, res: Response): string | null => {
  const user = (req as any).dbUser;
  if (!user || user.role !== "tutor") {
    res.status(403).json({ message: "Forbidden" });
    return null;
  }
  return String(user.id || "").trim() || null;
};

async function loadSandboxScenarioReplayDimensions(input: {
  runId: string;
  tutorId: string;
  studentId: string;
  probeHistory: DiagnosisProbeResult[];
}): Promise<Array<{
  probeHistoryIndex: number;
  probeId: DiagnosisProbeResult["probeId"];
  dimensions: DiagnosisDimensionId[];
}>> {
  // Sandbox scenario dimensions are accepted only when the matching immutable
  // live-evidence turn and its private canonical truth were persisted server-side.
  if (!isSandboxCrossModeCaptureEnabled(input.tutorId)) return [];
  const result = await pool.query(
    `SELECT e.sequence_number, e.probe_id, e.specialist_submission,
            e.total_observations, t.canonical_observations
       FROM public.specialist_sandbox_live_evidence_turns e
       JOIN private.specialist_sandbox_live_evidence_truth t ON t.event_id=e.id
      WHERE e.tutor_id::text=$1 AND e.student_id::text=$2
        AND e.scope='diagnosis' AND e.source_context_id=$3
      ORDER BY e.sequence_number ASC`,
    [input.tutorId, input.studentId, input.runId],
  );
  const proofs: Array<{
    probeHistoryIndex: number;
    probeId: DiagnosisProbeResult["probeId"];
    dimensions: DiagnosisDimensionId[];
  }> = [];
  const seen = new Set<number>();
  for (const row of result.rows) {
    const index = Number(row.sequence_number) - 1;
    const probe = input.probeHistory[index];
    if (!Number.isInteger(index) || index < 0 || !probe || probe.probeId !== row.probe_id || seen.has(index)) continue;
    const canonical = parseJsonValue<Array<{ dimensionId?: unknown }>>(row.canonical_observations, []);
    const submission = parseJsonValue<{ observations?: Array<{ dimensionId?: unknown }> }>(row.specialist_submission, {});
    const dimensions = canonical.map(item => String(item?.dimensionId || "").trim() as DiagnosisDimensionId);
    const submitted = (submission.observations || []).map(item => String(item?.dimensionId || "").trim());
    const unique = new Set(dimensions);
    if (
      dimensions.length === 0 ||
      dimensions.length !== Number(row.total_observations) ||
      unique.size !== dimensions.length ||
      submitted.length !== dimensions.length ||
      new Set(submitted).size !== submitted.length ||
      dimensions.some((dimension, i) => dimension !== submitted[i])
    ) continue;
    seen.add(index);
    proofs.push({ probeHistoryIndex: index, probeId: probe.probeId, dimensions });
  }
  return proofs;
}

async function loadDiagnosisRun(runId: string): Promise<DiagnosisRunRow | null> {
  if (isEmergencyDbMode()) {
    const result = await pool.query(
      `SELECT * FROM public.${RUN_TABLE} WHERE id = $1 LIMIT 1`,
      [runId],
    );
    return (result.rows[0] as DiagnosisRunRow | undefined) || null;
  }

  const { data, error } = await supabase
    .from(RUN_TABLE)
    .select("*")
    .eq("id", runId)
    .maybeSingle();

  if (error) {
    throw new Error(`Failed to load evidence diagnosis run: ${error.message}`);
  }
  return (data as DiagnosisRunRow | null) || null;
}

async function saveDiagnosisRun(input: {
  runId: string;
  studentId: string;
  tutorId: string;
  topic: string;
  startingPhase: TopicPhase;
  scheduledSessionId: string | null;
  sessionContext: "intro" | "active_training" | "handover_verification" | "sandbox_entry_diagnosis";
  status: "in_progress" | "blocked" | "completed";
  probeHistory: DiagnosisProbeResult[];
  decision: Record<string, unknown>;
  sourceDrillId?: string | null;
  completedAt?: string | null;
  timingPolicyVersion?: 1 | null;
  timingAuthorityContractId?: string | null;
  timingAuthorityBaselineSeconds?: number | null;
}) {
  const nowIso = new Date().toISOString();
  const row = {
    id: input.runId,
    student_id: input.studentId,
    tutor_id: input.tutorId,
    topic: input.topic,
    starting_phase: input.startingPhase,
    scheduled_session_id: input.scheduledSessionId,
    session_context: input.sessionContext,
    status: input.status,
    probe_history: input.probeHistory,
    decision: input.decision,
    source_drill_id: input.sourceDrillId || null,
    timing_policy_version: input.timingPolicyVersion ?? 1,
    timing_authority_contract_id: input.timingAuthorityContractId || null,
    timing_authority_baseline_seconds:
      Number.isFinite(Number(input.timingAuthorityBaselineSeconds)) &&
      Number(input.timingAuthorityBaselineSeconds) > 0
        ? Math.max(1, Math.round(Number(input.timingAuthorityBaselineSeconds)))
        : null,
    updated_at: nowIso,
    completed_at: input.completedAt || null,
  };

  if (isEmergencyDbMode()) {
    await pool.query(
      `INSERT INTO public.${RUN_TABLE}
        (id, student_id, tutor_id, topic, starting_phase, scheduled_session_id, session_context,
         status, probe_history, decision, source_drill_id, timing_policy_version,
         timing_authority_contract_id, timing_authority_baseline_seconds, updated_at, completed_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9::jsonb,$10::jsonb,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         scheduled_session_id = EXCLUDED.scheduled_session_id,
         session_context = EXCLUDED.session_context,
         status = EXCLUDED.status,
         probe_history = EXCLUDED.probe_history,
         decision = EXCLUDED.decision,
         source_drill_id = EXCLUDED.source_drill_id,
         timing_policy_version = COALESCE(public.${RUN_TABLE}.timing_policy_version, EXCLUDED.timing_policy_version),
         timing_authority_contract_id = COALESCE(public.${RUN_TABLE}.timing_authority_contract_id, EXCLUDED.timing_authority_contract_id),
         timing_authority_baseline_seconds = COALESCE(public.${RUN_TABLE}.timing_authority_baseline_seconds, EXCLUDED.timing_authority_baseline_seconds),
         updated_at = EXCLUDED.updated_at,
         completed_at = EXCLUDED.completed_at`,
      [
        row.id,
        row.student_id,
        row.tutor_id,
        row.topic,
        row.starting_phase,
        row.scheduled_session_id,
        row.session_context,
        row.status,
        JSON.stringify(row.probe_history),
        JSON.stringify(row.decision),
        row.source_drill_id,
        row.timing_policy_version,
        row.timing_authority_contract_id,
        row.timing_authority_baseline_seconds,
        row.updated_at,
        row.completed_at,
      ],
    );
    return;
  }

  const { error } = await supabase
    .from(RUN_TABLE)
    .upsert(row, { onConflict: "id" });

  if (error) {
    throw new Error(`Failed to persist evidence diagnosis run: ${error.message}`);
  }
}

async function assignmentIsAccepted(student: any, tutorId: string) {
  const enrollmentId = String(
    student?.parentEnrollmentId || student?.parent_enrollment_id || "",
  ).trim();

  if (isEmergencyDbMode()) {
    if (!enrollmentId) return true;
    const result = await pool.query(
      `SELECT status FROM public.parent_enrollments
        WHERE id = $1 AND assigned_tutor_id = $2 LIMIT 1`,
      [enrollmentId, tutorId],
    );
    return result.rows[0]?.status !== "awaiting_tutor_acceptance";
  }

  if (enrollmentId) {
    const { data } = await supabase
      .from("parent_enrollments")
      .select("status")
      .eq("id", enrollmentId)
      .eq("assigned_tutor_id", tutorId)
      .maybeSingle();
    if (data) return data.status !== "awaiting_tutor_acceptance";
  }

  const parentId = String(student?.parentId || student?.parent_id || "").trim();
  if (!parentId) return true;
  const { data } = await supabase
    .from("parent_enrollments")
    .select("status")
    .eq("assigned_tutor_id", tutorId)
    .eq("user_id", parentId)
    .eq("status", "awaiting_tutor_acceptance")
    .maybeSingle();
  return data?.status !== "awaiting_tutor_acceptance";
}

async function acceptedEnrollmentAssignmentBelongsToTutor(student: any, tutorId: string) {
  const enrollmentId = String(
    student?.parentEnrollmentId || student?.parent_enrollment_id || "",
  ).trim();
  const studentId = String(student?.id || "").trim();
  if (!enrollmentId && !studentId) return false;

  if (isEmergencyDbMode()) {
    const result = enrollmentId
      ? await pool.query(
          `SELECT assigned_tutor_id, status
             FROM public.parent_enrollments
            WHERE id = $1
              AND assigned_tutor_id = $2
            LIMIT 1`,
          [enrollmentId, tutorId],
        )
      : await pool.query(
          `SELECT assigned_tutor_id, status
             FROM public.parent_enrollments
            WHERE assigned_student_id::text = $1::text
              AND assigned_tutor_id = $2
            LIMIT 1`,
          [studentId, tutorId],
        );
    const row = result.rows[0];
    return (
      String(row?.assigned_tutor_id || "") === tutorId &&
      ACCEPTED_ASSIGNMENT_STATUSES.has(String(row?.status || ""))
    );
  }

  let query = supabase
    .from("parent_enrollments")
    .select("assigned_tutor_id, status")
    .eq("assigned_tutor_id", tutorId);

  query = enrollmentId
    ? query.eq("id", enrollmentId)
    : query.eq("assigned_student_id", studentId);

  const { data, error } = await query.maybeSingle();
  if (error) {
    throw new Error(`Failed to verify current Specialist assignment: ${error.message}`);
  }

  return (
    String(data?.assigned_tutor_id || "") === tutorId &&
    ACCEPTED_ASSIGNMENT_STATUSES.has(String(data?.status || ""))
  );
}

async function repairStudentTutorLinkFromHandoverAuthority(input: {
  student: any;
  tutorId: string;
  studentId: string;
  scheduledSessionId: string | null;
}) {
  if (!input.scheduledSessionId) return false;
  if (!(await acceptedEnrollmentAssignmentBelongsToTutor(input.student, input.tutorId))) {
    return false;
  }

  const handoverSession = await loadScheduledSession({
    tutorId: input.tutorId,
    studentId: input.studentId,
    scheduledSessionId: input.scheduledSessionId,
    requestedKind: "handover",
  });
  if (
    !handoverSession ||
    handoverSession.type !== "handover" ||
    !isLaunchableDiagnosisSessionStatus(handoverSession.status, "handover")
  ) {
    return false;
  }

  await storage.updateStudent(input.studentId, {
    tutorId: input.tutorId,
    updatedAt: new Date().toISOString(),
  } as any);
  return true;
}

async function getTutorOperationalMode(tutorId: string) {
  const assignment = await storage.getTutorAssignment(tutorId);
  if (!assignment?.id) return "training";

  if (isEmergencyDbMode()) {
    const result = await pool.query(
      `SELECT mode FROM public.tutor_battle_test_statuses
        WHERE tutor_assignment_id = $1 LIMIT 1`,
      [assignment.id],
    );
    return String(result.rows[0]?.mode || assignment.operationalMode || "training").trim() || "training";
  }

  const { data } = await supabase
    .from("tutor_battle_test_statuses")
    .select("mode")
    .eq("tutor_assignment_id", assignment.id)
    .maybeSingle();

  return String(data?.mode || assignment.operationalMode || "training").trim() || "training";
}

async function loadScheduledSession(input: {
  tutorId: string;
  studentId: string;
  scheduledSessionId?: string | null;
  requestedKind: "intro" | "training" | "handover" | "sandbox_entry_diagnosis";
}): Promise<ScheduledSession | null> {
  const { scheduledSessionId, requestedKind } = input;
  const query = diagnosisScheduledSessionQuery(input);
  const result = await pool.query(query.text, query.values);
  if (scheduledSessionId) return (result.rows[0] as ScheduledSession | undefined) || null;
  return (result.rows.find((row: any) =>
    isLaunchableDiagnosisSessionStatus(row.status, requestedKind)
  ) as ScheduledSession | undefined) || null;
}

async function resolveSessionContext(input: {
  tutorId: string;
  studentId: string;
  scheduledSessionId?: string | null;
  requestedKind: "intro" | "training" | "handover" | "sandbox_entry_diagnosis";
}) {
  const normalizedScheduledSessionId = String(input.scheduledSessionId || "").trim() || null;
  const operationalMode = await getTutorOperationalMode(input.tutorId);
  let scheduledSession = await loadScheduledSession({
    ...input,
    scheduledSessionId: normalizedScheduledSessionId,
  });

  if (normalizedScheduledSessionId && !scheduledSession) {
    return { error: "The selected diagnosis session could not be found for this student." } as const;
  }

  if (!scheduledSession && LIVE_SCHEDULING_MODES.has(operationalMode)) {
    scheduledSession = await loadScheduledSession({
      ...input,
      scheduledSessionId: null,
    });
    if (!scheduledSession) {
      return {
        error:
          input.requestedKind === "handover"
            ? "A continuity-check session is required before targeted re-diagnosis can run."
            : input.requestedKind === "training"
              ? "A confirmed training lesson is required before re-diagnosis can run."
              : "A confirmed scheduled intro session is required before diagnosis can run.",
      } as const;
    }
  }

  if (input.requestedKind === "sandbox_entry_diagnosis") {
    if (
      !normalizedScheduledSessionId ||
      operationalMode !== "sandbox" ||
      scheduledSession?.type !== "training" ||
      !["confirmed", "ready", "live"].includes(String(scheduledSession.status || ""))
    ) {
      return { error: "Sandbox entry diagnosis requires this Specialist's confirmed Sandbox Training booking." } as const;
    }
    const sandboxAccount = await pool.query(
      `SELECT pe.is_sandbox_account
         FROM public.students s
         JOIN public.parent_enrollments pe ON pe.id = s.parent_enrollment_id
        WHERE s.id::text = $1::text AND s.tutor_id::text = $2::text
        LIMIT 1`,
      [input.studentId, input.tutorId],
    );
    if (sandboxAccount.rows[0]?.is_sandbox_account !== true) {
      return { error: "Entry diagnosis in a Training booking is only permitted for a Sandbox student." } as const;
    }
  }

  if (scheduledSession && !isLaunchableDiagnosisSessionStatus(scheduledSession.status, input.requestedKind)) {
    return {
      error:
        input.requestedKind === "handover"
          ? "Targeted re-diagnosis is blocked until the continuity-check session is available."
          : scheduledSession.type === "training"
            ? "Diagnosis is blocked until the training lesson is confirmed."
            : "Diagnosis is blocked until the intro session is confirmed.",
    } as const;
  }

  const kind: DiagnosisSessionKind =
    input.requestedKind === "sandbox_entry_diagnosis"
      ? "sandbox_entry_diagnosis"
      : scheduledSession?.type === "handover" || input.requestedKind === "handover"
        ? "handover"
        : scheduledSession?.type === "training" || input.requestedKind === "training"
          ? "training"
          : "intro";

  const semantics = diagnosisSemanticsForSessionKind(kind);

  return {
    error: null,
    scheduledSession,
    scheduledSessionId: scheduledSession ? String(scheduledSession.id) : null,
    // Legacy compatibility field. Semantic authority is sessionContainer + activityKind.
    sessionContext:
      kind === "sandbox_entry_diagnosis"
        ? "sandbox_entry_diagnosis" as const
        : kind === "handover"
          ? "handover_verification" as const
          : kind === "training"
            ? "active_training" as const
            : "intro" as const,
    sessionContainer: semantics.sessionContainer,
    activityKind: semantics.activityKind,
    sessionKind: kind,
  };
}

async function completeScheduledTrainingSessionAfterDiagnosis(input: {
  scheduledSessionId: string | null;
  tutorId: string;
  studentId: string;
  runId: string;
  completedAt?: string | null;
}) {
  const scheduledSessionId = String(input.scheduledSessionId || "").trim();
  if (!scheduledSessionId) return;

  // A completed targeted re-diagnosis delivered in a booked Sandbox lesson
  // consumes one simulated family package session. It is not Training
  // progression and does not create Specialist-earning evidence. A read of
  // package status never performs this reconciliation.
  const client = await pool.connect();
  try {
    await client.query("BEGIN");
    const sessionResult = await client.query(
      `SELECT session.id, session.parent_id, session.status,
              enrollment.id AS enrollment_id,
              enrollment.user_id AS enrollment_parent_id,
              enrollment.assigned_tutor_id AS enrollment_tutor_id,
              enrollment.is_sandbox_account
         FROM public.scheduled_sessions session
         LEFT JOIN public.students student
           ON student.id::text = session.student_id::text
         LEFT JOIN public.parent_enrollments enrollment
           ON enrollment.id = student.parent_enrollment_id
        WHERE session.id::text = $1::text
          AND session.tutor_id::text = $2::text
          AND session.student_id::text = $3::text
          AND session.type = 'training'
        FOR UPDATE OF session`,
      [scheduledSessionId, input.tutorId, input.studentId],
    );
    const session = sessionResult.rows[0];
    if (!session) {
      throw new Error("Completed re-diagnosis could not find its assigned training session.");
    }
    const status = String(session.status || "");
    if (!["confirmed", "scheduled", "ready", "live", "completed"].includes(status)) {
      throw new Error("The assigned training lesson is not available for completion.");
    }

    if (session.is_sandbox_account === true) {
      if (status === "scheduled") {
        throw new Error("Sandbox targeted re-diagnosis requires a confirmed package lesson.");
      }
      const parentId = String(session.parent_id || "");
      if (
        !parentId ||
        !session.enrollment_id ||
        String(session.enrollment_parent_id || "") !== parentId ||
        String(session.enrollment_tutor_id || "") !== input.tutorId
      ) {
        throw new Error("Sandbox targeted re-diagnosis ownership could not be verified.");
      }

      // The route has already persisted the completed, system-scored run.
      // Independently verify its exact submitted drill and Evidence Ledger
      // before any package consumption is allowed.
      const evidence = await client.query(
        `SELECT run.id
           FROM public.response_integrity_diagnosis_runs run
          WHERE run.id::text = $1::text
            AND run.student_id::text = $2::text
            AND run.tutor_id::text = $3::text
            AND run.scheduled_session_id::text = $4::text
            AND run.status = 'completed'
            AND run.session_container = 'scheduled_training_session'
            AND run.activity_kind = 'targeted_rediagnosis'
            AND EXISTS (
              SELECT 1 FROM public.intro_session_drills drill
               WHERE drill.id::text = run.source_drill_id::text
                 AND drill.student_id::text = run.student_id::text
                 AND drill.scheduled_session_id::text = run.scheduled_session_id::text
            )
            AND EXISTS (
              SELECT 1 FROM public.response_integrity_evidence_ledger ledger
               WHERE ledger.source_drill_id::text = run.source_drill_id::text
                 AND ledger.student_id::text = run.student_id::text
                 AND ledger.scheduled_session_id::text = run.scheduled_session_id::text
                 AND ledger.activity_kind = 'targeted_rediagnosis'
            )
          LIMIT 1`,
        [input.runId, input.studentId, input.tutorId, scheduledSessionId],
      );
      if (!evidence.rows[0]) {
        throw new Error("Sandbox targeted re-diagnosis evidence is incomplete; package consumption is held.");
      }

      const packageRows = await client.query(
        `SELECT id, parent_id, student_id, month_key, created_at, is_sandbox,
                status, session_quota, sessions_used, sessions_remaining
           FROM public.membership_months
          WHERE parent_id::text = $1::text
            AND student_id::text = $2::text
            AND is_sandbox = TRUE
          ORDER BY month_key DESC, created_at DESC
          LIMIT 2
          FOR UPDATE`,
        [parentId, input.studentId],
      );
      const cycle = selectAuthoritativeSandboxCycle(
        packageRows.rows, parentId, input.studentId,
      );
      if (!cycle?.id) {
        throw new Error("Sandbox package-cycle authority is unavailable; completion cannot provision credits.");
      }

      // A delivered session is one usage key even if the drill and the
      // billing event both reference it. Lock the booking and check across
      // all Sandbox consume event types before adding the single event.
      const existingConsumption = await client.query(
        `SELECT id, parent_id, student_id, credits_delta
           FROM public.session_billing_events
          WHERE session_id::text = $1::text
            AND is_sandbox = TRUE
            AND billing_impact = 'consume'
          FOR UPDATE`,
        [scheduledSessionId],
      );
      if (existingConsumption.rows.length > 1 || existingConsumption.rows.some((row: any) =>
        String(row.parent_id || "") !== parentId ||
        String(row.student_id || "") !== input.studentId ||
        Number(row.credits_delta) !== 1
      )) {
        throw new Error("Existing Sandbox session consumption evidence is contradictory.");
      }

      if (existingConsumption.rows.length === 0) {
        if (Number(cycle.sessions_remaining) <= 0) {
          throw new Error("The authorized Sandbox package is exhausted; no new entitlement was created.");
        }
        const newEvent = await client.query(
          `INSERT INTO public.session_billing_events (
             session_id, parent_id, student_id, enrollment_id,
             event_type, actor_role, actor_id, billing_impact, credits_delta,
             reason_codes, reason_note, metadata, is_sandbox,
             effective_at, created_at
           )
           SELECT $1, $2, $3, $4,
                  'sandbox_targeted_rediagnosis_completed', 'tutor', $5, 'consume', 1,
                  '["targeted_rediagnosis_completed"]'::jsonb,
                  'Authorized evidence-backed targeted re-diagnosis completed in a package session',
                  jsonb_build_object(
                    'session_container', 'scheduled_training_session',
                    'activity_kind', 'targeted_rediagnosis',
                    'diagnosis_run_id', $6::text,
                    'training_progression_earned', FALSE,
                    'specialist_accrual_eligible', FALSE
                  ),
                  TRUE, $7::timestamptz, NOW()
           WHERE NOT EXISTS (
             SELECT 1 FROM public.session_billing_events
              WHERE session_id::text = $1::text
                AND is_sandbox = TRUE
                AND billing_impact = 'consume'
           )
           RETURNING id`,
          [
            scheduledSessionId, parentId, input.studentId,
            String(session.enrollment_id), input.tutorId, input.runId,
            input.completedAt || new Date().toISOString(),
          ],
        );
        if (newEvent.rowCount !== 1) {
          throw new Error("Sandbox targeted re-diagnosis consumption was already recorded.");
        }
        const updatedCycle = await client.query(
          `UPDATE public.membership_months
              SET sessions_used = sessions_used + 1,
                  sessions_remaining = sessions_remaining - 1,
                  updated_at = NOW()
            WHERE id::text = $1::text
              AND parent_id::text = $2::text
              AND student_id::text = $3::text
              AND is_sandbox = TRUE
              AND status = 'active'
              AND sessions_used = $4::int
              AND sessions_remaining = $5::int
              AND sessions_remaining > 0
            RETURNING id`,
          [
            cycle.id, parentId, input.studentId,
            cycle.sessions_used, cycle.sessions_remaining,
          ],
        );
        if (updatedCycle.rowCount !== 1) {
          throw new Error("Sandbox package consumption could not be atomically reconciled.");
        }
      }
    }

    if (status !== "completed") {
      const changed = await client.query(
        `UPDATE public.scheduled_sessions
            SET status = 'completed',
                attendance_status = 'both_joined',
                recording_status = 'manual_not_tracked',
                transcript_status = 'manual_not_tracked',
                updated_at = $4
          WHERE id::text = $1::text
            AND tutor_id::text = $2::text
            AND student_id::text = $3::text
            AND type = 'training'
            AND status IN ('confirmed', 'scheduled', 'ready', 'live')
        RETURNING id`,
        [
          scheduledSessionId, input.tutorId, input.studentId,
          input.completedAt || new Date().toISOString(),
        ],
      );
      if (changed.rowCount !== 1) {
        throw new Error("Completed re-diagnosis could not retire its scheduled training session.");
      }
    }
    await client.query("COMMIT");
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

const canonicalJson = canonicalizeEvidenceJson;

const assertHistoryPrefix = (
  existingHistory: DiagnosisProbeResult[],
  submittedHistory: DiagnosisProbeResult[],
) => {
  if (submittedHistory.length < existingHistory.length) {
    return "Submitted diagnosis history is stale and cannot remove recorded evidence.";
  }

  for (let index = 0; index < existingHistory.length; index += 1) {
    if (canonicalJson(existingHistory[index]) !== canonicalJson(submittedHistory[index])) {
      return `Recorded diagnosis evidence at probe ${index + 1} is immutable and cannot be rewritten.`;
    }
  }
  return null;
};

const LEGACY_FIELD_BY_DIMENSION: Record<DiagnosisDimensionId, string> = {
  "clarity.vocabulary": "vocabulary",
  "clarity.method": "method",
  "clarity.reason": "reason",
  "clarity.immediate_apply": "immediateApply",
  "execution.start": "startBehavior",
  "execution.step_discipline": "stepExecution",
  "execution.repeatability": "repeatability",
  "execution.independence": "independence",
  "difficulty.initial_response": "initialResponse",
  "difficulty.first_step_control": "firstStepControl",
  "difficulty.tolerance": "discomfortTolerance",
  "difficulty.rescue_dependence": "rescueDependence",
  "time.start": "startUnderTime",
  "time.structure": "structureUnderTime",
  "time.pace": "paceControl",
  "time.completion_integrity": "completionIntegrity",
};

const buildCompatibilitySets = (history: DiagnosisProbeResult[]) =>
  history.map((result, index) => {
    const definition = DIAGNOSIS_PROBES[result.probeId];
    return {
      setName: definition.label,
      setId: result.probeId,
      setOrder: index + 1,
      drillSchemaId: EVIDENCE_COMPLETE_DIAGNOSIS_SCHEMA_ID,
      drillSchemaVersion: EVIDENCE_COMPLETE_DIAGNOSIS_SCHEMA_VERSION,
      drillDefinitionHash: EVIDENCE_COMPLETE_DIAGNOSIS_DEFINITION_HASH,
      constraintProfile: {
        ...definition.constraints,
        evidenceQuestion: definition.evidenceQuestion,
        supportEvent: result.supportEvent || "none",
      },
      observations: [
        Object.fromEntries(
          result.observations.flatMap((observation) => {
            const behavior = getDiagnosisObservationOption(
              observation.dimensionId,
              observation.behaviorId,
            );
            if (!behavior) return [];
            const legacyLevel = behaviorClassToLegacyLevel(behavior.behaviorClass);
            if (!legacyLevel) return [];
            return [[
              `${LEGACY_FIELD_BY_DIMENSION[observation.dimensionId]}_level`,
              legacyLevel,
            ]];
          }),
        ),
      ],
    };
  });

async function ensureIntroDrill(input: {
  runId: string;
  studentId: string;
  tutorId: string;
  topic: string;
  startingPhase: TopicPhase;
  scheduledSessionId: string | null;
  sessionKind: DiagnosisSessionKind;
  replay: Extract<ReturnType<typeof replayEvidenceCompleteDiagnosis>, { ok: true }>;
  timingAuthorityContract?: PersistedTpsTimerContract | null;
}) {
  const { decision, state } = input.replay;
  if (!decision.complete || !decision.placementPhase || !decision.stability) {
    throw new Error("Cannot finalize an incomplete diagnosis");
  }

  const nextActionConfig = NEXT_ACTION_ENGINE[decision.placementPhase][decision.stability];
  const nextAction = nextActionConfig?.primaryAction || "Begin conditioning from the diagnosed entry state.";
  const constraint = nextActionConfig?.rules?.[0] || null;
  const sets = buildCompatibilitySets(state.probeHistory);
  const responseSnapshot = {
    schemaVersion: "evidence-native-v2",
    sourceDrillId: input.runId,
    topic: input.topic,
    mode: input.sessionKind === "handover" ? "handover_rediagnosis" : "diagnosis",
    sessionContextKind: input.sessionKind,
    sessionContainer: diagnosisSemanticsForSessionKind(input.sessionKind).sessionContainer,
    activityKind: diagnosisSemanticsForSessionKind(input.sessionKind).activityKind,
    startingPhase: input.startingPhase,
    placementPhase: decision.placementPhase,
    placementStability: decision.stability,
    confidence: decision.confidence,
    stopReason: decision.reason,
    timingAuthority: input.timingAuthorityContract
      ? {
          contractId: input.timingAuthorityContract.contractId,
          baselineSeconds: input.timingAuthorityContract.baselineSeconds,
          source: input.timingAuthorityContract.baselineSource,
        }
      : null,
    opportunities: state.probeHistory.map((result, index) => ({
      order: index + 1,
      probeId: result.probeId,
      purpose: getDiagnosisProbeOpportunityPurpose(
        result.probeId,
        state.probeHistory.slice(0, index + 1).filter((row) => row.probeId === result.probeId).length,
      ),
      supportEvent: result.supportEvent || "none",
      observations: result.observations,
    })),
  };

  const summary = {
    startingPhase: input.startingPhase,
    phase: decision.placementPhase,
    stability: decision.stability,
    resultingPhase: decision.placementPhase,
    resultingStability: decision.stability,
    diagnosisScore: null,
    ...(input.sessionKind === "handover"
      ? {
          verificationOutcome: "targeted_re_diagnosis_completed" as const,
          verificationOutcomeLabel: "Targeted re-diagnosis completed",
          reDiagnosisRequired: false,
          handoverMode: "targeted_re_diagnosis",
        }
      : {}),
    decisionAuthority: "behavioral_evidence",
    placementEvidence: decision.placementEvidence,
    nextAction,
    constraint,
    diagnosisEngine: "evidence_native_v2",
    confidence: decision.confidence,
    reason: decision.reason,
    pathLength: state.probeHistory.length,
    cleanProbeCount: decision.cleanProbeCount,
    contaminatedProbeCount: decision.contaminatedProbeCount,
    phaseStates: decision.phaseStates,
    timingAuthority: input.timingAuthorityContract
      ? {
          contractId: input.timingAuthorityContract.contractId,
          baselineSeconds: input.timingAuthorityContract.baselineSeconds,
          source: input.timingAuthorityContract.baselineSource,
        }
      : null,
  };

  const drillPayload = JSON.stringify({
    introTopic: input.topic,
    phase: decision.placementPhase,
    startingPhase: input.startingPhase,
    drillType: input.sessionKind === "handover" ? "handover_verification" : "diagnosis",
    handoverMode: input.sessionKind === "handover" ? "targeted_re_diagnosis" : undefined,
    diagnosisMode: "evidence_native",
    diagnosisEngine: "evidence_native_v2",
    scheduledSessionId: input.scheduledSessionId,
    sessionContextKind: input.sessionKind,
    sessionContainer: diagnosisSemanticsForSessionKind(input.sessionKind).sessionContainer,
    activityKind: diagnosisSemanticsForSessionKind(input.sessionKind).activityKind,
    sets,
    probeHistory: state.probeHistory,
    evidence: state.evidence,
    summary,
    responseSnapshot,
  });
  const observedAt = new Date().toISOString();

  if (isEmergencyDbMode()) {
    await pool.query(
      `INSERT INTO public.intro_session_drills
        (id, student_id, tutor_id, drill, scheduled_session_id, submitted_at)
       VALUES ($1,$2,$3,$4,$5,$6)
       ON CONFLICT (id) DO NOTHING`,
      [input.runId, input.studentId, input.tutorId, drillPayload, input.scheduledSessionId, observedAt],
    );
  } else {
    const { error } = await supabase
      .from("intro_session_drills")
      .upsert({
        id: input.runId,
        student_id: input.studentId,
        tutor_id: input.tutorId,
        drill: drillPayload,
        scheduled_session_id: input.scheduledSessionId,
        submitted_at: observedAt,
      }, { onConflict: "id", ignoreDuplicates: true });
    if (error) throw new Error(`Failed to store evidence diagnosis drill: ${error.message}`);
  }

  const ledgerRows = buildEvidenceCompleteDiagnosisLedgerRows({
    sourceDrillId: input.runId,
    studentId: input.studentId,
    tutorId: input.tutorId,
    topic: input.topic,
    scheduledSessionId: input.scheduledSessionId,
    sessionGroupId: input.scheduledSessionId || input.runId,
    sessionContext:
      input.sessionKind === "sandbox_entry_diagnosis"
        ? "sandbox_entry_diagnosis"
        : input.sessionKind === "handover"
          ? "handover_verification"
          : input.sessionKind === "training"
            ? "active_training"
            : "intro",
    observedAt,
    state,
    decision,
  });

  if (isEmergencyDbMode()) {
    for (const row of ledgerRows) {
      const columns = Object.keys(row);
      const values = Object.values(row).map((value) =>
        value && typeof value === "object" ? JSON.stringify(value) : value
      );
      const placeholders = values.map((_, index) => `$${index + 1}`).join(",");
      await pool.query(
        `INSERT INTO public.response_integrity_evidence_ledger
          (${columns.join(",")})
         VALUES (${placeholders})
         ON CONFLICT (evidence_id) DO NOTHING`,
        values,
      );
    }
  } else {
    const { error } = await supabase
      .from("response_integrity_evidence_ledger")
      .upsert(ledgerRows, { onConflict: "evidence_id", ignoreDuplicates: true });
    if (error) throw new Error(`Failed to persist evidence diagnosis ledger: ${error.message}`);
  }

  const freshStudent = await storage.getStudent(input.studentId);
  if (!freshStudent || String(freshStudent.tutorId || "") !== input.tutorId) {
    throw new Error("Student ownership changed before diagnosis finalization");
  }

  const conceptMastery: any =
    freshStudent.conceptMastery && typeof freshStudent.conceptMastery === "object"
      ? { ...(freshStudent.conceptMastery as any) }
      : {};
  const topicConditioning: any =
    conceptMastery.topicConditioning && typeof conceptMastery.topicConditioning === "object"
      ? { ...conceptMastery.topicConditioning }
      : {};
  const topics: Record<string, any> =
    topicConditioning.topics && typeof topicConditioning.topics === "object"
      ? { ...topicConditioning.topics }
      : {};
  const existingKey =
    Object.keys(topics).find((key) => key.trim().toLowerCase() === input.topic.toLowerCase()) ||
    input.topic;
  const existingTopic =
    topics[existingKey] && typeof topics[existingKey] === "object" ? { ...topics[existingKey] } : {};
  const existingHistory = Array.isArray(existingTopic.history) ? [...existingTopic.history] : [];
  const hasRun = existingHistory.some((entry: any) => String(entry?.drillId || "") === input.runId);

  if (!hasRun) {
    existingHistory.push({
      date: observedAt,
      phase: decision.placementPhase,
      stability: decision.stability,
      nextAction,
      observationNotes: `Evidence-complete diagnosis. ${decision.reason}`,
      structuredObservation: {
        drillType: input.sessionKind === "handover" ? "handover_verification" : "diagnosis",
        handoverMode: input.sessionKind === "handover" ? "targeted_re_diagnosis" : undefined,
        diagnosisMode: "evidence_native",
        diagnosisEngine: "evidence_native_v2",
        decisionAuthority: "behavioral_evidence",
        sessionContainer: diagnosisSemanticsForSessionKind(input.sessionKind).sessionContainer,
        activityKind: diagnosisSemanticsForSessionKind(input.sessionKind).activityKind,
        startingPhase: input.startingPhase,
        placementPhase: decision.placementPhase,
        placementEvidence: decision.placementEvidence,
        confidence: decision.confidence,
        pathLength: state.probeHistory.length,
        cleanProbeCount: decision.cleanProbeCount,
        contaminatedProbeCount: decision.contaminatedProbeCount,
        stopReason: decision.reason,
      },
      drillId: input.runId,
    });
  }

  topics[existingKey] = {
    ...existingTopic,
    topic: input.topic,
    phase: decision.placementPhase,
    stability: decision.stability,
    lastUpdated: observedAt,
    nextAction,
    observationNotes: `Evidence-complete diagnosis. ${decision.reason}`,
    diagnosisEngine: "evidence_native_v2",
    diagnosisDecisionAuthority: "behavioral_evidence",
    diagnosisPlacementEvidence: decision.placementEvidence,
    diagnosisConfidence: decision.confidence,
    tpsTimerContractId:
      input.timingAuthorityContract?.contractId ||
      existingTopic.tpsTimerContractId ||
      null,
    tpsTimerBaselineSeconds:
      input.timingAuthorityContract?.baselineSeconds ||
      existingTopic.tpsTimerBaselineSeconds ||
      null,
    requiresTargetedRediagnosis: false,
    targetedRediagnosisStartPhase: null,
    prerequisiteContradictionStatus: null,
    prerequisiteContradictionReason: null,
    history: existingHistory.slice(-60),
  };
  topicConditioning.topic = input.topic;
  topicConditioning.entry_phase = decision.placementPhase;
  topicConditioning.stability = decision.stability;
  topicConditioning.lastUpdatedAt = observedAt;
  topicConditioning.topics = topics;
  conceptMastery.topicConditioning = topicConditioning;

  const existingProfile: any =
    freshStudent.personalProfile && typeof freshStudent.personalProfile === "object"
      ? { ...(freshStudent.personalProfile as any) }
      : {};
  const workflow =
    existingProfile.workflow && typeof existingProfile.workflow === "object"
      ? { ...existingProfile.workflow }
      : {};
  if (input.sessionKind === "intro" && !workflow.introCompletedAt) {
    workflow.introCompletedAt = observedAt;
  }

  await storage.updateStudent(input.studentId, {
    conceptMastery,
    personalProfile: { ...existingProfile, workflow },
  } as any);

  // Topic diagnosis completion must not complete the scheduled intro shell.
  // One intro session may diagnose several topics; closing the session after the first
  // completed topic would block the remaining topic-scoped diagnosis runs.


  return { summary, responseSnapshot, observedAt };
}

const boundTimingBaselineSeconds = (run: DiagnosisRunRow | null) => {
  const value = Number(run?.timing_authority_baseline_seconds);
  return Number.isFinite(value) && value > 0 ? Math.max(1, Math.round(value)) : null;
};

const resolveBoundTimingAuthority = async ({
  run,
  studentId,
  topic,
  startingPhase,
}: {
  run: DiagnosisRunRow | null;
  studentId: string;
  topic: string;
  startingPhase: TopicPhase;
}): Promise<PersistedTpsTimerContract | null> => {
  const boundContractId = String(run?.timing_authority_contract_id || "").trim();
  if (boundContractId) {
    const bound = await loadTpsTimerContractById(boundContractId);
    if (!bound) {
      throw new Error("The Timer Contract bound to this diagnosis run is missing.");
    }
    if (
      String(bound.studentId) !== String(studentId) ||
      bound.topic.trim().toLowerCase() !== topic.trim().toLowerCase()
    ) {
      throw new Error("The Timer Contract bound to this diagnosis run does not match the student/topic.");
    }
    return bound;
  }

  if (run) return null;
  if (startingPhase !== "Controlled Discomfort" && startingPhase !== "Time Pressure Stability") {
    return null;
  }
  return loadLatestTpsTimerContract({ studentId, topic });
};

const responseForLegacyCompletedRun = (run: DiagnosisRunRow) => {
  const history = parseJsonValue<DiagnosisProbeResult[]>(run.probe_history, []);
  const storedDecision = parseJsonValue<Record<string, any>>(run.decision, {});
  const placementPhase = tryParsePhase(storedDecision.placementPhase);
  const stability = String(storedDecision.stability || "").trim();
  return {
    success: true,
    runId: run.id,
    finalized: true,
    sourceDrillId: run.source_drill_id || run.id,
    startingPhase: run.starting_phase,
    probeHistory: history,
    decision: {
      ...storedDecision,
      complete: true,
      placementPhase: placementPhase || storedDecision.placementPhase || run.starting_phase,
      stability: stability || null,
      timingBaseline: {
        requiredSampleCount: 3,
        sampleCount: 0,
        ready: false,
        baselineSeconds: null,
        source: "none",
      },
    },
    nextProbe: null,
    opportunityNumber: null,
    opportunityPurpose: null,
    timingAuthority: {
      mode: "none",
      requiredSampleCount: 3,
      sampleCount: 0,
      baselineReady: false,
      baselineSeconds: null,
      prescribedSeconds: null,
      contractId: null,
      legacyHistoricalRun: true,
    },
  };
};

const responseForReplay = (
  runId: string,
  replay: Extract<ReturnType<typeof replayEvidenceCompleteDiagnosis>, { ok: true }>,
  finalized: boolean,
  sourceDrillId?: string | null,
  timingAuthorityContractId?: string | null,
) => {
  const nextProbeId = replay.decision.nextProbeId;
  const probeOccurrenceNumber = nextProbeId
    ? replay.state.probeHistory.filter((row) => row.probeId === nextProbeId).length + 1
    : null;
  const opportunityNumber = nextProbeId
    ? replay.state.probeHistory.length + 1
    : null;
  const currentProbeTimingMode = nextProbeId
    ? isDiagnosisTimedProbe(nextProbeId)
      ? "timed"
      : isDiagnosisBaselineTimingOpportunity(nextProbeId)
        ? "passive_baseline"
        : "none"
    : "none";

  return {
    success: true,
    runId,
    finalized,
    sourceDrillId: sourceDrillId || null,
    startingPhase: replay.state.recommendedStartingPhase,
    probeHistory: replay.state.probeHistory,
    decision: replay.decision,
    nextProbe: replay.nextProbe,
    opportunityNumber,
    probeOccurrenceNumber,
    opportunityPurpose:
      nextProbeId && probeOccurrenceNumber
        ? getDiagnosisProbeOpportunityPurpose(nextProbeId, probeOccurrenceNumber)
        : null,
    timingAuthority: {
      mode: currentProbeTimingMode,
      requiredSampleCount: replay.decision.timingBaseline.requiredSampleCount,
      sampleCount: replay.decision.timingBaseline.sampleCount,
      baselineReady: replay.decision.timingBaseline.ready,
      baselineSeconds: replay.decision.timingBaseline.baselineSeconds,
      prescribedSeconds:
        currentProbeTimingMode === "timed"
          ? replay.decision.timingBaseline.baselineSeconds
          : null,
      contractId: timingAuthorityContractId || null,
      legacyHistoricalRun: false,
    },
  };
};

export function registerEvidenceCompleteDiagnosisRoutes(app: Express) {
  app.get("/api/tutor/evidence-complete-diagnosis/pending", isAuthenticated, async (req, res) => {
    try {
      const tutorId = requireTutor(req, res); if (!tutorId) return;
      const studentId = String(req.query.studentId || "").trim();
      const topic = String(req.query.topic || "").trim();
      const scheduledSessionId = String(req.query.scheduledSessionId || "").trim() || null;
      const requestedKind = String(req.query.sessionContextKind || "").trim() === "sandbox_entry_diagnosis"
        ? "sandbox_entry_diagnosis" : "intro";
      if (!studentId || !topic) return res.status(400).json({ message: "Student and topic are required." });
      const authority = await loadDiagnosisAuthority({ studentId, tutorId, topic, requestedKind, scheduledSessionId });
      if (!authority) return res.status(409).json({ message: requestedKind === "sandbox_entry_diagnosis"
        ? "The confirmed Sandbox entry lesson could not be verified for this student."
        : "The current parent-reported topic symptoms and starting recommendation could not be found. Refresh the student record before starting diagnosis." });
      const result = await pool.query(`SELECT id, decision, session_context, activity_kind, scheduled_session_id, probe_history FROM ${RUN_TABLE}
        WHERE tutor_id::text=$1 AND student_id::text=$2 AND lower(topic)=lower($3)
          AND status IN ('in_progress','blocked') ORDER BY created_at ASC LIMIT 1`, [tutorId,studentId,topic]);
      const pendingRun = result.rows[0];
      const authorityChanged = Boolean(pendingRun && !sameDiagnosisAuthority(pendingRun.decision, authority));
      if (authorityChanged) {
        await pool.query(`UPDATE ${RUN_TABLE} SET status='superseded', updated_at=NOW()
          WHERE id::text=$1::text AND status IN ('in_progress','blocked')`, [pendingRun.id]);
      }
      const pendingHistory = pendingRun
        ? parseJsonValue<DiagnosisProbeResult[]>(pendingRun.probe_history, [])
        : [];
      // A completed diagnosis can be saved by the server while its HTTP response
      // is still pending in the browser. After refresh, the client must restore
      // that same booking's completed result instead of starting an empty run.
      const completedResult = scheduledSessionId
        ? await pool.query(`SELECT id, decision, session_context, activity_kind, scheduled_session_id, probe_history
            FROM ${RUN_TABLE}
            WHERE tutor_id::text=$1 AND student_id::text=$2 AND lower(topic)=lower($3)
              AND status='completed' AND scheduled_session_id::text=$4::text
            ORDER BY completed_at DESC NULLS LAST, updated_at DESC LIMIT 1`,
            [tutorId, studentId, topic, scheduledSessionId])
        : { rows: [] as any[] };
      const completedRun = completedResult.rows[0];
      const emptyPendingRunForSameBooking = Boolean(
        pendingRun &&
        scheduledSessionId &&
        String(pendingRun.scheduled_session_id || "") === scheduledSessionId &&
        pendingHistory.length === 0,
      );
      const canRestoreCompletedRun = completedRun &&
        sameDiagnosisAuthority(completedRun.decision, authority) &&
        (!pendingRun || authorityChanged || emptyPendingRunForSameBooking);
      if (canRestoreCompletedRun) {
        if (emptyPendingRunForSameBooking) {
          await pool.query(`UPDATE ${RUN_TABLE} SET status='superseded', updated_at=NOW()
            WHERE id::text=$1::text AND status IN ('in_progress','blocked') AND probe_history='[]'::jsonb`,
            [pendingRun.id]);
        }
        const completedHistory = parseJsonValue<DiagnosisProbeResult[]>(completedRun.probe_history, []);
        return res.json({
          runId: completedRun.id,
          sessionContextKind: diagnosisSessionKindForPendingRun({
            decision: parseJsonValue(completedRun.decision, null),
            historyLength: completedHistory.length,
            scheduledSessionId: completedRun.scheduled_session_id || null,
            sessionContext: completedRun.session_context,
          }),
          activityKind: completedRun.activity_kind || null,
          startingPhase: authority.startingPhase,
          topicSymptoms: authority.symptoms,
          authorityChanged: false,
        });
      }
      const pendingSessionContextKind = pendingRun && !authorityChanged
        ? diagnosisSessionKindForPendingRun({
            decision: parseJsonValue(pendingRun.decision, null),
            historyLength: pendingHistory.length,
            scheduledSessionId: pendingRun.scheduled_session_id || null,
            sessionContext: pendingRun.session_context,
          })
        : null;
      return res.json({
        runId: authorityChanged ? null : pendingRun?.id || null,
        sessionContextKind: pendingSessionContextKind,
        activityKind: authorityChanged ? null : pendingRun?.activity_kind || null,
        startingPhase: authority.startingPhase,
        topicSymptoms: authority.symptoms,
        authorityChanged,
      });
    } catch (error) { return res.status(500).json({ message: "The pending diagnosis could not be restored." }); }
  });

  app.get(
    "/api/tutor/evidence-complete-diagnosis/:runId",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const tutorId = requireTutor(req, res);
        if (!tutorId) return;
        const runId = String(req.params.runId || "").trim();
        if (!isUuid(runId)) return res.status(400).json({ message: "Invalid diagnosis run ID" });

        const run = await loadDiagnosisRun(runId);
        if (!run) return res.status(404).json({ message: "Diagnosis run not found" });
        if (String(run.tutor_id) !== tutorId) {
          return res.status(403).json({ message: "Diagnosis run does not belong to this specialist" });
        }

        if (run.status === "completed") {
          return res.json(responseForLegacyCompletedRun(run));
        }

        const history = parseJsonValue<DiagnosisProbeResult[]>(run.probe_history, []);
        const boundContract = await resolveBoundTimingAuthority({
          run,
          studentId: run.student_id,
          topic: run.topic,
          startingPhase: run.starting_phase,
        });
        const sandboxScenarioDimensions = await loadSandboxScenarioReplayDimensions({
          runId: run.id, tutorId, studentId: run.student_id, probeHistory: history,
        });
        const replay = replayEvidenceCompleteDiagnosis(
          run.starting_phase,
          history,
          diagnosisReplayInheritedBaselineSeconds(run.id, boundContract?.baselineSourceEpochKey,
            boundContract?.baselineSeconds ?? boundTimingBaselineSeconds(run)),
          (() => { const context = diagnosisContinuationContext(parseJsonValue(run.decision, null), history.length, run.scheduled_session_id || null); return {
            legacyPrefixLength: context.legacyPrefixLength,
            sessionStarts: context.sessions.map(s => s.startProbeIndex),
            sandboxScenarioDimensions,
          }; })(),
        );
        if (replay.ok === false) {
          return res.status(409).json({ message: `Stored diagnosis evidence is invalid: ${replay.error}` });
        }

        return res.json(responseForReplay(
          run.id,
          replay,
          false,
          run.source_drill_id,
          boundContract?.contractId || run.timing_authority_contract_id || null,
        ));
      } catch (error) {
        console.error("[EVIDENCE_DIAGNOSIS] load failed", error);
        return res.status(500).json({ message: "Failed to load diagnosis run" });
      }
    },
  );

  app.post(
    "/api/tutor/evidence-complete-diagnosis",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const tutorId = requireTutor(req, res);
        if (!tutorId) return;

        const runId = String(req.body?.diagnosisRunId || "").trim();
        const studentId = String(req.body?.studentId || "").trim();
        const topic = String(req.body?.topic || "").trim();
        const startingPhase = tryParsePhase(req.body?.startingPhase);
        const scheduledSessionId = String(req.body?.scheduledSessionId || "").trim() || null;
        const requestedContext = String(req.body?.sessionContextKind || "").trim().toLowerCase();
        const requestedKind: DiagnosisSessionKind =
          requestedContext === "sandbox_entry_diagnosis"
            ? "sandbox_entry_diagnosis"
            : requestedContext === "handover"
              ? "handover"
              : requestedContext === "training"
                ? "training"
                : "intro";

        if (!isUuid(runId)) return res.status(400).json({ message: "A valid diagnosisRunId is required" });
        if (!studentId) return res.status(400).json({ message: "studentId is required" });
        if (!topic || topic.length > 200) return res.status(400).json({ message: "A valid diagnosis topic is required" });
        if (!startingPhase) return res.status(400).json({ message: "A valid starting phase is required" });

        let student = await storage.getStudent(studentId);
        if (
          student &&
          String(student.tutorId || "") !== tutorId &&
          requestedKind === "handover"
        ) {
          const repaired = await repairStudentTutorLinkFromHandoverAuthority({
            student,
            tutorId,
            studentId,
            scheduledSessionId,
          });
          if (repaired) {
            student = await storage.getStudent(studentId);
          }
        }
        if (!student || String(student.tutorId || "") !== tutorId) {
          return res.status(403).json({ message: "Student does not belong to this specialist" });
        }
        if (!(await assignmentIsAccepted(student, tutorId))) {
          return res.status(403).json({ message: "Accept this assignment before running diagnosis" });
        }

        const diagnosisAuthority = await loadDiagnosisAuthority({ studentId, tutorId, topic, requestedKind, scheduledSessionId });
        if (!diagnosisAuthority) return res.status(409).json({ message: requestedKind === "sandbox_entry_diagnosis"
          ? "The confirmed Sandbox entry lesson could not be verified for this student."
          : "The current parent-reported topic symptoms and starting recommendation could not be found. Refresh the student record before starting diagnosis." });
        if (startingPhase !== diagnosisAuthority.startingPhase) {
          return res.status(409).json({ message: diagnosisAuthority.kind === "parent_report"
            ? "The parent report has changed. Restart diagnosis so the latest parent-reported starting signal is used."
            : "The Sandbox entry diagnosis must start from its neutral Clarity baseline." });
        }

        const existingRun = await loadDiagnosisRun(runId);
        if (!existingRun) {
          const pending = await pool.query(`SELECT id FROM ${RUN_TABLE} WHERE tutor_id::text=$1 AND student_id::text=$2
            AND lower(topic)=lower($3) AND status IN ('in_progress','blocked') AND id::text<>$4::text ORDER BY created_at ASC LIMIT 1`, [tutorId,studentId,topic,runId]);
          if (pending.rows[0]) return res.status(409).json({ message: "Resume the existing diagnosis and its preserved evidence before starting another run.", runId: pending.rows[0].id });
        }
        const storedHistoryForReplay = existingRun ? parseJsonValue<DiagnosisProbeResult[]>(existingRun.probe_history, []) : [];
        const previousDecision = existingRun ? parseJsonValue<any>(existingRun.decision, null) : null;
        const canAdoptEmptyUnboundSandboxEntryRun = !!existingRun &&
          existingRun.status !== "completed" &&
          existingRun.session_context === "intro" &&
          !existingRun.scheduled_session_id &&
          storedHistoryForReplay.length === 0 &&
          requestedKind === "sandbox_entry_diagnosis" &&
          !!scheduledSessionId;
        let continuationContext = diagnosisContinuationContext(previousDecision, storedHistoryForReplay.length, existingRun?.scheduled_session_id || scheduledSessionId);
        continuationContext = bindDiagnosisOpportunitySession({
          context: continuationContext,
          scheduledSessionId: !existingRun || existingRun.scheduled_session_id || canAdoptEmptyUnboundSandboxEntryRun
            ? scheduledSessionId : null,
          sessionKind: requestedKind,
          historyLength: storedHistoryForReplay.length,
          decision: previousDecision || { complete: false, nextProbeId: "clarity.recognition" },
        });
        const currentSessionId = continuationContext.sessions.at(-1)?.scheduledSessionId || null;
        const continuingInNewSession = !!existingRun && !!scheduledSessionId && scheduledSessionId !== currentSessionId;
        // A run created by the earlier broken Sandbox entry flow may already be
        // bound to the Training container but have no submitted evidence. Permit
        // only that empty, same-booking run to adopt the explicit entry activity.
        const canUpgradeEmptySandboxEntryRun = !!existingRun &&
          existingRun.status !== "completed" &&
          existingRun.session_context === "active_training" &&
          storedHistoryForReplay.length === 0 &&
          requestedKind === "sandbox_entry_diagnosis" &&
          !!scheduledSessionId &&
          String(existingRun.scheduled_session_id || "") === scheduledSessionId;
        if (existingRun && existingRun.status !== "completed" &&
            !sameDiagnosisAuthority(existingRun.decision, diagnosisAuthority)) {
          await pool.query(`UPDATE ${RUN_TABLE} SET status='superseded', updated_at=NOW()
            WHERE id::text=$1::text AND status IN ('in_progress','blocked')`, [runId]);
          return res.status(409).json({ message: "The parent report changed after diagnosis was opened. The previous run has been superseded; start again to use the latest parent report." });
        }
        if (existingRun) {
          const identityMismatch =
            String(existingRun.student_id) !== studentId ||
            String(existingRun.tutor_id) !== tutorId ||
            String(existingRun.topic).trim().toLowerCase() !== topic.toLowerCase() ||
            existingRun.starting_phase !== startingPhase;
          if (identityMismatch) {
            return res.status(409).json({ message: "Diagnosis run identity cannot be reassigned" });
          }
          if (existingRun.status === "completed" && scheduledSessionId && scheduledSessionId !== currentSessionId) {
            return res.status(409).json({ message: "A completed diagnosis cannot be reassigned to another lesson." });
          }
          const submittedContext = String(req.body?.sessionContextKind || "").trim().toLowerCase();
          const expectedContext = canUpgradeEmptySandboxEntryRun
            ? "sandbox_entry_diagnosis"
            : continuationContext.sessions.at(-1)?.sessionKind ||
              (existingRun.session_context === "sandbox_entry_diagnosis" ? "sandbox_entry_diagnosis" :
                existingRun.session_context === "active_training" ? "training" :
                existingRun.session_context === "handover_verification" ? "handover" : "intro");
          if (submittedContext && !continuingInNewSession && submittedContext !== expectedContext) {
            return res.status(409).json({ message: "Diagnosis session context cannot be reassigned." });
          }

          if (existingRun.status === "completed") {
            if (
              isScheduledTrainingRediagnosisRun(existingRun) &&
              existingRun.scheduled_session_id
            ) {
              await completeScheduledTrainingSessionAfterDiagnosis({
                scheduledSessionId: String(existingRun.scheduled_session_id),
                tutorId,
                studentId,
                completedAt: existingRun.completed_at || null,
                runId,
              });
            }
            if (existingRun.timing_policy_version !== 1) {
              return res.json(responseForLegacyCompletedRun(existingRun));
            }
            const storedHistory = parseJsonValue<DiagnosisProbeResult[]>(existingRun.probe_history, []);
            const completedBoundContract = await resolveBoundTimingAuthority({
              run: existingRun,
              studentId,
              topic,
              startingPhase,
            });
            const completedSandboxScenarioDimensions = await loadSandboxScenarioReplayDimensions({
              runId, tutorId, studentId, probeHistory: storedHistory,
            });
            const storedReplay = replayEvidenceCompleteDiagnosis(
              existingRun.starting_phase,
              storedHistory,
              completedBoundContract?.baselineSeconds ??
                boundTimingBaselineSeconds(existingRun),
              { sandboxScenarioDimensions: completedSandboxScenarioDimensions },
            );
            if (storedReplay.ok === false) {
              return res.status(409).json({ message: "Completed diagnosis evidence is internally inconsistent" });
            }
            return res.json(responseForReplay(
              runId,
              storedReplay,
              true,
              existingRun.source_drill_id || runId,
              completedBoundContract?.contractId ||
                existingRun.timing_authority_contract_id ||
                null,
            ));
          }
        }

        const preexistingTimingContract = await resolveBoundTimingAuthority({
          run: existingRun,
          studentId,
          topic,
          startingPhase,
        });
        const sandboxScenarioDimensions = await loadSandboxScenarioReplayDimensions({
          runId, tutorId, studentId, probeHistory: storedHistoryForReplay,
        });
        if (continuingInNewSession) {
          const prior = replayEvidenceCompleteDiagnosis(startingPhase, storedHistoryForReplay,
            diagnosisReplayInheritedBaselineSeconds(runId, preexistingTimingContract?.baselineSourceEpochKey,
              preexistingTimingContract?.baselineSeconds ?? boundTimingBaselineSeconds(existingRun)),
            {
              legacyPrefixLength: continuationContext.legacyPrefixLength,
              sessionStarts: continuationContext.sessions.map(s => s.startProbeIndex),
              sandboxScenarioDimensions,
            });
          if (prior.ok === false) return res.status(409).json({ message: prior.error });
          // Opening a new lesson does not append a response or manufacture a placement.
          if (!prior.decision.complete) continuationContext = await authorizeDiagnosisContinuation({ tutorId, studentId,
            scheduledSessionId: scheduledSessionId!, context: continuationContext,
            historyLength: storedHistoryForReplay.length, decision: prior.decision }, pool);
        }
        const submittedProbeHistory = req.body?.probeHistory || [];
        const submittedSandboxScenarioDimensions = await loadSandboxScenarioReplayDimensions({
          runId, tutorId, studentId, probeHistory: submittedProbeHistory,
        });
        const replay = replayEvidenceCompleteDiagnosis(
          startingPhase,
          submittedProbeHistory,
          diagnosisReplayInheritedBaselineSeconds(runId, preexistingTimingContract?.baselineSourceEpochKey,
            preexistingTimingContract?.baselineSeconds ?? boundTimingBaselineSeconds(existingRun)),
          {
            legacyPrefixLength: continuationContext.legacyPrefixLength,
            sessionStarts: continuationContext.sessions.map(s => s.startProbeIndex),
            sandboxScenarioDimensions: submittedSandboxScenarioDimensions,
          },
        );
        if (replay.ok === false) {
          return res.status(400).json({
            message: replay.error,
            failedAtProbeIndex: replay.failedAtProbeIndex ?? null,
          });
        }

        const passiveTimingLineageError =
          await validateDiagnosisPassiveTimingAttemptLineage({
            studentId,
            topic,
            runId,
            probeHistory: replay.state.probeHistory as Array<Record<string, any>>,
          });
        if (passiveTimingLineageError) {
          return res.status(409).json({
            code: "TPS_PASSIVE_TIMING_LINEAGE_INVALID",
            message: passiveTimingLineageError,
          });
        }

        if (existingRun) {
          const storedHistory = parseJsonValue<DiagnosisProbeResult[]>(existingRun.probe_history, []);
          const prefixError = assertHistoryPrefix(storedHistory, replay.state.probeHistory);
          if (prefixError) return res.status(409).json({ message: prefixError });
        }

        let effectiveTimingContract = preexistingTimingContract;
        if (
          !effectiveTimingContract &&
          replay.decision.timingBaseline.ready &&
          replay.decision.timingBaseline.source === "diagnosis_run"
        ) {
          const diagnosisContract = deriveDiagnosisTpsTimerContract({
            state: replay.state,
            studentId,
            topic,
            sourceEpochKey: `diagnosis-v1:${runId}`,
            baselineGroupId: `diagnosis:${runId}`,
          });
          if (!diagnosisContract) {
            return res.status(409).json({
              message:
                "Diagnosis timing evidence reports ready but the Timer Contract could not be derived. Do not run a timed probe.",
            });
          }
          effectiveTimingContract = await persistTpsTimerContract({
            contract: diagnosisContract,
            tutorId,
          });
        }

        const effectiveTimingContractId =
          effectiveTimingContract?.contractId ||
          existingRun?.timing_authority_contract_id ||
          null;
        const effectiveTimingBaselineSeconds =
          effectiveTimingContract?.baselineSeconds ??
          boundTimingBaselineSeconds(existingRun);

        const effectiveScheduledSessionId =
          String(continuationContext.sessions.at(-1)?.scheduledSessionId || existingRun?.scheduled_session_id || scheduledSessionId || "").trim() || null;
        const effectiveRequestedKind =
          continuationContext.sessions.length > 1 ? (continuationContext.sessions.at(-1)?.sessionKind || requestedKind) :
          canAdoptEmptyUnboundSandboxEntryRun ? "sandbox_entry_diagnosis" as const :
          canUpgradeEmptySandboxEntryRun || existingRun?.session_context === "sandbox_entry_diagnosis"
            ? "sandbox_entry_diagnosis" as const
            : existingRun?.session_container === "handover_session" ||
              existingRun?.session_context === "handover_verification"
              ? "handover" as const
              : existingRun?.session_container === "scheduled_training_session" ||
                  existingRun?.session_context === "active_training"
                ? "training" as const
                : existingRun?.session_container === "intro_session" ||
                    existingRun?.session_context === "intro"
                  ? "intro" as const
                  : requestedKind;

        const sessionResult = await resolveSessionContext({
          tutorId,
          studentId,
          scheduledSessionId: effectiveScheduledSessionId,
          requestedKind: effectiveRequestedKind,
        });
        if (sessionResult.error) {
          return res.status(400).json({ message: sessionResult.error });
        }

        const runStatus = replay.decision.complete
          ? "in_progress"
          : replay.decision.nextProbeId
            ? "in_progress"
            : "blocked";

        await saveDiagnosisRun({
          runId,
          studentId,
          tutorId,
          topic,
          startingPhase,
          scheduledSessionId: existingRun?.scheduled_session_id || sessionResult.scheduledSessionId,
          sessionContext: canAdoptEmptyUnboundSandboxEntryRun || canUpgradeEmptySandboxEntryRun
            ? "sandbox_entry_diagnosis"
            : existingRun?.session_context || sessionResult.sessionContext,
          status: runStatus,
          probeHistory: replay.state.probeHistory,
          decision: attachDiagnosisAuthority(diagnosisDecisionWithContext(replay.decision, continuationContext, previousDecision), diagnosisAuthority),
          timingPolicyVersion: 1,
          timingAuthorityContractId: effectiveTimingContractId,
          timingAuthorityBaselineSeconds: effectiveTimingBaselineSeconds,
        });

        if (!replay.decision.complete) {
          return res.json(
            responseForReplay(
              runId,
              replay,
              false,
              null,
              effectiveTimingContractId,
            ),
          );
        }

        const finalized = await ensureIntroDrill({
          runId,
          studentId,
          tutorId,
          topic,
          startingPhase,
          scheduledSessionId: sessionResult.scheduledSessionId,
          sessionKind: sessionResult.sessionKind,
          replay,
          timingAuthorityContract: effectiveTimingContract,
        });

        await saveDiagnosisRun({
          runId,
          studentId,
          tutorId,
          topic,
          startingPhase,
          scheduledSessionId: existingRun?.scheduled_session_id || sessionResult.scheduledSessionId,
          sessionContext: canUpgradeEmptySandboxEntryRun
            ? "sandbox_entry_diagnosis"
            : existingRun?.session_context || sessionResult.sessionContext,
          status: "completed",
          probeHistory: replay.state.probeHistory,
          decision: attachDiagnosisAuthority(diagnosisDecisionWithContext(replay.decision, continuationContext, previousDecision), diagnosisAuthority),
          sourceDrillId: runId,
          completedAt: finalized.observedAt,
          timingPolicyVersion: 1,
          timingAuthorityContractId: effectiveTimingContractId,
          timingAuthorityBaselineSeconds: effectiveTimingBaselineSeconds,
        });

        if (
          sessionResult.sessionContainer === "scheduled_training_session" &&
          sessionResult.activityKind === "targeted_rediagnosis"
        ) {
          await completeScheduledTrainingSessionAfterDiagnosis({
            scheduledSessionId: sessionResult.scheduledSessionId,
            tutorId,
            studentId,
            completedAt: finalized.observedAt,
            runId,
          });
        }

        return res.json({
          ...responseForReplay(
            runId,
            replay,
            true,
            runId,
            effectiveTimingContractId,
          ),
          summary: finalized.summary,
          responseSnapshot: finalized.responseSnapshot,
        });
      } catch (error) {
        console.error("[EVIDENCE_DIAGNOSIS] submission failed", error);
        return res.status((error as any)?.status || 500).json({
          message: error instanceof Error ? error.message : "Failed to process diagnosis evidence",
        });
      }
    },
  );
}
