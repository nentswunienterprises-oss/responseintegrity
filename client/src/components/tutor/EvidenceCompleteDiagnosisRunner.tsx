import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate, useParams, useSearchParams } from "react-router-dom";
import { API_URL } from "@/lib/config";
import { getAuthMode } from "@/lib/authMode";
import { supabase } from "@/lib/supabaseClient";
import { LiveSandboxStudentResponse } from "./TrainingLiveDeliveryUi";
import {
  DIAGNOSIS_PROBES,
  DIAGNOSIS_PROBE_EXECUTION_PROTOCOLS,
  type DiagnosisDimensionId,
  type DiagnosisProbeDefinition,
  getDiagnosisPhaseSupportEvidence,
  type DiagnosisProbeResult,
  type DiagnosisSupportEvent,
  type EvidenceCompleteDiagnosisDecision,
} from "@shared/evidenceCompleteDiagnosis";
import {
  DIAGNOSIS_OBSERVATION_MATRIX,
  DIAGNOSIS_STABILITY_MEANINGS,
  type DiagnosisObservationOption,
} from "@shared/diagnosisObservationMatrix";
import { NEXT_ACTION_ENGINE, tryParsePhase, type TopicPhase } from "@shared/topicConditioningEngine";
import { getResponseSymptomLabels } from "@shared/responseSymptomMapping";
import {
  buildPassiveExecutionTimingEvidence,
  buildTimedExecutionEvidence,
  TPS_REPLACEMENT_CONDITION_FRESH_PREPARED_EQUIVALENT,
  type PassiveExecutionTimingEvidenceV1,
  type TimedExecutionEvidenceV1,
  type TpsPassiveAttemptEvidenceRefV1,
  type TpsPassiveAttemptSubmissionV1,
} from "@shared/tpsTimingContract";

type DiagnosisApiResponse = {
  success: boolean;
  runId: string;
  finalized: boolean;
  startingPhase?: TopicPhase;
  sourceDrillId?: string | null;
  probeHistory: DiagnosisProbeResult[];
  decision: EvidenceCompleteDiagnosisDecision;
  nextProbe: DiagnosisProbeDefinition | null;
  opportunityNumber: number | null;
  opportunityPurpose: string | null;
  summary?: Record<string, unknown>;
  timingAuthority?: {
    mode: "none" | "passive_baseline" | "timed";
    requiredSampleCount: number;
    sampleCount: number;
    baselineReady: boolean;
    baselineSeconds: number | null;
    prescribedSeconds: number | null;
  };
};

type DiagnosisRuntimeAuthority = {
  assignmentId: string | null;
  operationalMode: string;
};

type SandboxDiagnosisSimulation = {
  scope: "diagnosis";
  trajectoryId: string;
  bankVersion: number;
  sessionNumber: number;
  probeId: string;
  sequenceNumber: number;
  formId: string;
  studentBehavior: string;
  observedDimensions: DiagnosisDimensionId[];
  simulatedElapsedSeconds: number;
  studentStateAuthoritative: false;
  evidenceScope: "sandbox";
};

type ActiveDiagnosisPassiveAttempt = {
  attemptId: string;
  sourceContextId: string;
  sourceItemId: string;
  slotNumber: number;
  attemptNumber: number;
  startedAt: string;
  replacementForAttemptId: string | null;
  frozenAttempt: TpsPassiveAttemptSubmissionV1 | null;
};

type DiagnosisPassiveReplacementState = {
  nextAttemptNumber: number;
  replacementForAttemptId: string;
  freshPreparedEquivalentConfirmed: boolean;
};

const parseStoredDiagnosisReplacement = (
  raw: string | null,
): DiagnosisPassiveReplacementState | null => {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw) as Partial<DiagnosisPassiveReplacementState>;
    const nextAttemptNumber = Number(parsed.nextAttemptNumber);
    const replacementForAttemptId = String(parsed.replacementForAttemptId || "").trim();
    if (!Number.isInteger(nextAttemptNumber) || nextAttemptNumber < 2 || !replacementForAttemptId) {
      return null;
    }
    return {
      nextAttemptNumber,
      replacementForAttemptId,
      freshPreparedEquivalentConfirmed: false,
    };
  } catch {
    return null;
  }
};

const createTimingAttemptId = () =>
  globalThis.crypto?.randomUUID?.() ||
  `ri-dx-timing-${Date.now()}-${Math.random().toString(36).slice(2)}`;

const SUPPORT_OPTIONS: Array<{
  value: DiagnosisSupportEvent;
  title: string;
  detail: string;
  contaminated: boolean;
}> = [
  {
    value: "none",
    title: "No intervention",
    detail: "You followed only the system-prescribed probe script and added no mathematical help, confirmation, correction, or rescue.",
    contaminated: false,
  },
  {
    value: "neutral_clarification",
    title: "Neutral clarification only",
    detail: "You clarified wording without supplying mathematical content, a method, a step, or an answer.",
    contaminated: false,
  },
  {
    value: "first_step_confirmation",
    title: "First-step confirmation happened",
    detail: "Record this honestly. The system will preserve the opportunity for audit but will not use it as clean baseline evidence.",
    contaminated: true,
  },
  {
    value: "teaching",
    title: "Teaching, correction, or rescue happened",
    detail: "Record this honestly. The system will preserve the opportunity but will request clean evidence rather than treating post-support behavior as baseline capability.",
    contaminated: true,
  },
];

const PHASE_ORDER: TopicPhase[] = [
  "Clarity",
  "Structured Execution",
  "Controlled Discomfort",
  "Time Pressure Stability",
];

const QUESTION_DIMENSIONS: Record<DiagnosisProbeResult["probeId"], DiagnosisDimensionId[]> = {
  "stack.timed_challenge": [
    "clarity.vocabulary", "clarity.method", "clarity.reason", "clarity.immediate_apply",
    "execution.start", "execution.step_discipline", "execution.independence",
    "difficulty.initial_response", "difficulty.first_step_control", "difficulty.tolerance",
    "difficulty.rescue_dependence", "time.start", "time.structure", "time.pace",
    "time.completion_integrity",
  ],
  "stack.challenge_no_timer": [
    "difficulty.initial_response", "difficulty.first_step_control",
    "difficulty.tolerance", "difficulty.rescue_dependence",
  ],
  "stack.normal_independent": [
    "execution.start", "execution.step_discipline", "execution.independence",
  ],
  "clarity.recognition": [
    "clarity.vocabulary", "clarity.method", "clarity.reason", "clarity.immediate_apply",
  ],
  "execution.repeatability": ["execution.repeatability"],
  "difficulty.recovery": [
    "difficulty.tolerance", "difficulty.rescue_dependence",
  ],
  "time.consistency": [
    "time.start", "time.structure", "time.pace", "time.completion_integrity",
  ],
};

function describePreviousOpportunity(
  history: DiagnosisProbeResult[],
  currentProbe: DiagnosisProbeDefinition | null,
): string {
  const previous = history[history.length - 1];
  if (!previous) {
    return "This is the first opportunity in this diagnosis. There is no earlier response to explain the next step. This opportunity establishes the first evidence.";
  }

  const previousProbe = DIAGNOSIS_PROBES[previous.probeId];
  const relevantDimensions = new Set(QUESTION_DIMENSIONS[previous.probeId]);
  const findings = previous.observations
    .filter((observation) => relevantDimensions.has(observation.dimensionId))
    .map((observation) => {
      const dimension = DIAGNOSIS_OBSERVATION_MATRIX[observation.dimensionId];
      const selected = dimension?.options.find((option) => option.id === observation.behaviorId);
      const confoundedNarratives: Partial<Record<DiagnosisDimensionId, string>> = {
        "clarity.vocabulary": "The task did not give us a reliable view of whether the student could recognise the important mathematical language and symbols.",
        "clarity.method": "The task did not give us a reliable view of whether the student could choose an appropriate method independently.",
        "clarity.reason": "The task did not give us a reliable view of whether the student could explain why the method fits.",
        "clarity.immediate_apply": "The response did not let us establish whether the student could turn their understanding into an independent first action.",
        "execution.start": "The conditions did not let us establish whether the student could begin independently.",
        "execution.step_discipline": "The response did not give us a reliable view of whether the student could maintain the method from one step to the next.",
        "execution.repeatability": "There was not enough comparable evidence to establish whether the student could repeat the earlier method.",
        "execution.independence": "The conditions did not let us establish whether the student could carry the work without help.",
        "difficulty.initial_response": "The task did not give us a reliable view of how the student responded at the first point of difficulty.",
        "difficulty.first_step_control": "The conditions did not let us establish whether the student could make a controlled first move when the work became difficult.",
        "difficulty.tolerance": "The task did not give us a reliable view of whether the student could stay engaged and recover through difficulty.",
        "difficulty.rescue_dependence": "We could not reliably establish whether the student would continue independently when they became stuck.",
        "time.start": "The conditions did not let us establish whether the student could begin in a controlled way under time pressure.",
        "time.structure": "The response did not give us a reliable view of whether the student could maintain the method under time pressure.",
        "time.pace": "The response did not give us a reliable view of whether the student could regulate their pace under time pressure.",
        "time.completion_integrity": "The task did not give us a reliable view of whether the student could complete the work while preserving the method."
      };
      return selected && selected.behaviorClass !== "not_observed"
        ? {
            detail: selected.behaviorClass === "confounded"
              ? confoundedNarratives[observation.dimensionId] || selected.detail
              : selected.detail,
            behaviorClass: selected.behaviorClass,
          }
        : null;
    })
    .filter((item): item is NonNullable<typeof item> => item !== null);

  const contaminated = previous.supportEvent === "first_step_confirmation" ||
    previous.supportEvent === "teaching";
  const observedBehaviour = findings
    .map((item) => item.detail.trim())
    .filter(Boolean)
    .join(" ");

  const resultMeaning = contaminated
    ? "However, assistance or teaching changed the conditions of the task. We can describe what happened, but we cannot use this response as clean evidence of how the student would have managed independently."
    : findings.some((item) => item.behaviorClass === "confounded")
      ? "Part of the response could not be interpreted reliably, so the previous opportunity does not yet establish whether this capability holds independently."
      : findings.some((item) => item.behaviorClass === "breakdown")
        ? "This indicates that the student’s response broke down under the condition being tested."
        : findings.some((item) => item.behaviorClass === "conditional" || item.behaviorClass === "near_stable")
          ? "The response showed some capability, but it was not yet consistent enough to conclude that the student can rely on it under this condition."
          : findings.length
            ? "The observed response supports the conclusion that this part of the capability held under the condition being tested."
            : "The previous response did not provide enough interpretable evidence to resolve the question.";

  const nextStep = currentProbe
    ? ({
        "stack.normal_independent": "The next opportunity removes difficulty and time pressure. This helps establish whether the student can begin and carry a familiar method independently without the added demand that may have disrupted the earlier response.",
        "clarity.recognition": "The next opportunity steps back from execution and looks directly at whether the student understands the mathematical language, can choose an appropriate method, and can explain why it fits.",
        "stack.challenge_no_timer": "The next opportunity removes the timer while keeping the work difficult. This helps establish whether difficulty itself is changing the student’s response.",
        "difficulty.recovery": "The next opportunity presents another difficult task without rescue. This gives us a further chance to see whether the student can stay engaged, recover when stuck, or begins to struggle.",
        "execution.repeatability": "The next opportunity gives the student a comparable task. This helps establish whether the earlier independent method can be repeated without prompting.",
        "stack.timed_challenge": "The next opportunity introduces controlled time pressure. This helps establish whether the structure seen without that pressure remains intact when time becomes a demand.",
        "time.consistency": "The next opportunity checks the timed response again on a comparable independent task, so we can see whether the earlier pattern is repeatable.",
      } as Record<DiagnosisProbeDefinition["id"], string>)[currentProbe.id]
    : "The system will use this result to identify the smallest remaining question needed before confirming a starting point.";

  const previousQuestion = "The previous opportunity asked, “" + previousProbe.evidenceQuestion + "”.";
  const resultNarrative = observedBehaviour
    ? observedBehaviour + " " + resultMeaning
    : resultMeaning;
  const currentQuestion = currentProbe
    ? " The current opportunity now asks, “" + currentProbe.evidenceQuestion + "”."
    : "";

  return previousQuestion + " " + resultNarrative + " " + nextStep + currentQuestion;
}

const createRunId = () => {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  throw new Error("This browser cannot create a secure diagnosis run ID.");
};

const buildStorageKey = (
  studentId: string,
  topic: string,
  scheduledSessionId: string | null,
) =>
  [
    "ri-evidence-diagnosis",
    studentId,
    topic.trim().toLowerCase(),
    scheduledSessionId || "unscheduled",
  ].join(":");

async function authHeaders() {
  const authMode = await getAuthMode();
  const headers: HeadersInit = { "Content-Type": "application/json" };

  if (!authMode.dbSessionAuthMode) {
    const {
      data: { session },
    } = await supabase.auth.getSession();
    if (session?.access_token) {
      headers.Authorization = `Bearer ${session.access_token}`;
    }
  }

  return headers;
}

export default function EvidenceCompleteDiagnosisRunner() {
  const { studentId = "" } = useParams();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const requestedTopic = String(searchParams.get("topic") || "").trim();
  const requestedTopicIndex = Math.max(0, Number(searchParams.get("topicIndex") || 0));
  const diagnosisTopics = (() => {
    const raw = String(searchParams.get("topics") || "").trim();
    if (!raw) return requestedTopic ? [requestedTopic] : [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean))).slice(0, 2);
      }
    } catch {
      // Older launch links may encode the selected topics as a comma-separated list.
    }
    return Array.from(new Set(raw.split(",").map((value) => value.trim()).filter(Boolean))).slice(0, 2);
  })();
  const topic = diagnosisTopics[requestedTopicIndex] || requestedTopic;
  const requestedContext = String(
    searchParams.get("sessionContextKind") || searchParams.get("context") || "intro",
  ).trim().toLowerCase();
  const topicStartingPhases = (() => {
    try {
      const parsed = JSON.parse(searchParams.get("topicPhases") || "[]");
      return Array.isArray(parsed)
        ? parsed.map((value) => tryParsePhase(String(value || "")))
        : [];
    } catch {
      return [];
    }
  })();
  // URL phase and symptom values are legacy fallbacks only.
  // The authenticated server resolves the authoritative topic report from the parent enrollment.
  const startingSignalPhase =
    tryParsePhase(searchParams.get("phase")) ||
    (requestedContext === "intro" ||
    requestedContext === "sandbox_entry_diagnosis" ||
    !requestedContext
      ? topicStartingPhases[requestedTopicIndex] || null
      : null);
  const topicReportedSymptoms = (() => {
    try {
      const parsed = JSON.parse(searchParams.get("topicSymptoms") || "[]");
      const selected = Array.isArray(parsed) ? parsed[requestedTopicIndex] : [];
      return Array.isArray(selected)
        ? selected.map((value) => String(value || "").trim()).filter(Boolean)
        : [];
    } catch {
      return [];
    }
  })();
  const startingPhase = startingSignalPhase || "Structured Execution";
  const scheduledSessionId =
    String(searchParams.get("scheduledSessionId") || "").trim() || null;
  const requestedSessionContext = String(
    searchParams.get("sessionContextKind") ||
      searchParams.get("context") ||
      "",
  )
    .trim()
    .toLowerCase();
  const sessionContextKind =
    requestedSessionContext === "sandbox_entry_diagnosis"
      ? "sandbox_entry_diagnosis"
      : requestedSessionContext === "handover"
        ? "handover"
        : requestedSessionContext === "training"
          ? "training"
          : "intro";
  const storageKey = useMemo(
    () => buildStorageKey(studentId, topic, scheduledSessionId),
    [studentId, topic, scheduledSessionId],
  );

  const [runId, setRunId] = useState<string | null>(null);
  const [effectiveSessionContextKind, setEffectiveSessionContextKind] = useState(sessionContextKind);
  const sessionContextKindRef = useRef(sessionContextKind);
  const isTargetedHandoverRediagnosis = effectiveSessionContextKind === "handover";
  const isEntryDiagnosisActivity =
    effectiveSessionContextKind === "intro" || effectiveSessionContextKind === "sandbox_entry_diagnosis";
  const [apiState, setApiState] = useState<DiagnosisApiResponse | null>(null);
  const [parentReportedSymptoms, setParentReportedSymptoms] = useState<string[]>(topicReportedSymptoms);
  const [runtimeAuthority, setRuntimeAuthority] =
    useState<DiagnosisRuntimeAuthority | null>(null);
  const [sandboxSimulation, setSandboxSimulation] =
    useState<SandboxDiagnosisSimulation | null>(null);
  const [observations, setObservations] = useState<
    Partial<Record<DiagnosisDimensionId, string>>
  >({});
  const [supportEvent, setSupportEvent] =
    useState<DiagnosisSupportEvent>("none");
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [sandboxSimulationLoading, setSandboxSimulationLoading] = useState(false);
  const [sandboxSimulationLoadError, setSandboxSimulationLoadError] =
    useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [opportunityStarted, setOpportunityStarted] = useState(false);
  const [executionFinished, setExecutionFinished] = useState(false);
  const [activeObservationIndex, setActiveObservationIndex] = useState(0);
  const [confirmStep, setConfirmStep] = useState(false);
  const opportunityStartedAtRef = useRef<string | null>(null);
  const [passiveTiming, setPassiveTiming] =
    useState<PassiveExecutionTimingEvidenceV1 | null>(null);
  const [passiveTimingAttempt, setPassiveTimingAttempt] =
    useState<TpsPassiveAttemptEvidenceRefV1 | null>(null);
  const [activePassiveAttempt, setActivePassiveAttempt] =
    useState<ActiveDiagnosisPassiveAttempt | null>(null);
  const [passiveReplacement, setPassiveReplacement] =
    useState<DiagnosisPassiveReplacementState | null>(null);
  const [passiveAttemptPersisting, setPassiveAttemptPersisting] =
    useState(false);
  const [passiveTimingNotice, setPassiveTimingNotice] =
    useState<string | null>(null);
  const passiveFinalizingRef = useRef(false);
  const [timedTiming, setTimedTiming] =
    useState<TimedExecutionEvidenceV1 | null>(null);
  const [timerNowMs, setTimerNowMs] = useState(() => Date.now());

  const loadRuntimeAuthority = async (): Promise<DiagnosisRuntimeAuthority> => {
    const headers = await authHeaders();
    const response = await fetch(`${API_URL}/api/tutor/runtime-mode`, {
      headers,
      credentials: "include",
      cache: "no-store",
    });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message ||
          `Failed to verify Specialist runtime mode (${response.status})`,
      );
    }
    return {
      assignmentId: body?.assignmentId ? String(body.assignmentId) : null,
      operationalMode: String(body?.operationalMode || "training")
        .trim()
        .toLowerCase(),
    };
  };

  const loadSandboxSimulation = async ({
    runtime,
    id,
    state,
  }: {
    runtime: DiagnosisRuntimeAuthority;
    id: string;
    state: DiagnosisApiResponse;
  }): Promise<SandboxDiagnosisSimulation | null> => {
    const nextProbe = state.nextProbe;
    if (
      runtime.operationalMode !== "sandbox" ||
      !runtime.assignmentId ||
      !nextProbe ||
      state.finalized
    ) {
      return null;
    }

    const params = new URLSearchParams({
      tutorAssignmentId: runtime.assignmentId,
      studentId,
      scope: "diagnosis",
      sourceContextId: id,
      topic,
      startingPhase: state.startingPhase || startingPhase,
      sequenceNumber: String(
        state.opportunityNumber || state.probeHistory.length + 1,
      ),
      probeId: nextProbe.id,
    });
    const headers = await authHeaders();
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 20_000);
    let response: Response;
    try {
      response = await fetch(
        `${API_URL}/api/tutor/sandbox-live-evidence?${params.toString()}`,
        {
          headers,
          credentials: "include",
          cache: "no-store",
          signal: controller.signal,
        },
      );
    } catch (fetchError) {
      if (controller.signal.aborted) {
        throw new Error(
          "The opportunity was saved, but preparing the next Sandbox response timed out. Retry loading it; the saved evidence is preserved.",
        );
      }
      throw fetchError;
    } finally {
      window.clearTimeout(timeoutId);
    }
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message ||
          "Sandbox simulated student behavior could not be prepared.",
      );
    }
    return body as SandboxDiagnosisSimulation;
  };

  const recordSandboxSimulation = async ({
    runtime,
    simulation,
    observations: submittedObservations,
    submittedSupportEvent,
  }: {
    runtime: DiagnosisRuntimeAuthority;
    simulation: SandboxDiagnosisSimulation;
    observations: Array<{ dimensionId: string; behaviorId: string }>;
    submittedSupportEvent: DiagnosisSupportEvent;
  }) => {
    if (runtime.operationalMode !== "sandbox" || !runtime.assignmentId) return;

    const headers = await authHeaders();
    const response = await fetch(
      `${API_URL}/api/tutor/sandbox-live-evidence`,
      {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          tutorAssignmentId: runtime.assignmentId,
          studentId,
          scope: "diagnosis",
          sourceContextId: runId,
          topic,
          startingPhase: apiState?.startingPhase || startingPhase,
          sequenceNumber: simulation.sequenceNumber,
          probeId: simulation.probeId,
          formId: simulation.formId,
          supportEvent: submittedSupportEvent,
          observations: submittedObservations,
        }),
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message ||
          "Sandbox simulated evidence could not be recorded.",
      );
    }
  };

  const postHistory = async (
    id: string,
    probeHistory: DiagnosisProbeResult[],
    effectiveStartingPhase: TopicPhase = apiState?.startingPhase || startingPhase,
  ): Promise<DiagnosisApiResponse> => {
    const headers = await authHeaders();
    const response = await fetch(
      `${API_URL}/api/tutor/evidence-complete-diagnosis`,
      {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({
          diagnosisRunId: id,
          studentId,
          topic,
          startingPhase: effectiveStartingPhase,
          scheduledSessionId,
          sessionContextKind: sessionContextKindRef.current,
          probeHistory,
        }),
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message || "Diagnosis evidence could not be processed.",
      );
    }
    return body as DiagnosisApiResponse;
  };

  const loadExisting = async (
    id: string,
  ): Promise<DiagnosisApiResponse | null> => {
    const headers = await authHeaders();
    const response = await fetch(
      `${API_URL}/api/tutor/evidence-complete-diagnosis/${encodeURIComponent(id)}`,
      { headers, credentials: "include" },
    );
    if (response.status === 404) return null;
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(body?.message || "Diagnosis run could not be restored.");
    }
    return body as DiagnosisApiResponse;
  };


  const loadPassiveAttemptForSlot = async ({
    contextId,
    probeId,
    slotNumber,
    legacySlotNumber,
  }: {
    contextId: string;
    probeId: string;
    slotNumber: number;
    legacySlotNumber?: number;
  }): Promise<TpsPassiveAttemptSubmissionV1 | null> => {
    const headers = await authHeaders();
    const params = new URLSearchParams({
      topic,
      source: "diagnosis",
      sourceContextId: contextId,
      sourceItemId: probeId,
      slotNumber: String(slotNumber),
    });
    if (
      Number.isInteger(legacySlotNumber) &&
      Number(legacySlotNumber) > 0 &&
      Number(legacySlotNumber) !== slotNumber
    ) {
      params.set("legacySlotNumber", String(legacySlotNumber));
    }
    const response = await fetch(
      `${API_URL}/api/tutor/students/${studentId}/tps-passive-attempt?${params.toString()}`,
      {
        headers,
        credentials: "include",
        cache: "no-store",
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message || "Recorded diagnosis timing could not be recovered.",
      );
    }
    return (body?.attempt || null) as TpsPassiveAttemptSubmissionV1 | null;
  };

  useEffect(() => {
    let cancelled = false;

    const boot = async () => {
      setLoading(true);
      setError(null);
      try {
        if (!studentId) throw new Error("Student is missing.");
        if (!topic) throw new Error("Choose a topic before starting diagnosis.");

        const runtime = await loadRuntimeAuthority();
        if (!cancelled) setRuntimeAuthority(runtime);

        const headers = await authHeaders();
        const pendingResponse = await fetch(`${API_URL}/api/tutor/evidence-complete-diagnosis/pending?studentId=${encodeURIComponent(studentId)}&topic=${encodeURIComponent(topic)}`,
          { headers, credentials: "include" });
        if (!pendingResponse.ok) throw new Error("The existing evidence process could not be checked. Retry before starting a new diagnosis.");
        const pending = await pendingResponse.json();
        const allowedPendingContexts = ["intro", "training", "handover", "sandbox_entry_diagnosis"];
        const restoredContext = pending.runId &&
          allowedPendingContexts.includes(String(pending.sessionContextKind || ""))
          ? String(pending.sessionContextKind)
          : sessionContextKind;
        sessionContextKindRef.current = restoredContext as typeof sessionContextKind;
        if (!cancelled) setEffectiveSessionContextKind(restoredContext as typeof sessionContextKind);
        const parentStartingPhase = tryParsePhase(String(pending.startingPhase || "")) || startingPhase;
        const parentSymptoms = Array.isArray(pending.topicSymptoms)
          ? getResponseSymptomLabels(pending.topicSymptoms.map(String))
          : topicReportedSymptoms;
        let id = pending.runId || createRunId();
        let state = pending.runId ? await loadExisting(id) : null;
        // Only the server may select a resumable run. Browser storage must never revive a superseded run.
        if (state && !state.finalized) state = await postHistory(id, state.probeHistory, parentStartingPhase);
        if (!state) state = await postHistory(id, [], parentStartingPhase);
        id = state.runId;
        window.sessionStorage.setItem(storageKey, id);
        if (!cancelled) setRunId(id);

        const nextProbe = state.nextProbe || null;
        const nextOpportunityNumber =
          state.opportunityNumber || state.probeHistory.length + 1;
        const nextProbeOccurrenceNumber = nextProbe
          ? state.probeHistory.filter(
              (item) => item.probeId === nextProbe.id,
            ).length + 1
          : null;
        const recoveredPassiveAttempt =
          state.timingAuthority?.mode === "passive_baseline" && nextProbe
            ? await loadPassiveAttemptForSlot({
                contextId: id,
                probeId: nextProbe.id,
                slotNumber: nextOpportunityNumber,
                legacySlotNumber: nextProbeOccurrenceNumber || undefined,
              })
            : null;
        const simulation = await loadSandboxSimulation({
          runtime,
          id,
          state,
        });

        if (!cancelled) {
          setSandboxSimulation(simulation);
          setApiState(state);
          setParentReportedSymptoms(parentSymptoms);
          setObservations({});
          setSupportEvent("none");
          setExecutionFinished(false);
          setActiveObservationIndex(0);
          setConfirmStep(false);
          setTimedTiming(null);
          setActivePassiveAttempt(null);
          setPassiveReplacement(null);
          setPassiveTiming(null);
          setPassiveTimingAttempt(null);
          setPassiveTimingNotice(null);
          opportunityStartedAtRef.current = null;

          if (recoveredPassiveAttempt?.timingValidity === "valid") {
            const recoveredTiming = buildPassiveExecutionTimingEvidence({
              startedAt: recoveredPassiveAttempt.startedAt,
              endedAt: recoveredPassiveAttempt.endedAt,
            });
            if (
              !recoveredTiming ||
              recoveredTiming.elapsedMs !== recoveredPassiveAttempt.elapsedMs
            ) {
              throw new Error(
                "Recorded diagnosis timing could not be reconciled with its immutable execution boundary.",
              );
            }

            setPassiveTiming(recoveredTiming);
            setPassiveTimingAttempt({
              version: 1,
              attemptId: recoveredPassiveAttempt.attemptId,
              source: "diagnosis",
              sourceContextId: recoveredPassiveAttempt.sourceContextId,
              sourceItemId: recoveredPassiveAttempt.sourceItemId,
              slotNumber: recoveredPassiveAttempt.slotNumber,
              attemptNumber: recoveredPassiveAttempt.attemptNumber,
              timingValidity: "valid",
              endReason: "student_finished",
            });
            opportunityStartedAtRef.current = recoveredPassiveAttempt.startedAt;
            setOpportunityStarted(true);
            setExecutionFinished(true);
            setPassiveTimingNotice(
              "Student execution timing was already recorded for this opportunity. Resume the evidence layers from that same completed response; do not present another problem.",
            );
          } else if (
            recoveredPassiveAttempt?.timingValidity ===
            "timing_invalid_technical"
          ) {
            const recoveredReplacement: DiagnosisPassiveReplacementState = {
              nextAttemptNumber: recoveredPassiveAttempt.attemptNumber + 1,
              replacementForAttemptId: recoveredPassiveAttempt.attemptId,
              freshPreparedEquivalentConfirmed: false,
            };
            setPassiveReplacement(recoveredReplacement);
            setOpportunityStarted(false);
            setExecutionFinished(false);
            setPassiveTimingNotice(
              "The prior attempt ended in a technical timing failure. This evidence slot remains unresolved until a fresh equivalent reserve is run under the same condition.",
            );
          } else {
            setOpportunityStarted(false);
            setExecutionFinished(false);
          }
        }
      } catch (bootError) {
        if (!cancelled) {
          setError(
            bootError instanceof Error
              ? bootError.message
              : "Diagnosis could not start.",
          );
        }
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    void boot();
    return () => {
      cancelled = true;
    };
  }, [
    studentId,
    topic,
    startingPhase,
    scheduledSessionId,
    sessionContextKind,
    storageKey,
  ]);

  // The server resolves this from the current parent enrollment before a run is resumed or created.
  const authoritativeStartingSignalPhase = apiState?.startingPhase || startingSignalPhase;

  const currentProbe = apiState?.nextProbe || null;
  const previousOpportunityExplanation = describePreviousOpportunity(
    apiState?.probeHistory || [],
    currentProbe,
  );
  const currentProbeDimensions = currentProbe
    ? runtimeAuthority?.operationalMode === "sandbox"
      ? sandboxSimulation?.probeId === currentProbe.id
        ? sandboxSimulation.observedDimensions
        : []
      : currentProbe.dimensions
    : [];
  const executionProtocol = currentProbe
    ? DIAGNOSIS_PROBE_EXECUTION_PROTOCOLS[currentProbe.id]
    : null;
  const opportunityNumber =
    apiState?.opportunityNumber || (apiState?.probeHistory.length || 0) + 1;
  const retrySandboxSimulationLoad = async () => {
    if (!runId || !runtimeAuthority || !apiState?.nextProbe) return;
    setSandboxSimulationLoading(true);
    setSandboxSimulationLoadError(null);
    try {
      const simulation = await loadSandboxSimulation({
        runtime: runtimeAuthority,
        id: runId,
        state: apiState,
      });
      setSandboxSimulation(simulation);
    } catch (simulationError) {
      setSandboxSimulationLoadError(
        simulationError instanceof Error
          ? simulationError.message
          : "The next Sandbox response could not be prepared. Retry loading it; the saved evidence is preserved.",
      );
    } finally {
      setSandboxSimulationLoading(false);
    }
  };
  const currentTimingMode = apiState?.timingAuthority?.mode || "none";
  const passiveReplacementStorageKey =
    runId && currentProbe
      ? [
          "ri-diagnosis-timing-unresolved",
          studentId,
          topic.trim().toLowerCase(),
          runId,
          currentProbe.id,
          opportunityNumber,
        ].join(":")
      : null;

  useEffect(() => {
    if (
      typeof window === "undefined" ||
      !passiveReplacementStorageKey ||
      passiveReplacement
    ) {
      return;
    }
    const stored = parseStoredDiagnosisReplacement(
      window.localStorage.getItem(passiveReplacementStorageKey),
    );
    if (stored) setPassiveReplacement(stored);
  }, [passiveReplacementStorageKey, passiveReplacement]);

  const prescribedSeconds = Number(apiState?.timingAuthority?.prescribedSeconds || 0);
  const timingBoundaryRequired =
    currentTimingMode === "passive_baseline" || currentTimingMode === "timed";
  const timingBoundaryCaptured =
    currentTimingMode === "passive_baseline"
      ? Boolean(passiveTiming && passiveTimingAttempt)
      : currentTimingMode === "timed"
        ? Boolean(timedTiming)
        : true;
  const timedStartedAtMs = opportunityStartedAtRef.current
    ? Date.parse(opportunityStartedAtRef.current)
    : NaN;
  const timedRemainingMs =
    currentTimingMode === "timed" &&
    Number.isFinite(timedStartedAtMs) &&
    prescribedSeconds > 0
      ? Math.max(0, prescribedSeconds * 1000 - (timerNowMs - timedStartedAtMs))
      : 0;
  const timedRemainingSeconds =
    currentTimingMode === "timed" && prescribedSeconds > 0
      ? Math.ceil(timedRemainingMs / 1000)
      : null;
  const allDimensionsComplete = currentProbe && currentProbeDimensions.length > 0
    ? currentProbeDimensions.every((dimensionId) => !!observations[dimensionId])
    : false;

  const groupedDimensions = useMemo(() => {
    if (!currentProbe) {
      return [] as Array<{
        phase: TopicPhase;
        dimensions: DiagnosisDimensionId[];
      }>;
    }
    return PHASE_ORDER.map((phase) => ({
      phase,
      dimensions: currentProbeDimensions.filter(
        (dimensionId) =>
          DIAGNOSIS_OBSERVATION_MATRIX[dimensionId].phase === phase,
      ),
    })).filter((group) => group.dimensions.length > 0);
  }, [currentProbe, currentProbeDimensions]);

  const activeDimensionId =
    currentProbeDimensions[activeObservationIndex] || null;
  const activeDimension = activeDimensionId
    ? DIAGNOSIS_OBSERVATION_MATRIX[activeDimensionId]
    : null;
  const activeLayerIndex = activeDimension
    ? groupedDimensions.findIndex(
        (group) => group.phase === activeDimension.phase,
      )
    : -1;
  const activeLayer =
    activeLayerIndex >= 0 ? groupedDimensions[activeLayerIndex] : null;
  const activeObservationComplete = activeDimensionId
    ? Boolean(observations[activeDimensionId])
    : false;
  const recordedBehaviorCount = currentProbe
    ? currentProbeDimensions.filter((dimensionId) => observations[dimensionId]).length
    : 0;

  const scrollRunnerTop = () => {
    window.scrollTo({ top: 0, behavior: "smooth" });
  };

  const confirmFreshPreparedDiagnosisReplacement = () => {
    setPassiveReplacement((current) =>
      current
        ? { ...current, freshPreparedEquivalentConfirmed: true }
        : current,
    );
    setError(null);
  };

  const beginOpportunity = () => {
    if (
      currentTimingMode === "passive_baseline" &&
      passiveReplacement &&
      !passiveReplacement.freshPreparedEquivalentConfirmed
    ) {
      setError(
        "This baseline evidence slot remains unresolved after an objective technical failure. Use only a fresh equivalent reserve problem prepared before the opportunity. Do not reuse the exposed problem or chase a stronger response.",
      );
      return;
    }
    if (currentTimingMode === "timed" && (!prescribedSeconds || prescribedSeconds <= 0)) {
      setError("This timed diagnosis opportunity is blocked because individualized timing authority is not ready.");
      return;
    }
    const startedAt = new Date().toISOString();
    opportunityStartedAtRef.current = startedAt;
    setPassiveTiming(null);
    setPassiveTimingAttempt(null);
    setPassiveTimingNotice(null);
    if (currentTimingMode === "passive_baseline") {
      if (!runId || !currentProbe) {
        setError("Diagnosis timing context is unavailable.");
        return;
      }
      setActivePassiveAttempt({
        attemptId: createTimingAttemptId(),
        sourceContextId: runId,
        sourceItemId: currentProbe.id,
        slotNumber: opportunityNumber,
        attemptNumber: passiveReplacement?.nextAttemptNumber || 1,
        startedAt,
        replacementForAttemptId:
          passiveReplacement?.replacementForAttemptId || null,
        frozenAttempt: null,
      });
    } else {
      setActivePassiveAttempt(null);
    }
    setTimedTiming(null);
    setTimerNowMs(Date.now());
    setOpportunityStarted(true);
    setExecutionFinished(false);
    setActiveObservationIndex(0);
    setConfirmStep(false);
    setError(null);
    scrollRunnerTop();
  };

  const persistPassiveDiagnosisAttempt = async (
    attempt: TpsPassiveAttemptSubmissionV1,
  ) => {
    const headers = await authHeaders();
    const response = await fetch(
      `${API_URL}/api/tutor/students/${studentId}/tps-passive-attempt`,
      {
        method: "POST",
        headers,
        credentials: "include",
        body: JSON.stringify({ topic, attempt }),
      },
    );
    const body = await response.json().catch(() => ({}));
    if (!response.ok) {
      throw new Error(
        body?.message ||
          `Failed to persist diagnosis timing evidence (${response.status})`,
      );
    }
    return body?.attempt;
  };

  const finishOpportunityTiming = async (
    requestedPassiveEndReason:
      | "student_finished"
      | "technical_failure" = "student_finished",
  ) => {
    if (!timingBoundaryRequired || timingBoundaryCaptured) return;
    const startedAt = opportunityStartedAtRef.current;
    if (!startedAt) {
      setError("The execution boundary did not start correctly. Return to Ready and restart this opportunity.");
      return;
    }

    if (currentTimingMode === "passive_baseline") {
      if (!activePassiveAttempt || passiveFinalizingRef.current) return;

      let attempt = activePassiveAttempt.frozenAttempt;
      if (!attempt) {
        const endedAt = new Date().toISOString();
        const simulatedElapsedMs =
          runtimeAuthority?.operationalMode === "sandbox" &&
          sandboxSimulation?.simulatedElapsedSeconds
            ? Math.max(
                1,
                Math.round(sandboxSimulation.simulatedElapsedSeconds * 1000),
              )
            : null;
        const effectiveStartedAt = simulatedElapsedMs
          ? new Date(Date.parse(endedAt) - simulatedElapsedMs).toISOString()
          : activePassiveAttempt.startedAt;
        const startedMs = Date.parse(effectiveStartedAt);
        const endedMs = Date.parse(endedAt);
        if (
          !Number.isFinite(startedMs) ||
          !Number.isFinite(endedMs) ||
          endedMs < startedMs
        ) {
          setError(
            "The passive diagnosis timing boundary is invalid. Record the objective technical failure; the evidence question must remain unresolved until a fresh pre-prepared equivalent reserve opportunity is available.",
          );
          return;
        }
        attempt = {
          attemptId: activePassiveAttempt.attemptId,
          source: "diagnosis",
          sourceContextId: activePassiveAttempt.sourceContextId,
          sourceItemId: activePassiveAttempt.sourceItemId,
          slotNumber: activePassiveAttempt.slotNumber,
          attemptNumber: activePassiveAttempt.attemptNumber,
          startedAt: effectiveStartedAt,
          endedAt,
          elapsedMs: endedMs - startedMs,
          timingValidity:
            requestedPassiveEndReason === "technical_failure"
              ? "timing_invalid_technical"
              : "valid",
          endReason: requestedPassiveEndReason,
          replacementForAttemptId:
            activePassiveAttempt.replacementForAttemptId,
          replacementCondition: activePassiveAttempt.replacementForAttemptId
            ? TPS_REPLACEMENT_CONDITION_FRESH_PREPARED_EQUIVALENT
            : null,
        };
        setActivePassiveAttempt((current) =>
          current?.attemptId === activePassiveAttempt.attemptId
            ? { ...current, frozenAttempt: attempt }
            : current,
        );
      }

      passiveFinalizingRef.current = true;
      setPassiveAttemptPersisting(true);
      setError(null);
      try {
        const persisted = await persistPassiveDiagnosisAttempt(attempt);
        if (!persisted?.attemptId) {
          throw new Error(
            "Diagnosis timing evidence was not returned after persistence.",
          );
        }

        if (attempt.timingValidity === "timing_invalid_technical") {
          const nextReplacement: DiagnosisPassiveReplacementState = {
            nextAttemptNumber: attempt.attemptNumber + 1,
            replacementForAttemptId: persisted.attemptId,
            freshPreparedEquivalentConfirmed: false,
          };
          setPassiveReplacement(nextReplacement);
          if (typeof window !== "undefined" && passiveReplacementStorageKey) {
            window.localStorage.setItem(
              passiveReplacementStorageKey,
              JSON.stringify(nextReplacement),
            );
          }
          setOpportunityStarted(false);
          setExecutionFinished(false);
          setActiveObservationIndex(0);
          setConfirmStep(false);
          setObservations({});
          setSupportEvent("none");
          opportunityStartedAtRef.current = null;
          setPassiveTiming(null);
          setPassiveTimingAttempt(null);
          setActivePassiveAttempt(null);
          setPassiveTimingNotice(
            "Technical passive-timing failure preserved as non-decision-eligible lineage. This evidence question remains unresolved. Fill it only with a fresh equivalent reserve problem prepared before the opportunity under the same no-pressure condition.",
          );
          scrollRunnerTop();
          return;
        }

        const evidence = buildPassiveExecutionTimingEvidence({
          startedAt: attempt.startedAt,
          endedAt: attempt.endedAt,
        });
        if (!evidence || evidence.elapsedMs !== attempt.elapsedMs) {
          throw new Error(
            "The persisted diagnosis timing attempt does not match the execution boundary.",
          );
        }
        setPassiveTiming(evidence);
        setPassiveTimingAttempt({
          version: 1,
          attemptId: persisted.attemptId,
          source: "diagnosis",
          sourceContextId: persisted.sourceContextId,
          sourceItemId: persisted.sourceItemId,
          slotNumber: persisted.slotNumber,
          attemptNumber: persisted.attemptNumber,
          timingValidity: "valid",
          endReason: "student_finished",
        });
        setPassiveReplacement(null);
        if (typeof window !== "undefined" && passiveReplacementStorageKey) {
          window.localStorage.removeItem(passiveReplacementStorageKey);
        }
        setActivePassiveAttempt(null);
        setExecutionFinished(true);
        setPassiveTimingNotice(
          "Student execution boundary recorded. Record the observations from that completed response.",
        );
        setError(null);
      } catch (persistError) {
        setError(
          persistError instanceof Error
            ? `${persistError.message} The execution boundary is frozen; retry saving it rather than restarting the clock.`
            : "Diagnosis timing evidence could not be persisted. The execution boundary is frozen.",
        );
      } finally {
        passiveFinalizingRef.current = false;
        setPassiveAttemptPersisting(false);
      }
      return;
    }

    if (currentTimingMode === "timed") {
      const endedAt = new Date().toISOString();
      const simulatedElapsedMs =
        runtimeAuthority?.operationalMode === "sandbox" &&
        sandboxSimulation?.simulatedElapsedSeconds
          ? Math.max(
              1,
              Math.round(sandboxSimulation.simulatedElapsedSeconds * 1000),
            )
          : null;
      const effectiveStartedAt = simulatedElapsedMs
        ? new Date(Date.parse(endedAt) - simulatedElapsedMs).toISOString()
        : startedAt;
      const evidence = buildTimedExecutionEvidence({
        startedAt: effectiveStartedAt,
        endedAt,
        prescribedSeconds,
      });
      if (!evidence) {
        setError("The timed execution interval could not be recorded. Restart this opportunity.");
        return;
      }
      setTimedTiming(evidence);
      setExecutionFinished(true);
      setError(null);
    }
  };

  const finishLiveOpportunity = () => {
    if (currentTimingMode === "none") {
      setExecutionFinished(true);
      setError(null);
      scrollRunnerTop();
      return;
    }
    void finishOpportunityTiming("student_finished");
  };

  const continueFromObservation = () => {
    if (!activeObservationComplete || !currentProbe) return;

    if (activeObservationIndex < currentProbeDimensions.length - 1) {
      setActiveObservationIndex((current) => current + 1);
      scrollRunnerTop();
      return;
    }

    if (timingBoundaryRequired && !timingBoundaryCaptured) {
      setError(
        currentTimingMode === "timed"
          ? "Mark Student Finished or allow the system timer to expire before reviewing this timed opportunity."
          : "Mark Student Finished before reviewing this baseline opportunity so observation/admin time is excluded.",
      );
      return;
    }

    setConfirmStep(true);
    scrollRunnerTop();
  };

  const backWithinOpportunity = () => {
    if (confirmStep) {
      setConfirmStep(false);
      setActiveObservationIndex(
        Math.max(0, (currentProbeDimensions.length || 1) - 1),
      );
      scrollRunnerTop();
      return;
    }

    if (activeObservationIndex > 0) {
      setActiveObservationIndex((current) => current - 1);
      scrollRunnerTop();
      return;
    }

    if (executionFinished) {
      return;
    }

    if (
      opportunityStarted &&
      currentTimingMode === "passive_baseline" &&
      !timingBoundaryCaptured
    ) {
      setError(
        "Finish the passive execution boundary or record a technical timing failure before leaving this opportunity.",
      );
      return;
    }
    if (
      opportunityStarted &&
      currentTimingMode === "timed" &&
      !timingBoundaryCaptured
    ) {
      setError(
        "Finish the timed execution boundary before leaving this opportunity.",
      );
      return;
    }

    setOpportunityStarted(false);
    setExecutionFinished(false);
    opportunityStartedAtRef.current = null;
    setPassiveTiming(null);
    setPassiveTimingAttempt(null);
    setActivePassiveAttempt(null);
    setTimedTiming(null);
    scrollRunnerTop();
  };

  const submitProbe = async () => {
    if (!runId || !apiState || !currentProbe || !allDimensionsComplete) return;
    if (timingBoundaryRequired && !timingBoundaryCaptured) {
      setError(
        currentTimingMode === "timed"
          ? "Timed evidence is incomplete. Mark Student Finished or allow the countdown to expire."
          : "Passive baseline timing is incomplete. Mark Student Finished before confirming.",
      );
      return;
    }
    setSubmitting(true);
    setError(null);

    try {
      const submittedObservations = currentProbeDimensions.map((dimensionId) => ({
        dimensionId,
        behaviorId: observations[dimensionId]!,
      }));
      const result: DiagnosisProbeResult = {
        probeId: currentProbe.id,
        supportEvent,
        observations: submittedObservations,
        ...(passiveTiming ? { passiveTiming } : {}),
        ...(passiveTimingAttempt ? { passiveTimingAttempt } : {}),
        ...(timedTiming ? { timedTiming } : {}),
      };

      if (runtimeAuthority?.operationalMode === "sandbox") {
        if (!sandboxSimulation) {
          throw new Error(
            "Sandbox simulated student behavior is missing for this opportunity.",
          );
        }
        await recordSandboxSimulation({
          runtime: runtimeAuthority,
          simulation: sandboxSimulation,
          observations: submittedObservations,
          submittedSupportEvent: supportEvent,
        });
      }

      const nextState = await postHistory(runId, [
        ...apiState.probeHistory,
        result,
      ]);
      setApiState(nextState);
      setSandboxSimulation(null);
      setSandboxSimulationLoadError(null);
      setObservations({});
      setSupportEvent("none");
      setOpportunityStarted(false);
      setExecutionFinished(false);
      setActiveObservationIndex(0);
      setConfirmStep(false);
      opportunityStartedAtRef.current = null;
      setPassiveTiming(null);
      setPassiveTimingAttempt(null);
      setActivePassiveAttempt(null);
      setPassiveTimingNotice(null);
      setTimedTiming(null);

      if (nextState.finalized) {
        window.sessionStorage.removeItem(storageKey);
      }
      window.scrollTo({ top: 0, behavior: "smooth" });

      // The diagnosis POST above is the durable commit. Do not keep the saved
      // opportunity looking unsaved while the next simulated response loads.
      if (
        !nextState.finalized &&
        runtimeAuthority?.operationalMode === "sandbox" &&
        runtimeAuthority.assignmentId &&
        nextState.nextProbe
      ) {
        setSubmitting(false);
        setSandboxSimulationLoading(true);
        try {
          const nextSimulation = await loadSandboxSimulation({
            runtime: runtimeAuthority,
            id: runId,
            state: nextState,
          });
          setSandboxSimulation(nextSimulation);
        } catch (simulationError) {
          setSandboxSimulationLoadError(
            simulationError instanceof Error
              ? simulationError.message
              : "The opportunity was saved, but the next Sandbox response could not be prepared. Retry loading it; the saved evidence is preserved.",
          );
        } finally {
          setSandboxSimulationLoading(false);
        }
      }
    } catch (submitError) {
      setError(
        submitError instanceof Error
          ? submitError.message
          : "Evidence could not be recorded.",
      );
    } finally {
      setSubmitting(false);
    }
  };

  useEffect(() => {
    if (
      !opportunityStarted ||
      currentTimingMode !== "timed" ||
      timedTiming ||
      !prescribedSeconds ||
      prescribedSeconds <= 0
    ) {
      return;
    }
    const interval = window.setInterval(() => {
      setTimerNowMs(Date.now());
    }, 250);
    return () => window.clearInterval(interval);
  }, [opportunityStarted, currentTimingMode, timedTiming, prescribedSeconds, currentProbe?.id]);

  useEffect(() => {
    if (
      !opportunityStarted ||
      currentTimingMode !== "timed" ||
      timedTiming ||
      timedRemainingMs > 0 ||
      runtimeAuthority?.operationalMode === "sandbox" ||
      !prescribedSeconds ||
      prescribedSeconds <= 0
    ) {
      return;
    }
    const startedAt = opportunityStartedAtRef.current;
    if (!startedAt) return;
    const startedMs = Date.parse(startedAt);
    if (!Number.isFinite(startedMs)) return;
    const endedAt = new Date(startedMs + prescribedSeconds * 1000).toISOString();
    const evidence = buildTimedExecutionEvidence({
      startedAt,
      endedAt,
      prescribedSeconds,
    });
    if (!evidence) return;
    setTimedTiming({
      ...evidence,
      completedBeforeExpiry: false,
    });
    setExecutionFinished(true);
  }, [
    opportunityStarted,
    currentTimingMode,
    timedTiming,
    timedRemainingMs,
    prescribedSeconds,
  ]);

  if (loading) {
    return (
      <main className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl rounded-2xl border bg-card p-8">
          <p className="text-sm text-muted-foreground">
            {isTargetedHandoverRediagnosis
              ? "Opening targeted re-diagnosis..."
              : "Opening response diagnosis..."}
          </p>
        </div>
      </main>
    );
  }

  if (error && !apiState) {
    return (
      <main className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl space-y-4 rounded-2xl border bg-card p-8">
          <h1 className="text-2xl font-semibold">
            {isTargetedHandoverRediagnosis ? "Targeted Re-Diagnosis" : "Response Diagnosis"}
          </h1>
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {error}
          </div>
          <button
            className="rounded-lg border px-4 py-2 text-sm"
            onClick={() => navigate(-1)}
          >
            Go back
          </button>
        </div>
      </main>
    );
  }

  const decision = apiState?.decision;
  const complete = Boolean(apiState?.finalized && decision?.complete);
  const blocked = Boolean(
    decision && !decision.complete && !decision.nextProbeId,
  );
  const placementPhaseState =
    decision?.phaseStates.find((state) => state.phase === decision.placementPhase) ||
    null;
  const placementPhaseIndex = decision?.placementPhase
    ? PHASE_ORDER.indexOf(decision.placementPhase)
    : -1;
  const earlierSupportEvidence =
    placementPhaseIndex > 0 && decision
      ? decision.phaseStates
          .slice(0, placementPhaseIndex)
          .filter((state) => state.status === "supported")
          .map(getDiagnosisPhaseSupportEvidence)
      : [];
  const placementSupportEvidence = placementPhaseState
    ? getDiagnosisPhaseSupportEvidence(placementPhaseState)
    : null;
  const allResponseLayersSupported = Boolean(
    decision?.phaseStates.length &&
      decision.phaseStates.every((state) => state.status === "supported"),
  );
  const nextAction =
    decision?.placementPhase && decision?.stability
      ? NEXT_ACTION_ENGINE[decision.placementPhase][decision.stability]
      : null;
  const stabilityExplanation =
    decision?.stability === "Low"
      ? "The decisive clean behavior showed a phase-defining breakdown. That maps to Low because the capability was substantially absent or broke at meaningful exposure."
      : decision?.stability === "Medium"
        ? "The decisive clean behavior was conditional or materially unstable. That maps to Medium because the capability exists, but does not yet hold reliably."
        : decision?.stability === "High" && allResponseLayersSupported
          ? "All four response layers were cleanly supported, including the required repeated timed evidence. Diagnosis still returns High because High Maintenance is training-earned and cannot be minted by diagnosis."
          : decision?.stability === "High"
            ? "The decisive clean behavior was near-stable: the capability was substantially present and usable, but not fully clean. That is stronger than conditional or breakdown evidence, so the starting stability is High rather than Medium or Low."
            : null;

  if (
    runtimeAuthority?.operationalMode === "sandbox" &&
    currentProbe &&
    sandboxSimulation?.probeId !== currentProbe.id
  ) {
    return (
      <main className="min-h-screen bg-background px-4 py-12">
        <section className="mx-auto max-w-3xl space-y-4 rounded-2xl border bg-card p-8">
          <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
            Opportunity {opportunityNumber} is saved
          </p>
          <h1 className="text-2xl font-semibold">{currentProbe.label}</h1>
          <p className="text-sm text-muted-foreground">
            {sandboxSimulationLoading
              ? "Preparing the next simulated response…"
              : sandboxSimulationLoadError ||
                "The next simulated response is not ready yet."}
          </p>
          {!sandboxSimulationLoading && (
            <button
              type="button"
              className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted/50"
              onClick={() => void retrySandboxSimulationLoad()}
            >
              Retry loading response
            </button>
          )}
        </section>
      </main>
    );
  }

  return (
    <main className="min-h-screen bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-5">
        <header className="rounded-2xl border bg-card p-5 sm:p-7">
          <div className="flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
            <div>
              <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                {isTargetedHandoverRediagnosis
                  ? "Evidence-native targeted re-diagnosis"
                  : "Evidence-native response diagnosis"}
              </p>
              <h1 className="mt-2 text-2xl font-semibold sm:text-3xl">
                {topic}
              </h1>
              <p className="mt-2 text-sm text-muted-foreground">
                {authoritativeStartingSignalPhase
                  ? `Starting signal: ${authoritativeStartingSignalPhase}. The signal chooses the first question only; observed behavior decides placement.`
                  : "No starting signal. The system is using a neutral independent baseline rather than assuming Clarity."}
              </p>
              {parentReportedSymptoms.length > 0 && (
                <p className="mt-2 text-xs text-muted-foreground">
                  Parent-reported context: {parentReportedSymptoms.join(" · ")}
                </p>
              )}
            </div>
            <div className="rounded-xl border px-4 py-3 text-sm">
              <div className="text-xs uppercase tracking-wide text-muted-foreground">
                Evidence opportunities
              </div>
              <div className="mt-1 text-xl font-semibold">
                {apiState?.probeHistory.length || 0}
              </div>
            </div>
          </div>
        </header>

        {error && (
          <div className="rounded-xl border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
            {error}
          </div>
        )}

        {complete && decision ? (
          <section className="rounded-2xl border bg-card p-6 sm:p-8">
            <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
              {isTargetedHandoverRediagnosis ? "Targeted re-diagnosis complete" : "Diagnosis complete"}
            </p>
            <div className="mt-4 grid gap-4 sm:grid-cols-3">
              <ResultCell
                label="Entry phase"
                value={decision.placementPhase || "Unknown"}
              />
              <ResultCell
                label="Starting stability"
                value={decision.stability || "Unknown"}
              />
              <ResultCell
                label="Evidence confidence"
                value={decision.confidence}
              />
            </div>

            <div className="mt-6 grid gap-4 lg:grid-cols-2">
              <div className="rounded-xl border p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Why {decision.placementPhase || "this phase"}
                </p>
                <p className="mt-2 text-sm leading-6">{decision.reason}</p>
              </div>

              <div className="rounded-xl border p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Why {decision.stability || "this stability"}
                </p>
                <p className="mt-2 text-sm leading-6">
                  {stabilityExplanation ||
                    "Starting stability was derived categorically from the decisive clean behavior."}
                </p>
                {decision.stability && (
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    {DIAGNOSIS_STABILITY_MEANINGS[decision.stability]}
                  </p>
                )}
              </div>
            </div>

            {earlierSupportEvidence.length > 0 && (
              <div className="mt-4 rounded-xl border p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Evidence that earlier layers cleared
                </p>
                <div className="mt-3 space-y-4">
                  {earlierSupportEvidence.map((phaseEvidence) => (
                    <div
                      key={phaseEvidence.phase}
                      className="rounded-lg bg-muted/30 p-3"
                    >
                      <p className="text-sm font-semibold">
                        {phaseEvidence.phase} - cleared
                      </p>
                      <div className="mt-3 grid gap-2 md:grid-cols-2">
                        {phaseEvidence.dimensions.map((dimension) => (
                          <div
                            key={dimension.dimensionId}
                            className="rounded-lg border bg-background px-3 py-2"
                          >
                            <p className="text-sm font-medium">
                              {dimension.dimensionLabel}
                            </p>
                            <p className="mt-1 text-[11px] text-muted-foreground">
                              {dimension.supportedCount} /{" "}
                              {dimension.requiredSupportedObservations} clean
                              supporting observation
                              {dimension.requiredSupportedObservations === 1
                                ? ""
                                : "s"}
                            </p>
                            <div className="mt-2 space-y-1">
                              {dimension.supportingBehaviors.map(
                                (behaviorLabel, index) => (
                                  <p
                                    key={`${dimension.dimensionId}:support:${index}`}
                                    className="text-xs text-muted-foreground"
                                  >
                                    • {behaviorLabel}
                                  </p>
                                ),
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {placementSupportEvidence &&
              placementSupportEvidence.dimensions.length > 0 && (
                <div className="mt-4 rounded-xl border p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    Clean evidence inside {decision.placementPhase}
                  </p>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {placementSupportEvidence.dimensions.map((dimension) => (
                      <div
                        key={dimension.dimensionId}
                        className="rounded-lg bg-muted/30 px-3 py-2"
                      >
                        <p className="text-sm font-medium">
                          {dimension.dimensionLabel}
                        </p>
                        <p className="mt-1 text-[11px] text-muted-foreground">
                          {dimension.supportedCount} /{" "}
                          {dimension.requiredSupportedObservations} clean
                          supporting observation
                          {dimension.requiredSupportedObservations === 1
                            ? ""
                            : "s"}
                        </p>
                        <div className="mt-2 space-y-1">
                          {dimension.supportingBehaviors.map(
                            (behaviorLabel, index) => (
                              <p
                                key={`${dimension.dimensionId}:entry-support:${index}`}
                                className="text-xs text-muted-foreground"
                              >
                                • {behaviorLabel}
                              </p>
                            ),
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

            {decision.placementEvidence.length > 0 && (
              <div className="mt-4 rounded-xl border p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Behavior that determined the entry state
                </p>
                <div className="mt-3 space-y-2">
                  {decision.placementEvidence.map((item, index) => (
                    <div
                      key={`${item.dimensionId}:${item.behaviorId}:${index}`}
                      className="rounded-lg bg-muted/40 px-3 py-2"
                    >
                      <p className="text-sm font-medium">
                        {item.dimensionLabel}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {item.behaviorLabel}
                      </p>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {nextAction && (
              <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-primary">
                  Next move
                </p>
                <p className="mt-2 text-sm font-semibold">
                  {nextAction.primaryAction}
                </p>
                {decision.stability === "High" && (
                  <p className="mt-2 text-xs leading-5 text-muted-foreground">
                    Diagnosis cannot mint High Maintenance. This training move
                    must first establish High Maintenance; once earned, a later
                    qualifying confirmation is still required before phase
                    progression.
                  </p>
                )}
              </div>
            )}

            <p className="mt-4 text-sm text-muted-foreground">
              The system resolved phase and starting stability from the recorded
              response behavior and preserved evidence path.
            </p>

            <button
              type="button"
              className="mt-6 rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground"
              onClick={() => {
                const nextTopicIndex = requestedTopicIndex + 1;
                if (
                  isEntryDiagnosisActivity &&
                  diagnosisTopics.length === 2 &&
                  nextTopicIndex < diagnosisTopics.length
                ) {
                  const nextParams = new URLSearchParams(searchParams);
                  nextParams.set("topic", diagnosisTopics[nextTopicIndex]);
                  nextParams.set("topicIndex", String(nextTopicIndex));
                  const nextPhase = topicStartingPhases[nextTopicIndex];
                  if (nextPhase) nextParams.set("phase", nextPhase);
                  navigate(window.location.pathname + "?" + nextParams.toString(), { replace: true });
                  return;
                }
                navigate("/specialist/pod");
              }}
            >
              {isEntryDiagnosisActivity &&
              diagnosisTopics.length === 2 &&
              requestedTopicIndex === 0
                ? "Continue to second topic"
                : "Back to Pod"}
            </button>
          </section>
        ) : blocked && decision ? (
          <section className="rounded-2xl border border-amber-500/30 bg-card p-6">
            <h2 className="text-xl font-semibold">
              Continue evidence gathering next session
            </h2>
            <p className="mt-2 text-sm leading-6 text-muted-foreground">
              {decision.reason}
            </p>
            <p className="mt-4 text-sm font-medium">
              {decision.continuation?.parentMessage || "Preserve the observations and continue the remaining evidence question at the next confirmed lesson."}
            </p>
            <button type="button" className="mt-4 rounded-lg bg-primary px-4 py-2 text-primary-foreground" onClick={() => navigate("/specialist/pod")}>Back to Pod</button>
          </section>
        ) : currentProbe ? (
          !opportunityStarted ? (
            <section className="rounded-2xl border bg-card p-5 shadow-sm sm:p-7">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary">
                  Ready
                </span>
                <span className="text-primary/30">→</span>
                <span>Observe</span>
                <span className="text-primary/30">→</span>
                <span>Record</span>
                <span className="text-primary/30">→</span>
                <span>Confirm</span>
              </div>

              <div className="mt-4 flex flex-col gap-4 sm:flex-row sm:items-start sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    Opportunity {opportunityNumber}
                  </p>
                  <h2 className="mt-2 text-2xl font-semibold">
                    {currentProbe.label}
                  </h2>
                </div>
                <div className="rounded-lg border px-3 py-2 text-xs text-muted-foreground">
                  System-selected
                </div>
              </div>

              <p className="mt-4 text-sm leading-6 text-muted-foreground">
                {currentProbe.evidenceQuestion}
              </p>

              {currentTimingMode === "passive_baseline" && (
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                    Passive baseline measurement
                  </p>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    The system will measure this normal independent execution silently from Begin Opportunity to Student Finished.
                    Do not show a countdown, announce a target, rush the student, or allow avoidable dead time.
                  </p>
                  <p className="mt-2 text-xs text-muted-foreground">
                    Baseline evidence: {apiState?.timingAuthority?.sampleCount || 0} / {apiState?.timingAuthority?.requiredSampleCount || 3} clean comparable executions.
                  </p>
                  {passiveTimingNotice && (
                    <p className="mt-2 text-xs leading-5 text-muted-foreground">
                      {passiveTimingNotice}
                    </p>
                  )}
                  {passiveReplacement && (
                    <div className="mt-3 rounded-lg border border-amber-300 bg-amber-50/60 p-3 text-sm">
                      <p className="font-semibold text-amber-950">
                        Technical failure retained · evidence question unresolved
                      </p>
                      <p className="mt-2 text-xs leading-5 text-amber-900">
                        This is not a second chance after student performance. Do not reuse the exposed problem. Continue only with a fresh equivalent reserve problem prepared before the opportunity and preserving the same no-pressure condition.
                      </p>
                      <button
                        type="button"
                        className="mt-3 rounded-md border border-amber-400 bg-background px-3 py-2 text-xs font-semibold text-amber-950 hover:bg-amber-100 disabled:opacity-60"
                        onClick={confirmFreshPreparedDiagnosisReplacement}
                        disabled={passiveReplacement.freshPreparedEquivalentConfirmed}
                      >
                        {passiveReplacement.freshPreparedEquivalentConfirmed
                          ? "Fresh pre-prepared reserve confirmed ✓"
                          : "Confirm fresh pre-prepared equivalent reserve"}
                      </button>
                      <p className="mt-2 text-xs leading-5 text-amber-800">
                        If no clean reserve exists, do not improvise a new problem mid-opportunity. Leave the evidence question unresolved and return when the condition can be prepared properly.
                      </p>
                    </div>
                  )}
                </div>
              )}

              {currentTimingMode === "timed" && (
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                    Individualized diagnosis timer
                  </p>
                  <p className="mt-1 text-sm leading-6 text-muted-foreground">
                    The system will run this opportunity at the student's established {prescribedSeconds}-second baseline condition.
                    Do not substitute another timer or change the target.
                  </p>
                </div>
              )}

              {executionProtocol && (
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                    Before Begin
                  </p>
                  <p className="mt-1 text-sm font-medium leading-6">
                    {executionProtocol.beforeBegin}
                  </p>

                  <div className="mt-4 border-t border-primary/15 pt-4">
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                      After Begin, follow only this protocol
                    </p>
                    <div className="mt-3 space-y-2">
                      {executionProtocol.liveSteps.map((step, index) => (
                        <div
                          key={`${currentProbe.id}-ready-step-${index}`}
                          className="flex gap-3 text-sm leading-6"
                        >
                          <span className="w-9 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                            {step.kind}
                          </span>
                          <span className="text-foreground">
                            {step.kind === "say" ? `“${step.text}”` : step.text}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              )}

              <div className="mt-4 rounded-xl border p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  Why this opportunity exists
                </p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  {previousOpportunityExplanation}
                </p>
              </div>

              <div className="mt-4 rounded-xl border bg-background/70 p-4">
                <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                  What happens after Begin
                </p>
                <p className="mt-2 text-sm leading-6 text-muted-foreground">
                  This opportunity uses one problem and one continuous student response.
                  You will record {currentProbeDimensions.length} behavioral observations across{" "}
                  {groupedDimensions.length} evidence {groupedDimensions.length === 1 ? "layer" : "layers"} from that same response.
                </p>
                <p className="mt-2 text-xs leading-5 text-muted-foreground">
                  The observation runner stays closed while the student is responding.
                  Click Student Finished at the actual end of the response, then record the observations one at a time.
                  A new problem is introduced only if the system opens another opportunity.
                </p>
              </div>

              <div className="mt-5 flex justify-end">
                <button
                  type="button"
                  className="rounded-lg bg-primary px-5 py-2.5 text-sm font-semibold text-primary-foreground hover:bg-primary/90 disabled:cursor-not-allowed disabled:opacity-50"
                  onClick={beginOpportunity}
                  disabled={
                    currentTimingMode === "passive_baseline" &&
                    Boolean(
                      passiveReplacement &&
                        !passiveReplacement.freshPreparedEquivalentConfirmed,
                    )
                  }
                >
                  {currentTimingMode === "passive_baseline" && passiveReplacement
                    ? `Begin Reserve Opportunity ${opportunityNumber}`
                    : `Begin Opportunity ${opportunityNumber}`}
                </button>
              </div>
            </section>
          ) : !executionFinished ? (
            <section className="rounded-2xl border bg-card p-5 sm:p-7">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Ready ✓
                </span>
                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary">
                  Observe
                </span>
                <span className="text-primary/30">→</span>
                <span>Record</span>
                <span className="text-primary/30">→</span>
                <span>Confirm</span>
              </div>

              <p className="mt-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Opportunity {opportunityNumber}
              </p>
              <h2 className="mt-1 text-2xl font-semibold">
                {currentProbe.label}
              </h2>

              <div className="mt-4 rounded-xl border border-primary/15 bg-background/70 px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Evidence question
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {currentProbe.evidenceQuestion}
                </p>
              </div>

              {executionProtocol && (
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <p className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                    Say / do this now
                  </p>
                  <div className="mt-3 space-y-2">
                    {executionProtocol.liveSteps.map((step, index) => (
                      <div
                        key={`${currentProbe.id}-live-step-${index}`}
                        className="flex gap-3 text-sm leading-6"
                      >
                        <span className="w-9 shrink-0 text-[10px] font-semibold uppercase tracking-wide text-muted-foreground">
                          {step.kind}
                        </span>
                        <span className="text-foreground">
                          {step.kind === "say" ? `“${step.text}”` : step.text}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {runtimeAuthority?.operationalMode === "sandbox" && sandboxSimulation && (
                <div className="mt-4">
                  <LiveSandboxStudentResponse>
                    {sandboxSimulation.studentBehavior}
                  </LiveSandboxStudentResponse>
                </div>
              )}

              <div className="mt-4 rounded-xl border p-4">
                <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <div>
                    <p className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      {currentTimingMode === "timed"
                        ? "System timer"
                        : currentTimingMode === "passive_baseline"
                          ? "Execution boundary"
                          : "Live response"}
                    </p>
                    {currentTimingMode === "timed" ? (
                      <>
                        <p className="mt-1 text-3xl font-semibold tabular-nums">
                          {timedTiming
                            ? timedTiming.completedBeforeExpiry
                              ? "Finished"
                              : "Expired"
                            : `${timedRemainingSeconds ?? prescribedSeconds}s`}
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          The Specialist cannot edit or pause the system-prescribed timer.
                        </p>
                      </>
                    ) : currentTimingMode === "passive_baseline" ? (
                      <>
                        <p className="mt-1 text-sm font-medium text-foreground">
                          Timing silently.
                        </p>
                        <p className="mt-1 text-xs leading-5 text-muted-foreground">
                          The student has not entered the observation form. Watch the whole response.
                        </p>
                      </>
                    ) : (
                      <p className="mt-1 text-sm font-medium text-foreground">
                        Watch the whole response. Do not start logging yet.
                      </p>
                    )}
                  </div>

                  <div className="flex shrink-0 flex-col gap-2">
                    <button
                      type="button"
                      onClick={finishLiveOpportunity}
                      disabled={passiveAttemptPersisting}
                      className="rounded-lg border px-4 py-2 text-sm font-semibold hover:bg-muted/50 disabled:cursor-default disabled:opacity-60"
                    >
                      {passiveAttemptPersisting
                        ? "Saving timing..."
                        : currentTimingMode === "passive_baseline" &&
                            activePassiveAttempt?.frozenAttempt
                          ? "Retry Timing Save"
                          : "Student Finished"}
                    </button>

                    {currentTimingMode === "passive_baseline" && (
                      <button
                        type="button"
                        onClick={() =>
                          void finishOpportunityTiming("technical_failure")
                        }
                        disabled={
                          passiveAttemptPersisting ||
                          !activePassiveAttempt ||
                          Boolean(activePassiveAttempt.frozenAttempt)
                        }
                        title="Use only for an objective timer, runtime, or device failure."
                        className="rounded-lg border border-amber-300 px-4 py-2 text-sm font-semibold text-amber-900 hover:bg-amber-50 disabled:cursor-default disabled:opacity-60"
                      >
                        Record Technical Timing Failure
                      </button>
                    )}
                  </div>
                </div>

                {executionProtocol && (
                  <p className="mt-3 text-xs leading-5 text-muted-foreground">
                    {executionProtocol.finishRule}
                  </p>
                )}
              </div>
            </section>
          ) : confirmStep ? (
            <section className="rounded-2xl border bg-card p-5 sm:p-7">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Ready ✓
                </span>
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Observe ✓
                </span>
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Record ✓
                </span>
                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary">
                  Confirm
                </span>
              </div>

              <p className="mt-4 text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                Opportunity {opportunityNumber}
              </p>
              <h2 className="mt-1 text-2xl font-semibold">
                Confirm what happened
              </h2>
              <p className="mt-2 text-sm text-muted-foreground">
                {recordedBehaviorCount} / {currentProbeDimensions.length} behaviors recorded.
                Record any intervention separately before committing this opportunity.
              </p>

              {timingBoundaryRequired && (
                <div className="mt-4 rounded-xl border p-4 text-sm">
                  <span className="font-medium">
                    {currentTimingMode === "timed" ? "Timed boundary recorded." : "Passive execution boundary recorded."}
                  </span>
                  <span className="ml-1 text-muted-foreground">
                    Specialist observation/admin time is outside the student's execution interval.
                  </span>
                </div>
              )}

              <div className="mt-5">
                <h3 className="text-lg font-semibold">Did you intervene?</h3>
                <p className="mt-1 text-sm text-muted-foreground">
                  Teaching or first-step assistance cannot silently remain
                  baseline diagnosis evidence.
                </p>

                <div className="mt-4 grid gap-3 md:grid-cols-2">
                  {SUPPORT_OPTIONS.map((option) => (
                    <button
                      key={option.value}
                      type="button"
                      onClick={() => setSupportEvent(option.value)}
                      className={[
                        "rounded-xl border p-4 text-left",
                        supportEvent === option.value
                          ? "border-primary bg-primary/5 ring-1 ring-primary"
                          : "",
                        option.contaminated ? "border-amber-500/30" : "",
                      ].join(" ")}
                    >
                      <span className="block text-sm font-medium">
                        {option.title}
                      </span>
                      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
                        {option.detail}
                      </span>
                    </button>
                  ))}
                </div>
              </div>

              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted/50"
                  onClick={backWithinOpportunity}
                  disabled={submitting}
                >
                  Back to observations
                </button>
                <button
                  type="button"
                  disabled={!allDimensionsComplete || submitting}
                  onClick={submitProbe}
                  className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {submitting
                    ? "Recording evidence..."
                    : "Confirm Opportunity " + opportunityNumber}
                </button>
              </div>
            </section>
          ) : activeLayer && activeDimension && activeDimensionId ? (
            <section data-testid="evidence-diagnosis-observe" className="rounded-2xl border bg-card p-5 sm:p-7">
              <div className="flex flex-wrap items-center gap-2 text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Ready ✓
                </span>
                <span className="rounded-full border border-primary/15 px-2 py-1">
                  Observe ✓
                </span>
                <span className="rounded-full bg-primary/10 px-2 py-1 text-primary">
                  Record
                </span>
                <span className="text-primary/30">→</span>
                <span>Confirm</span>
              </div>

              <div className="mt-4 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div>
                  <p className="text-xs font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                    Opportunity {opportunityNumber}
                  </p>
                  <h2 className="mt-1 text-2xl font-semibold">
                    {currentProbe.label}
                  </h2>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Evidence layer {activeLayerIndex + 1} of {groupedDimensions.length} · {activeLayer.phase}
                    {" "}· Observation {activeObservationIndex + 1} of {currentProbeDimensions.length}
                  </p>
                </div>
                <div className="rounded-lg border px-3 py-2 text-xs text-muted-foreground">
                  {recordedBehaviorCount} / {currentProbeDimensions.length} recorded
                </div>
              </div>

              <div className="mt-4 rounded-xl border border-primary/15 bg-background/70 px-4 py-3">
                <p className="text-[10px] font-semibold uppercase tracking-[0.08em] text-muted-foreground">
                  Evidence question
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  {currentProbe.evidenceQuestion}
                </p>
              </div>

              <div className="mt-4 rounded-xl border bg-background/70 px-4 py-3">
                <p className="text-sm font-medium text-foreground">
                  Student response complete
                </p>
                <p className="mt-1 text-xs leading-5 text-muted-foreground">
                  Record only what this completed opportunity actually exposed. Do not infer missing behavior from hindsight.
                </p>
              </div>


              <div className="mt-5 rounded-xl border p-4">
                <p className="font-medium">{activeDimension.label}</p>
                <p className="mt-1 text-sm leading-6 text-muted-foreground">
                  {activeDimension.observationQuestion}
                </p>
                <div className="mt-4 grid gap-2 lg:grid-cols-2">
                  {activeDimension.options.map((option) => (
                    <BehaviorOption
                      key={option.id}
                      option={option}
                      selected={observations[activeDimensionId] === option.id}
                      onSelect={() =>
                        setObservations((current) => ({
                          ...current,
                          [activeDimensionId]: option.id,
                        }))
                      }
                    />
                  ))}
                </div>
              </div>

              <div className="mt-6 flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
                <button
                  type="button"
                  className="rounded-lg border px-4 py-2 text-sm font-medium hover:bg-muted/50 disabled:cursor-default disabled:opacity-50"
                  onClick={backWithinOpportunity}
                  disabled={activeObservationIndex === 0}
                >
                  Previous observation
                </button>
                <button
                  type="button"
                  disabled={!activeObservationComplete}
                  onClick={continueFromObservation}
                  className="rounded-lg bg-primary px-5 py-2.5 text-sm font-medium text-primary-foreground disabled:cursor-not-allowed disabled:opacity-50"
                >
                  {activeObservationIndex === currentProbeDimensions.length - 1
                    ? "Review Opportunity"
                    : "Next observation"}
                </button>
              </div>
            </section>
          ) : null
        ) : null}
      </div>
    </main>
  );
}

function BehaviorOption({
  option,
  selected,
  onSelect,
}: {
  option: DiagnosisObservationOption;
  selected: boolean;
  onSelect: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onSelect}
      className={[
        "rounded-lg border p-3 text-left transition",
        selected
          ? "border-primary bg-primary/5 ring-1 ring-primary"
          : "hover:bg-muted/50",
      ].join(" ")}
    >
      <span className="block text-sm font-medium">{option.label}</span>
      <span className="mt-1 block text-xs leading-5 text-muted-foreground">
        {option.detail}
      </span>
    </button>
  );
}

function ResultCell({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-xl border p-4">
      <p className="text-xs uppercase tracking-wide text-muted-foreground">
        {label}
      </p>
      <p className="mt-1 font-semibold">{value}</p>
    </div>
  );
}

