import { useEffect, useMemo, useRef, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useNavigate, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  ArrowLeft,
  CheckCircle2,
  FlaskConical,
  History,
  ShieldCheck,
} from "lucide-react";
import { ApiRequestError, apiRequest } from "@/lib/queryClient";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import {
  instructionPromptDisplayText,
  instructionPromptLabelFor,
} from "@/lib/instructionPromptLabel";
import {
  LiveObservationField,
  LivePhaseContext,
  LiveRepContextCard,
  LiveRepStage,
  LiveSandboxStudentResponse,
  LiveSupportPanel,
  liveObservationLabel,
  liveObservationOptionDetails,
  liveObservationQuestion,
  liveTrainingActiveRules,
  liveTrainingInstruction,
  type LivePhaseLabel,
} from "@/components/tutor/TrainingLiveDeliveryUi";
import { ResponseSnapshotCard } from "@/components/tutor/ResponseSnapshotCard";
import type { ResponseSnapshotV1 } from "@shared/responseSnapshot";
import { SANDBOX_COVERAGE_CONTINUATION_CHECKPOINT_SESSIONS, SANDBOX_COVERAGE_TARGET_SESSIONS } from "@shared/sandboxQualificationPolicy";
import { sandboxRequiresPrerequisiteSentinel } from "@shared/sandboxPrerequisiteProbe";
import { sandboxTargetedRediagnosisCopy } from "@shared/sandboxCompletionDirection";
import { displayTopicStability, topicStabilityConfirmationLabel } from "@shared/topicStabilityPresentation";
import {
  NEXT_ACTION_ENGINE,
  type TopicPhase,
  type TopicStability,
} from "@shared/topicConditioningEngine";

type EvidenceStatus = "observed" | "not_observed" | "confounded";
type InterventionEvent =
  | "none"
  | "neutral_clarification"
  | "first_step_confirmation"
  | "method_or_step_prompt"
  | "full_rescue_or_teaching"
  | "timer_changed";

type DiagnosisSupportEvent =
  | "none"
  | "neutral_clarification"
  | "first_step_confirmation"
  | "teaching";

type PodData = {
  assignment?: {
    id?: string | null;
    operationalMode?: string | null;
    operational_mode?: string | null;
  } | null;
  students?: Array<{
    id: string;
    name?: string | null;
    grade?: string | null;
  }>;
};

type CapabilityId =
  | "condition_integrity"
  | "observation_integrity"
  | "evidence_integrity"
  | "authority_integrity"
  | "continuity_integrity";

type Readiness = {
  policyAvailable: boolean;
  policyStatus?: "candidate" | "approved";
  evidenceReady: boolean;
  practicalsReady: boolean;
  automaticTransition: false;
  nextStage: "practicals";
  earliestUnsupportedCapability: CapabilityId | null;
  phasesRepresented: string[];
  longitudinalTrajectoryEstablished: boolean;
  layers: Array<{
    layer: CapabilityId;
    state: string;
    validOpportunityCount: number;
    supportedCount: number;
    breakdownCount: number;
    recoveredAfterBreakdown: boolean;
    minimumValidOpportunities: number;
    prerequisiteSupported: boolean;
    authoritative: boolean;
  }>;
  breadthReady?: boolean;
  longitudinalReady?: boolean;
  exposure?: {
    distinctPhases: number;
    distinctSets: number;
    distinctRepPositions: number;
    completedSessions: number;
    stateChangeObserved: boolean;
    breakdownRecoveryObserved: boolean;
  };
  qualification?: {
    policyVersion: number;
    activated: boolean;
    developmentCoverageReady: boolean;
    developmentCoverageCompletedSessions?: number;
    developmentCoverageTargetSessions?: number;
    developmentCoverageContinuationCheckpointSessions?: number;
    qualificationReady: boolean;
    qualifyingSessions: number;
    requiredSessions: number;
    phaseCounts: Record<string, number>;
    phaseMinimums: Record<string, number>;
    coverageCategories?: Array<{
      key: string;
      label: string;
      met: number;
      required: number;
      completedOpportunities: number;
      requiredOpportunities: number;
    }>;
    reason: string;
    sourceStatus?: "available" | "unavailable";
    sourceGaps?: string[];
  };
  reason: string;
};

type SandboxField = {
  fieldKey: string;
  dimensionId: string;
  options: Array<{
    optionId: string;
    label: string;
    requiresPrerequisiteSentinel?: boolean;
  }>;
};

type InterventionOption = {
  id: InterventionEvent;
  label: string;
  detail: string;
};

type EnvironmentForm = {
  bankKey: string;
  bankVersion: number;
  bankTitle: string;
  sandboxStudent: {
    id: string;
    name: string;
    grade: string | null;
  };
  trajectoryId: string;
  sessionNumber: number;
  status:
    | "rep_ready"
    | "session_complete"
    | "targeted_rediagnosis_required"
    | "rediagnosis_probe_ready"
    | "rediagnosis_blocked"
    | "rediagnosis_resolution_ready";
  canContinue?: boolean;
  prescribedPhase: string;
  prescribedStability: string;
  targetPhase?: string | null;
  completedSession?: {
    completedSessionNumber: number;
    nextSessionNumber: number;
    completedPhase: string;
    completedAt: string;
    specialistAuthority: null | {
      route: string;
      nextPhase: string;
      nextStability: string;
      targetPhase: string | null;
      reason: string;
      transitionReason?: string | null;
    };
    authorityAligned: boolean;
    stateTrackAligned: boolean;
    responseSnapshot: ResponseSnapshotV1;
  };
  rediagnosisRunId?: string;
  sequenceNumber?: number;
  turnFormId?: string;
  reason?: string;
  probe?: {
    probeId: string;
    label: string;
    primaryPhase: string;
    evidenceQuestion: string;
    specialistInstruction: string;
    constraints: Record<string, unknown>;
    studentBehavior: string;
    fields: Array<{
      dimensionId: string;
      label: string;
      observationQuestion: string;
      options: Array<{ behaviorId: string; label: string; detail: string }>;
    }>;
    supportOptions: Array<{
      id: DiagnosisSupportEvent;
      label: string;
      detail: string;
    }>;
  };
  sessionProgress?: {
    completedReps: number;
    totalReps: number;
  };
  eventSequence?: number;
  eventFormId?: string;
  preparationCaptureEnabled?: boolean;
  preparationRecorded?: boolean;
  rep?: {
    setId: string;
    setName: string;
    setPurpose: string;
    setIndex: number;
    setCount: number;
    repCount: number;
    constraints: Record<string, unknown>;
    repNumber: number;
    studentBehavior: string;
    fields: SandboxField[];
    interventionOptions: InterventionOption[];
    prerequisiteSentinel: null | {
      targetPhase: string;
      evidenceQuestion: string;
      specialistInstruction: string;
      simulatedFollowUp: string | null;
      options: Array<{
        id: "held" | "contradicted" | "not_observed" | "confounded";
        label: string;
      }>;
    };
    inheritedRescueSignal: null | {
      evidenceQuestion: string;
      options: Array<{
        id: "none" | "isolated" | "repeated" | "not_observed" | "confounded";
        label: string;
        detail: string;
      }>;
    };
  };
  readiness: Readiness;
  studentStateAuthoritative: false;
  evidenceScope: "sandbox";
};

type RepResult = {
  studentId: string;
  eventId: string;
  completedAt: string;
  eventSequence: number;
  sessionNumber: number;
  phase: string;
  setId: string;
  repNumber: number;
  matchingObservations: number;
  totalObservations: number;
  observationExact: boolean;
  evidenceExact: boolean;
  conditionKept: boolean | null;
  sessionCompleted: boolean;
  sessionAuthority: null | {
    specialist: {
      route: string;
      nextPhase: string;
      nextStability: string;
      targetPhase: string | null;
      reason: string;
    };
    authorityAligned: boolean;
    stateTrackAligned: boolean;
  };
  responseSnapshot: ResponseSnapshotV1 | null;
  completedScheduledSession: null | {
    id: string;
    status: "completed";
    completedAt: string;
    parentId: string;
    enrollmentId: string | null;
  };
  nextEnvironment: EnvironmentForm | null;
  replayed: boolean;
};

type DiagnosisResult = {
  turnId: string;
  completedAt: string;
  sequenceNumber: number;
  probeId: string;
  matchingObservations: number;
  totalObservations: number;
  observationExact: boolean;
  conditionConformed: boolean;
  authorityAligned: boolean;
  diagnosisComplete: boolean;
  blocked: boolean;
  specialistPlacement: null | { phase: string | null; stability: string | null };
  readiness: Readiness;
};

type HistoryData = {
  sandboxStudent: {
    id: string;
    name: string;
    grade: string | null;
  };
  trajectory: {
    id: string;
    sessionNumber: number;
    prescribedPhase: string;
    prescribedStability: string;
    activeTopicKey?: string | null;
    divergenceActive: boolean;
    route: string;
    targetPhase: string | null;
    completedRepCount: number;
  };
  events: Array<{
    id: string;
    eventSequence: number;
    sessionNumber: number;
    phase: string;
    topicKey?: string | null;
    setId: string;
    repNumber: number;
    conditionKept: boolean | null;
    matchingObservations: number;
    totalObservations: number;
    observationExact: boolean | null;
    evidenceExact: boolean | null;
    completedAt: string;
  }>;
  sessions: Array<{
    id: string;
    sessionNumber: number;
    phase: string;
    topicKey?: string | null;
    authorityAligned: boolean;
    stateTrackAligned: boolean;
    completedAt: string;
  }>;
  readiness: Readiness;
};

type Selection = {
  optionId: string;
  evidenceStatus: EvidenceStatus;
};

const CAPABILITY_LABELS: Record<CapabilityId, string> = {
  condition_integrity: "Condition Integrity",
  observation_integrity: "Observation Integrity",
  evidence_integrity: "Evidence Integrity",
  authority_integrity: "Authority Integrity",
  continuity_integrity: "Continuity Integrity",
};

const SANDBOX_PHASES = [
  "Clarity",
  "Structured Execution",
  "Controlled Discomfort",
  "Time Pressure Stability",
] as const;

const humanize = (value: string) =>
  String(value || "")
    .replace(/[._]/g, " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());

export default function SpecialistSandboxSimulation({
  studentIdOverride,
  tutorAssignmentIdOverride,
  operationalModeOverride,
  embedded = false,
}: {
  studentIdOverride?: string;
  tutorAssignmentIdOverride?: string;
  operationalModeOverride?: string;
  embedded?: boolean;
} = {}) {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const queryClient = useQueryClient();
  const [selections, setSelections] = useState<Record<string, Selection>>({});
  const [interventionEvent, setInterventionEvent] = useState<InterventionEvent>("none");
  const [lastResult, setLastResult] = useState<RepResult | null>(null);
  const [observationFormId, setObservationFormId] = useState<string>();
  const [repNotice, setRepNotice] = useState<string>();
  const [diagnosisSelections, setDiagnosisSelections] = useState<Record<string, string>>({});
  const [diagnosisSupportEvent, setDiagnosisSupportEvent] =
    useState<DiagnosisSupportEvent>("none");
  const [lastDiagnosisResult, setLastDiagnosisResult] =
    useState<DiagnosisResult | null>(null);
  const [prerequisiteSentinel, setPrerequisiteSentinel] = useState<
    "held" | "contradicted" | "not_observed" | "confounded" | null
  >(null);
  const [prerequisiteProbeStarted, setPrerequisiteProbeStarted] = useState(false);
  const [inheritedRescueSignal, setInheritedRescueSignal] = useState<
    "none" | "isolated" | "repeated" | "not_observed" | "confounded" | null
  >(null);
  const [repStarted, setRepStarted] = useState(false);
  const [supportPickerOpen, setSupportPickerOpen] = useState(false);
  const [showEvidenceExceptions, setShowEvidenceExceptions] = useState(false);
  const [showCoverage, setShowCoverage] = useState(false);

  const requiresPodData = !(
    embedded &&
    studentIdOverride &&
    tutorAssignmentIdOverride &&
    operationalModeOverride
  );
  const podQuery = useQuery<PodData>({
    queryKey: ["/api/tutor/pod"],
    retry: false,
    enabled: requiresPodData,
  });

  const assignment = podQuery.data?.assignment;
  const tutorAssignmentId = String(
    tutorAssignmentIdOverride || assignment?.id || "",
  );
  const operationalMode = String(
    operationalModeOverride ||
      assignment?.operationalMode ||
      assignment?.operational_mode ||
      "",
  ).toLowerCase();
  const inSandbox = operationalMode === "sandbox";
  const sandboxStudents = (podQuery.data?.students || []).filter(
    (student) => Boolean(student?.id),
  );
  const requestedStudentId = String(
    studentIdOverride || searchParams.get("studentId") || "",
  ).trim();
  // An explicit deep link is an identity request, not a preference to fall
  // back to another learner. The Pod card collection may be narrower than the
  // server-authorized synthetic Sandbox students (e.g. controlled Proof QA).
  // Keep backend assertSandboxAccess + confirmed-booking authority as the
  // security boundary; invalid or unassigned IDs must fail closed there.
  const selectedSandboxStudent =
    sandboxStudents.find((student) => String(student.id) === requestedStudentId) ||
    (!requestedStudentId ? sandboxStudents[0] || null : null);
  const studentId = String(requestedStudentId || selectedSandboxStudent?.id || "");
  const requestedSandboxSessionNumberRaw = Number(
    searchParams.get("sandboxSession") || 0,
  );
  const requestedSandboxSessionNumber =
    Number.isInteger(requestedSandboxSessionNumberRaw) &&
    requestedSandboxSessionNumberRaw > 0
      ? requestedSandboxSessionNumberRaw
      : null;
  const scheduledSessionId = String(searchParams.get("scheduledSessionId") || "").trim();
  const routeTopic = String(searchParams.get("topic") || "").trim() || "Sandbox practice";

  useEffect(() => {
    setSelections({});
    setInterventionEvent("none");
    setPrerequisiteSentinel(null);
    setPrerequisiteProbeStarted(false);
    setInheritedRescueSignal(null);
    setDiagnosisSelections({});
    setDiagnosisSupportEvent("none");
    setLastDiagnosisResult(null);
    setRepStarted(false);
    setSupportPickerOpen(false);
    setShowEvidenceExceptions(false);
  }, [studentId]);

  const environmentQueryKey = [
    "sandbox-environment",
    tutorAssignmentId,
    studentId,
    requestedSandboxSessionNumber,
    scheduledSessionId,
    routeTopic,
  ] as const;

  const runnerContext = JSON.stringify(environmentQueryKey);
  const currentRunnerContext = useRef(runnerContext);
  useEffect(() => {
    currentRunnerContext.current = runnerContext;
    setRepNotice(undefined);
    setLastResult(null);
  }, [runnerContext]);

  const fetchEnvironment = async (resumeOnly = false): Promise<EnvironmentForm> => {
    const params = new URLSearchParams({
      tutorAssignmentId, studentId, topic: routeTopic,
    });
    if (requestedSandboxSessionNumber) params.set("sessionNumber", String(requestedSandboxSessionNumber));
    if (scheduledSessionId) params.set("scheduledSessionId", scheduledSessionId);
    if (resumeOnly) params.set("resumeOnly", "1");
    const response = await apiRequest("GET", `/api/tutor/sandbox-environment?${params}`);
    return response.json();
  };
  const refreshCurrentEnvironment = async () => {
    await queryClient.cancelQueries({ queryKey: environmentQueryKey, exact: true });
    const current = await fetchEnvironment(true);
    queryClient.setQueryData<EnvironmentForm>(environmentQueryKey, current);
  };
  const environmentQuery = useQuery<EnvironmentForm>({
    queryKey: environmentQueryKey,
    enabled: Boolean(tutorAssignmentId && studentId && inSandbox),
    retry: false,
    staleTime: 0,
    queryFn: () => fetchEnvironment(),
  });

  const historyQuery = useQuery<HistoryData>({
    queryKey: ["sandbox-environment-history", tutorAssignmentId, studentId],
    enabled: Boolean(tutorAssignmentId && studentId && inSandbox),
    retry: false,
    queryFn: async () => {
      const response = await apiRequest(
        "GET",
        `/api/tutor/sandbox-environment/history?tutorAssignmentId=${encodeURIComponent(tutorAssignmentId)}&studentId=${encodeURIComponent(studentId)}`,
      );
      return response.json();
    },
  });

  const form = environmentQuery.data;
  const rep = form?.status === "rep_ready" ? form.rep : undefined;

  useEffect(() => {
    setObservationFormId(form?.eventFormId);
    setSelections({});
    setInterventionEvent("none");
    setPrerequisiteSentinel(null);
    setPrerequisiteProbeStarted(false);
    setInheritedRescueSignal(null);
    setRepStarted(false);
    setSupportPickerOpen(false);
    setShowEvidenceExceptions(false);
  }, [form?.eventFormId, form?.turnFormId]);
  const diagnosisProbe =
    form?.status === "rediagnosis_probe_ready" ? form.probe : undefined;

  const completedObservationCount = useMemo(() => {
    if (!rep) return 0;
    return rep.fields.filter((field) => selections[field.fieldKey]?.optionId).length;
  }, [rep, selections]);

  const requiresPrerequisiteSentinel = Boolean(
    rep?.prerequisiteSentinel &&
      sandboxRequiresPrerequisiteSentinel(rep.fields, selections),
  );

  const requiresInheritedRescueSignal = Boolean(rep?.inheritedRescueSignal);

  const allComplete =
    Boolean(rep && form?.eventFormId && observationFormId === form.eventFormId) &&
    completedObservationCount === (rep?.fields.length || 0) &&
    (rep?.fields.length || 0) > 0 &&
    (!requiresPrerequisiteSentinel || (prerequisiteProbeStarted && Boolean(prerequisiteSentinel))) &&
    (!requiresInheritedRescueSignal || Boolean(inheritedRescueSignal));

  const diagnosisObservationCount = useMemo(() => {
    if (!diagnosisProbe) return 0;
    return diagnosisProbe.fields.filter(
      (field) => diagnosisSelections[field.dimensionId],
    ).length;
  }, [diagnosisProbe, diagnosisSelections]);

  const diagnosisAllComplete =
    Boolean(diagnosisProbe) &&
    diagnosisObservationCount === (diagnosisProbe?.fields.length || 0) &&
    (diagnosisProbe?.fields.length || 0) > 0;

  const chooseOption = (fieldKey: string, optionId: string) => {
    setSelections((current) => ({
      ...current,
      [fieldKey]: {
        optionId,
        evidenceStatus: "observed",
      },
    }));
  };

  const chooseStatus = (
    fieldKey: string,
    evidenceStatus: EvidenceStatus,
    fallbackOptionId?: string,
  ) => {
    setSelections((current) => {
      const existing = current[fieldKey];
      if (evidenceStatus === "observed") {
        if (!existing?.optionId) return current;
        return { ...current, [fieldKey]: { ...existing, evidenceStatus } };
      }
      const optionId = existing?.optionId || String(fallbackOptionId || "").trim();
      if (!optionId) return current;
      return {
        ...current,
        [fieldKey]: {
          optionId,
          evidenceStatus,
        },
      };
    });
  };

  const applyDiagnosisRoute = useMutation({
    mutationFn: async (action: "resolve" | "continue") => {
      const response = await apiRequest("POST", `/api/tutor/sandbox-environment/rediagnosis/${action}`, {
        tutorAssignmentId, studentId, trajectoryId: form?.trajectoryId,
        rediagnosisRunId: form?.rediagnosisRunId, scheduledSessionId,
      });
      return response.json();
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["sandbox-environment", tutorAssignmentId, studentId] }),
        queryClient.invalidateQueries({ queryKey: ["sandbox-environment-history", tutorAssignmentId, studentId] }),
      ]);
    },
  });

  const submitDiagnosisProbe = useMutation({
    mutationFn: async () => {
      if (
        !form ||
        form.status !== "rediagnosis_probe_ready" ||
        !diagnosisProbe ||
        !form.rediagnosisRunId ||
        !form.sequenceNumber ||
        !form.turnFormId ||
        !diagnosisAllComplete
      ) {
        throw new Error("Record every prescribed diagnosis observation before continuing.");
      }

      const response = await apiRequest(
        "POST",
        "/api/tutor/sandbox-environment/rediagnosis",
        {
          tutorAssignmentId,
          studentId,
          bankVersion: form.bankVersion,
          trajectoryId: form.trajectoryId,
          scheduledSessionId,
          rediagnosisRunId: form.rediagnosisRunId,
          sequenceNumber: form.sequenceNumber,
          turnFormId: form.turnFormId,
          submission: {
            probeId: diagnosisProbe.probeId,
            supportEvent: diagnosisSupportEvent,
            observations: diagnosisProbe.fields.map((field) => ({
              dimensionId: field.dimensionId,
              behaviorId: diagnosisSelections[field.dimensionId],
            })),
          },
        },
      );
      return response.json() as Promise<DiagnosisResult>;
    },
    onSuccess: async (result) => {
      setLastDiagnosisResult(result);
      setDiagnosisSelections({});
      setDiagnosisSupportEvent("none");
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["sandbox-environment", tutorAssignmentId, studentId],
        }),
        queryClient.invalidateQueries({
          queryKey: ["sandbox-environment-history", tutorAssignmentId, studentId],
        }),
      ]);
    },
  });

  const submitRep = useMutation({
    onMutate: () => setRepNotice(undefined),
    mutationFn: async (attempt: { formId?: string; context: string }) => {
      if (
        !form ||
        attempt.formId !== form.eventFormId ||
        form.status !== "rep_ready" ||
        !rep ||
        !form.eventFormId ||
        !form.eventSequence ||
        !allComplete
      ) {
        throw new Error("Record every required observation before submitting this rep.");
      }

      const response = await apiRequest(
        "POST",
        "/api/tutor/sandbox-environment/rep",
        {
          tutorAssignmentId,
          studentId,
          bankVersion: form.bankVersion,
          trajectoryId: form.trajectoryId,
          eventSequence: form.eventSequence,
          eventFormId: form.eventFormId,
          ...(scheduledSessionId ? { scheduledSessionId } : {}),
          topic: routeTopic,
          submission: {
            interventionEvent,
            ...(requiresPrerequisiteSentinel && prerequisiteSentinel
              ? { prerequisiteSentinel }
              : {}),
            ...(requiresInheritedRescueSignal && inheritedRescueSignal
              ? { inheritedRescueSignal }
              : {}),
            observations: Object.fromEntries(
              rep.fields.map((field) => [
                field.fieldKey,
                {
                  optionId: selections[field.fieldKey].optionId,
                  evidenceStatus: selections[field.fieldKey].evidenceStatus,
                },
              ]),
            ),
          },
        },
      );
      return response.json() as Promise<RepResult>;
    },
    onError: async (error, attempt) => {
      if (!(error instanceof ApiRequestError) || error.status !== 409 ||
          attempt.context !== currentRunnerContext.current) return;
      setObservationFormId(current => current === attempt.formId ? undefined : current);
      let notice = "The runner was refreshed. Review the current lesson before recording more evidence.";
      try {
        await refreshCurrentEnvironment();
      } catch {
        notice = "Reopen the lesson from Sessions to check its current state.";
      }
      if (attempt.context === currentRunnerContext.current) setRepNotice(notice);
    },
    onSuccess: async (result, attempt) => {
      if (attempt.context !== currentRunnerContext.current) return;
      await queryClient.cancelQueries({ queryKey: environmentQueryKey, exact: true });
      if (attempt.context !== currentRunnerContext.current) return;
      if (result.nextEnvironment) {
        queryClient.setQueryData<EnvironmentForm>(environmentQueryKey, result.nextEnvironment);
      }
      setLastResult(result);
      if (result.replayed) setRepNotice("Your rep was already recorded.");
      if (!result.nextEnvironment) {
        let notice = "Your rep was recorded.";
        try {
          await refreshCurrentEnvironment();
        } catch {
          notice = "Your rep was recorded. Reopen the lesson from Sessions to continue.";
        }
        if (attempt.context !== currentRunnerContext.current) return;
        setRepNotice(notice);
      }
      setSelections({});
      setInterventionEvent("none");
      setPrerequisiteSentinel(null);
      setPrerequisiteProbeStarted(false);
      setInheritedRescueSignal(null);
      setRepStarted(false);
      setSupportPickerOpen(false);
      setShowEvidenceExceptions(false);
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: ["sandbox-environment-history", tutorAssignmentId, studentId],
        }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/pod"] }),
        queryClient.invalidateQueries({
          queryKey: [`/api/tutor/students/${studentId}/training-sessions`],
        }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/sessions"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/development-pathway"] }),
        queryClient.invalidateQueries({ queryKey: ["/api/tutor/pod-alignment-summary"] }),
      ]);
    },
  });

  const confirmRep = () => submitRep.mutate({ formId: form?.eventFormId, context: runnerContext });

  if (requiresPodData && podQuery.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        Loading Specialist assignment...
      </div>
    );
  }

  if (!tutorAssignmentId) {
    return (
      <div className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl">
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              A Specialist assignment is required before Sandbox can begin.
            </AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  if (inSandbox && !studentId) {
    return (
      <div className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl space-y-5">
          <Button variant="ghost" onClick={() => navigate("/specialist/pod")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Pod
          </Button>
          <Alert>
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              No synthetic Sandbox student is assigned to this Specialist yet.
            </AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  if (!inSandbox) {
    return (
      <div className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl space-y-5">
          <Button variant="ghost" onClick={() => navigate("/specialist/pod")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Pod
          </Button>
          <Alert>
            <ShieldCheck className="h-4 w-4" />
            <AlertDescription>
              Sandbox opens only after the Specialist enters Sandbox mode. Training Capability
              Checks remain separate.
            </AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  if (environmentQuery.isLoading) {
    return (
      <div className="min-h-screen flex items-center justify-center text-sm text-muted-foreground">
        Preparing the Sandbox student...
      </div>
    );
  }

  if (environmentQuery.error || !form) {
    return (
      <div className="min-h-screen bg-background px-4 py-12">
        <div className="mx-auto max-w-3xl space-y-5">
          <Button variant="ghost" onClick={() => navigate("/specialist/pod")}>
            <ArrowLeft className="mr-2 h-4 w-4" /> Back to Pod
          </Button>
          <Alert variant="destructive">
            <AlertCircle className="h-4 w-4" />
            <AlertDescription>
              {repNotice ?? (environmentQuery.error instanceof Error
                ? environmentQuery.error.message
                : "The stateful Sandbox environment is not available yet.")}
            </AlertDescription>
          </Alert>
        </div>
      </div>
    );
  }

  const readiness = form.readiness;

  const prescribedPhase = (
    ["Clarity", "Structured Execution", "Controlled Discomfort", "Time Pressure Stability"].includes(
      form.prescribedPhase,
    )
      ? form.prescribedPhase
      : "Clarity"
  ) as LivePhaseLabel;

  if (form.status === "session_complete" && form.completedSession) {
    const snapshot = form.completedSession.responseSnapshot;
    const authority = form.completedSession.specialistAuthority;
    const phaseBefore =
      snapshot.engineOutcomeRef.phaseBefore || form.completedSession.completedPhase;
    const stabilityBefore = snapshot.engineOutcomeRef.stabilityBefore;
    const phaseAfter =
      (snapshot.engineOutcomeRef.phaseAfter || authority?.nextPhase || null) as TopicPhase | null;
    const stabilityAfter =
      (snapshot.engineOutcomeRef.stabilityAfter || authority?.nextStability || null) as TopicStability | null;
    const transitionReason = String(
      snapshot.engineOutcomeRef.transitionReason || authority?.transitionReason || "remain",
    ).toLowerCase();
    const nextActionData =
      phaseAfter && stabilityAfter ? NEXT_ACTION_ENGINE[phaseAfter]?.[stabilityAfter] : null;
    const enteredMaintenanceCheckpoint =
      (transitionReason === "high maintenance entry" ||
        transitionReason === "stability advance") &&
      phaseBefore === phaseAfter &&
      stabilityBefore === "High" &&
      stabilityAfter === "High Maintenance";
    const targetedRediagnosisCopy = sandboxTargetedRediagnosisCopy({
      topic: routeTopic,
      authority,
    });
    const nextFocusLabel =
      targetedRediagnosisCopy?.nextFocusLabel ||
      (enteredMaintenanceCheckpoint ? "Immediate Next Drill" : "Next Session Focus");
    const nextFocus =
      targetedRediagnosisCopy?.nextFocus ||
      (enteredMaintenanceCheckpoint
        ? nextActionData?.nextActions?.[0] ||
          nextActionData?.primaryAction ||
          "Not recorded"
        : nextActionData?.primaryAction || "Not recorded");
    const nextConstraint =
      targetedRediagnosisCopy?.nextConstraint || nextActionData?.rules?.[0] || null;
    const formatState = (phase?: string | null, stability?: string | null) =>
      phase && stability
        ? `${phase} · ${displayTopicStability(stability)}${topicStabilityConfirmationLabel(stability, phase) ? " · Confirmation required" : ""}`
        : phase || displayTopicStability(stability) || "Not recorded";
    const sessionResult =
      targetedRediagnosisCopy?.sessionResult ||
      (phaseAfter && stabilityAfter
        ? transitionReason === "stability advance"
          ? `${routeTopic}: stability improved to ${displayTopicStability(stabilityAfter)} in ${phaseAfter}`
          : transitionReason === "stability regress"
            ? displayTopicStability(stabilityBefore) === displayTopicStability(stabilityAfter)
              ? `${routeTopic}: stability held at ${displayTopicStability(stabilityAfter)} in ${phaseAfter}; phase advancement is not authorized`
              : `${routeTopic}: stability regressed to ${displayTopicStability(stabilityAfter)} in ${phaseAfter}`
            : transitionReason === "phase progress"
              ? `${routeTopic}: phase advanced to ${phaseAfter} at ${displayTopicStability(stabilityAfter)} stability`
              : stabilityBefore === "High" && stabilityAfter === "High Maintenance"
                ? `${routeTopic}: High stability held in ${phaseAfter}; exit confirmation required`
                : `${routeTopic}: stability held at ${displayTopicStability(stabilityAfter)} in ${phaseAfter}${topicStabilityConfirmationLabel(stabilityAfter, phaseAfter) ? "; exit confirmation required" : ""}`
        : `${routeTopic}: session evidence recorded`);
    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
        <div>
          <h2 className="text-xl font-bold sm:text-2xl">Training session complete</h2>
          <p className="mt-3 text-sm">
            <span className="font-semibold">Topic:</span> {routeTopic}
          </p>
          <p className="mt-2 text-muted-foreground">{form.sandboxStudent.name}</p>
          <Badge variant="outline" className="mt-2">Sandbox</Badge>
        </div>

        <ResponseSnapshotCard snapshot={snapshot} />

        {authority && (
          <div className="overflow-hidden rounded-xl border border-primary/15 bg-background">
            <div className="bg-primary/5 px-4 py-2">
              <span className="text-sm font-semibold">System Direction</span>
            </div>
            <div className="space-y-3 px-4 py-3 text-sm">
              <div>
                <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                  This Session Result
                </p>
                <p className="font-semibold text-foreground">
                  {sessionResult}
                </p>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">Before</span>
                <span className="font-medium">
                  {formatState(phaseBefore, stabilityBefore)}
                </span>
              </div>
              <div className="flex items-center justify-between gap-3">
                <span className="text-muted-foreground">
                  {targetedRediagnosisCopy?.currentStateLabel || "Now"}
                </span>
                <span className="font-medium">
                  {formatState(phaseAfter, stabilityAfter)}
                </span>
              </div>
              <div className="border-t pt-2">
                <p className="mb-1 text-[11px] uppercase tracking-wide text-muted-foreground">
                  {nextFocusLabel}
                </p>
                <p className="font-semibold text-blue-700">{nextFocus}</p>
                {nextConstraint && (
                  <p className="mt-2 text-xs text-muted-foreground">
                    Constraint: {nextConstraint}
                  </p>
                )}
              </div>
            </div>
          </div>
        )}

        <div className="flex flex-wrap gap-2">
          <Button onClick={() => navigate("/specialist/pod")}>
            Return to Pod
          </Button>
          <p className="w-full text-xs text-muted-foreground">
            {targetedRediagnosisCopy?.footer ||
              "The next Sandbox session starts from the next confirmed weekly lesson."}
          </p>
        </div>
      </div>
    );
  }

  // The existing Map -> Start Session preparation is the ONLY confirmation.
  // Do not create a second checklist before the first Sandbox rep.
  // Server-side rep submission remains blocked until the Map receipt is verified.
  if (form.status === "rep_ready" && form.preparationCaptureEnabled &&
      form.sessionProgress?.completedReps === 0 && !form.preparationRecorded) {
    return (
      <div className="mx-auto max-w-3xl p-4 sm:p-6">
        <Alert>
          <AlertCircle className="h-4 w-4" />
          <AlertDescription className="space-y-3">
            <p>The preparation for this Sandbox lesson has not been verified.</p>
            <p>Open the student's Map, choose <strong>Start Session</strong>,
              review the prescribed preparation rules and confirm once there.
              The current simulated response remains hidden until that evidence is recorded.</p>
            <Button variant="outline" onClick={() => navigate("/specialist/pod")}>
              Return to Pod and Map
            </Button>
          </AlertDescription>
        </Alert>
      </div>
    );
  }

  if (embedded) {
    const fallbackRules = rep
      ? Object.entries(rep.constraints).map(
          ([key, value]) => `${humanize(key)}: ${humanize(String(value))}`,
        )
      : [];
    const activeRules = rep
      ? liveTrainingActiveRules(
          form.prescribedPhase,
          rep.setName,
          fallbackRules,
        )
      : [];
    const liveStage =
      rep && !repStarted
        ? "ready"
        : form.status === "rep_ready" && allComplete
          ? "confirm"
          : form.status === "rediagnosis_probe_ready" && diagnosisAllComplete
            ? "confirm"
            : "observe";

    return (
      <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-xl font-bold sm:text-2xl">
              {form.status === "rediagnosis_probe_ready"
                ? `Targeted Re-Diagnosis - ${form.targetPhase || form.prescribedPhase}`
                : `Training Drill - ${form.prescribedPhase}`}
            </h2>
            <p className="mt-3 text-sm">
              <span className="font-semibold">Diagnostic Topic:</span> {routeTopic}
            </p>
            <p className="mt-4 text-muted-foreground">{form.sandboxStudent.name}</p>
          </div>
          <div className="text-right text-xs text-muted-foreground">
            <p>Sandbox session {form.sessionNumber}</p>
            {form.sessionProgress && (
              <p>
                {form.sessionProgress.completedReps}/{form.sessionProgress.totalReps} reps complete
              </p>
            )}
          </div>
        </div>

        {(form.status !== "rep_ready" ||
          !rep ||
          (rep.setIndex === 1 && rep.repNumber === 1)) && (
          <LivePhaseContext
            phase={
              form.status === "rediagnosis_probe_ready" &&
              form.targetPhase &&
              ["Clarity", "Structured Execution", "Controlled Discomfort", "Time Pressure Stability"].includes(form.targetPhase)
                ? (form.targetPhase as LivePhaseLabel)
                : prescribedPhase
            }
          />
        )}

        {!(rep && !repStarted) && (
          <LiveRepStage stage={liveStage} sandbox />
        )}

        {form.status === "rediagnosis_probe_ready" && diagnosisProbe ? (
          <>
            <div className="mb-4 rounded-xl border border-primary/15 bg-background p-3 shadow-sm">
              <div className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Targeted re-diagnosis · {diagnosisProbe.label}
              </div>
              <div className="mt-1 text-2xl font-black tracking-tight text-foreground sm:text-3xl">
                EVIDENCE PROBE
              </div>
              <p className="mt-2 text-xs text-muted-foreground">
                {diagnosisProbe.evidenceQuestion}
              </p>
              <div className="mt-3 rounded-md border border-primary/20 bg-primary/5 p-2">
                <div className="mb-0.5 text-xs font-semibold text-primary">DO THIS NOW</div>
                <div className="text-xs font-medium text-foreground sm:text-sm">
                  {diagnosisProbe.specialistInstruction}
                </div>
              </div>
              <div className="mt-3 flex flex-wrap gap-1">
                {Object.entries(diagnosisProbe.constraints).map(([key, value]) => (
                  <span
                    key={key}
                    className="rounded border border-primary/15 bg-background px-2 py-0.5 text-xs text-muted-foreground"
                  >
                    {humanize(key)}: {humanize(String(value))}
                  </span>
                ))}
              </div>
            </div>

            <LiveSandboxStudentResponse>
              {diagnosisProbe.studentBehavior}
            </LiveSandboxStudentResponse>

            <LiveSupportPanel
              options={diagnosisProbe.supportOptions}
              selectedId={diagnosisSupportEvent}
              open={supportPickerOpen}
              onToggle={() => setSupportPickerOpen((open) => !open)}
              onSelect={(id) =>
                setDiagnosisSupportEvent(id as DiagnosisSupportEvent)
              }
              showEvidenceExceptions={false}
              onToggleEvidenceExceptions={() => {}}
              evidenceExceptionsEnabled={false}
            />

            <div className="space-y-4">
              {diagnosisProbe.fields.map((field) => (
                <LiveObservationField
                  key={field.dimensionId}
                  question={field.observationQuestion}
                  label={field.label}
                  options={field.options.map((option) => ({
                    id: option.behaviorId,
                    label: option.label,
                  }))}
                  selected={diagnosisSelections[field.dimensionId] || null}
                  optionDetails={Object.fromEntries(
                    field.options.map((option) => [
                      option.behaviorId,
                      option.detail,
                    ]),
                  )}
                  onSelect={(behaviorId) =>
                    setDiagnosisSelections((current) => ({
                      ...current,
                      [field.dimensionId]: behaviorId,
                    }))
                  }
                  showEvidenceExceptions={false}
                  evidenceStatus="observed"
                  onEvidenceStatus={() => {}}
                />
              ))}
            </div>

            <div className="mt-6 flex justify-end">
              <Button
                disabled={!diagnosisAllComplete || submitDiagnosisProbe.isPending}
                onClick={() => submitDiagnosisProbe.mutate()}
              >
                {submitDiagnosisProbe.isPending
                  ? "Recording evidence..."
                  : "Verify Phase"}
              </Button>
            </div>

            {submitDiagnosisProbe.error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {submitDiagnosisProbe.error instanceof Error
                    ? submitDiagnosisProbe.error.message
                    : "Targeted re-diagnosis submission failed."}
                </AlertDescription>
              </Alert>
            )}
          </>
        ) : form.status === "rediagnosis_blocked" || form.status === "rediagnosis_resolution_ready" ? (
          <Card>
            <CardHeader><CardTitle>{form.status === "rediagnosis_resolution_ready" ? "Recorded diagnosis result ready" : "Continue evidence gathering next session"}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p>{form.reason}</p>
              {form.status === "rediagnosis_resolution_ready" ? (
                <Button disabled={applyDiagnosisRoute.isPending} onClick={() => applyDiagnosisRoute.mutate("resolve")}>Apply recorded diagnosis result</Button>
              ) : form.canContinue ? (
                <Button disabled={applyDiagnosisRoute.isPending} onClick={() => applyDiagnosisRoute.mutate("continue")}>Continue in this confirmed lesson</Button>
              ) : <Button onClick={() => navigate("/specialist/sessions")}>Open Sessions for the next confirmed lesson</Button>}
              {applyDiagnosisRoute.error && <p role="alert">{applyDiagnosisRoute.error instanceof Error ? applyDiagnosisRoute.error.message : "The diagnosis route could not be applied."}</p>}
            </CardContent>
          </Card>
        ) : form.status === "targeted_rediagnosis_required" ? (
          <Alert>
            <ShieldCheck className="h-4 w-4" />
            <AlertDescription>
              Earlier prerequisite truth became untrustworthy. The trajectory is preserved and
              ordinary Training is paused while the next targeted re-diagnosis probe is prepared.
            </AlertDescription>
          </Alert>
        ) : rep ? (
          <>
            {repNotice && <p className="mb-4 text-sm" role="status">{repNotice}</p>}
            {!repStarted ? (
              <div className="mb-5 rounded-2xl border border-primary/20 bg-background p-5 shadow-sm">
                <LiveRepStage stage="ready" sandbox />
                <div className="mt-3 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                  Set {rep.setIndex} of {rep.setCount} · {rep.setName}
                </div>
                <div className="mt-1 flex items-end gap-3">
                  <div className="text-4xl font-black tracking-tight text-foreground sm:text-5xl">
                    REP {rep.repNumber}
                  </div>
                  <div className="pb-1 text-sm font-semibold text-muted-foreground">
                    of {rep.repCount}
                  </div>
                </div>
                <p className="mt-3 text-sm leading-6 text-muted-foreground">
                  {rep.setPurpose}
                </p>
                <div className="mt-4 rounded-xl border border-primary/20 bg-primary/5 p-4">
                  <div className="text-[11px] font-semibold uppercase tracking-wide text-primary">
                    {instructionPromptLabelFor(
                      liveTrainingInstruction(form.prescribedPhase, rep.setName),
                    )}
                  </div>
                  <div className="mt-1 text-base font-semibold text-foreground">
                    {instructionPromptDisplayText(
                      liveTrainingInstruction(form.prescribedPhase, rep.setName),
                    )}
                  </div>
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {activeRules.map((rule) => (
                    <span
                      key={rule}
                      className="rounded-full border border-primary/15 px-2.5 py-1 text-xs text-muted-foreground"
                    >
                      {rule}
                    </span>
                  ))}
                </div>
                <p className="mt-4 text-xs leading-5 text-muted-foreground">
                  Use the problem prepared for this opportunity. Once the rep starts, keep
                  attention on the student's response rather than on form administration.
                </p>
                <div className="mt-5 flex justify-end">
                  <Button onClick={() => setRepStarted(true)}>
                    Begin Rep {rep.repNumber}
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <LiveRepContextCard
              setIndex={rep.setIndex}
              setCount={rep.setCount}
              setName={rep.setName}
              repNumber={rep.repNumber}
              repCount={rep.repCount}
              purpose={rep.setPurpose}
              instruction={liveTrainingInstruction(
                form.prescribedPhase,
                rep.setName,
              )}
              activeRules={activeRules}
            />
                <LiveSandboxStudentResponse>
                  {rep.studentBehavior}
                </LiveSandboxStudentResponse>

                <LiveSupportPanel
                  options={rep.interventionOptions}
                  selectedId={interventionEvent}
                  open={supportPickerOpen}
                  onToggle={() => setSupportPickerOpen((open) => !open)}
                  onSelect={(id) => {
                    setInterventionEvent(id as InterventionEvent);
                    setSupportPickerOpen(false);
                  }}
                  showEvidenceExceptions={showEvidenceExceptions}
                  onToggleEvidenceExceptions={() =>
                    setShowEvidenceExceptions((open) => !open)
                  }
                />

                <div className="space-y-4">
                  {rep.fields.map((field) => {
                    const selection = selections[field.fieldKey];
                    return (
                      <LiveObservationField
                        key={field.fieldKey}
                        question={liveObservationQuestion(
                          field.dimensionId,
                          humanize(field.dimensionId),
                        )}
                        label={liveObservationLabel(
                          field.dimensionId,
                          humanize(field.dimensionId),
                        )}
                        options={field.options.map((option) => ({
                          id: option.optionId,
                          label: option.label,
                        }))}
                        optionDetails={liveObservationOptionDetails(
                          field.dimensionId,
                        )}
                        selected={
                          selection?.evidenceStatus === "observed"
                            ? selection.optionId
                            : null
                        }
                        onSelect={(optionId) =>
                          chooseOption(field.fieldKey, optionId)
                        }
                        showEvidenceExceptions={showEvidenceExceptions}
                        evidenceStatus={selection?.evidenceStatus || "observed"}
                        onEvidenceStatus={(status) =>
                          chooseStatus(
                            field.fieldKey,
                            status,
                            field.options[0]?.optionId,
                          )
                        }
                        allowEvidenceExceptionWithoutOption
                      />
                    );
                  })}
                </div>

                {requiresPrerequisiteSentinel && rep.prerequisiteSentinel && (
                  <div className="rounded-xl border border-amber-300 bg-amber-50 p-4 text-amber-950">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-amber-800">
                      Prerequisite sentinel required
                    </div>
                    <p className="mt-2 text-sm font-semibold text-amber-950">
                      {rep.prerequisiteSentinel.evidenceQuestion}
                    </p>
                    <p className="mt-2 text-sm leading-6 text-amber-900">
                      {rep.prerequisiteSentinel.specialistInstruction}
                    </p>
                    <p className="mt-2 text-sm leading-6 text-amber-950">
                      Your observed breakdown is valid evidence. Run this separate stripped-constraint check.
                      Do not change the earlier observations to unlock confirmation.
                    </p>
                    {!prerequisiteProbeStarted ? (
                      <Button
                        type="button"
                        variant="outline"
                        className="mt-4 border-amber-700 bg-white text-amber-950 hover:bg-amber-100 hover:text-amber-950"
                        onClick={() => setPrerequisiteProbeStarted(true)}
                      >
                        {form.prescribedPhase === "Time Pressure Stability"
                          ? "Run untimed check"
                          : "Run prerequisite check"}
                      </Button>
                    ) : (
                      <>
                        <div className="mt-4 rounded-lg border border-amber-300 bg-white p-3 text-amber-950">
                          <div className="text-xs font-semibold uppercase tracking-wide text-amber-800">
                            Simulated follow-up response
                          </div>
                          <p className="mt-2 text-sm leading-6">
                            {rep.prerequisiteSentinel.simulatedFollowUp ||
                              "The simulated case does not provide a separate comparable response. The earlier timed response alone cannot establish the prerequisite."}
                          </p>
                        </div>
                        <p className="mt-3 text-sm font-semibold text-amber-950">
                          What did the separate check actually establish?
                        </p>
                        <div className="mt-2 grid gap-2 sm:grid-cols-2">
                          {rep.prerequisiteSentinel.options.map((option) => (
                            <Button
                              key={option.id}
                              type="button"
                              variant="outline"
                              disabled={
                                !rep.prerequisiteSentinel?.simulatedFollowUp &&
                                (option.id === "held" || option.id === "contradicted")
                              }
                              className={`h-auto justify-start whitespace-normal py-3 text-left ${
                                prerequisiteSentinel === option.id
                                  ? "border-amber-950 bg-amber-950 text-white hover:bg-amber-900 hover:text-white"
                                  : "border-amber-300 bg-white text-amber-950 hover:bg-amber-100 hover:text-amber-950"
                              }`}
                              onClick={() => setPrerequisiteSentinel(option.id)}
                            >
                              {option.label}
                            </Button>
                          ))}
                        </div>
                      </>
                    )}
                  </div>
                )}

                {rep.inheritedRescueSignal && (
                  <div className="rounded-xl border border-primary/15 bg-background p-4">
                    <div className="text-[11px] font-semibold uppercase tracking-wide text-muted-foreground">
                      Inherited rescue signal
                    </div>
                    <p className="mt-2 text-sm font-semibold text-foreground">
                      {rep.inheritedRescueSignal.evidenceQuestion}
                    </p>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2">
                      {rep.inheritedRescueSignal.options.map((option) => (
                        <Button
                          key={option.id}
                          type="button"
                          variant={
                            inheritedRescueSignal === option.id
                              ? "default"
                              : "outline"
                          }
                          className="h-auto justify-start whitespace-normal py-3 text-left"
                          onClick={() => setInheritedRescueSignal(option.id)}
                        >
                          <span>
                            <span className="block font-medium">{option.label}</span>
                            <span className="mt-1 block text-xs opacity-80">
                              {option.detail}
                            </span>
                          </span>
                        </Button>
                      ))}
                    </div>
                  </div>
                )}

                {requiresPrerequisiteSentinel && !prerequisiteSentinel && (
                  <p role="status" className="mt-4 text-sm text-amber-500">
                    Confirm Rep is waiting for the prerequisite follow-up observation, not for stronger timed outcomes.
                  </p>
                )}
                <div className="mt-6 flex justify-end">
                  <Button
                    disabled={!allComplete || submitRep.isPending}
                    onClick={confirmRep}
                  >
                    {submitRep.isPending
                      ? "Recording rep evidence..."
                      : rep.repNumber === rep.repCount
                        ? "Confirm Set"
                        : "Confirm Rep"}
                  </Button>
                </div>

                {submitRep.error && !repNotice && (
                  <Alert variant="destructive">
                    <AlertCircle className="h-4 w-4" />
                    <AlertDescription>
                      {submitRep.error instanceof Error
                        ? submitRep.error.message
                        : "Sandbox rep submission failed."}
                    </AlertDescription>
                  </Alert>
                )}
              </>
            )}
          </>
        ) : null}

      </div>
    );
  }

  return (
    <div className="min-h-screen bg-background px-4 py-8 sm:px-6">
      <div className="mx-auto max-w-5xl space-y-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          {!embedded ? (
            <Button variant="ghost" onClick={() => navigate("/specialist/pod")}>
              <ArrowLeft className="mr-2 h-4 w-4" /> Back to Pod
            </Button>
          ) : (
            <div />
          )}
          <div className="text-right text-xs text-muted-foreground">
            <p>Sandbox session {form.sessionNumber}</p>
            {form.sessionProgress && (
              <p>
                {form.sessionProgress.completedReps}/{form.sessionProgress.totalReps} reps complete
              </p>
            )}
          </div>
        </div>

        {!embedded && (
        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Sandbox student</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  Each synthetic student keeps an independent RI trajectory, session history, breakdown/recovery history, and hidden simulated state.
                </p>
              </div>
              <Badge variant="secondary">
                {form.sandboxStudent.name}{form.sandboxStudent.grade ? ` · Grade ${form.sandboxStudent.grade}` : ""}
              </Badge>
            </div>
          </CardHeader>
          <CardContent>
            <div className="flex flex-wrap gap-2">
              {sandboxStudents.map((student) => {
                const active = String(student.id) === studentId;
                return (
                  <Button
                    key={student.id}
                    type="button"
                    size="sm"
                    variant={active ? "default" : "outline"}
                    onClick={() =>
                      navigate(
                        `/operational/specialist/sandbox?studentId=${encodeURIComponent(String(student.id))}`,
                      )
                    }
                  >
                    {student.name || "Sandbox Student"}
                  </Button>
                );
              })}
            </div>
          </CardContent>
        </Card>
        )}

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <div className="flex items-center gap-2">
                  <FlaskConical className="h-5 w-5" />
                  <CardTitle>Stateful Sandbox</CardTitle>
                </div>
                <p className="mt-2 max-w-3xl text-sm text-muted-foreground">
                  This is one continuing simulated RI student. The system prescribes the
                  condition, the student responds, you record the evidence, and the trajectory
                  continues from what the evidence earns.
                </p>
              </div>
              <div className="flex flex-wrap gap-2">
                <Badge variant="outline">{form.prescribedPhase}</Badge>
                <Badge variant="secondary">{displayTopicStability(form.prescribedStability)}</Badge>
                {topicStabilityConfirmationLabel(form.prescribedStability, form.prescribedPhase) ? (
                  <Badge variant="outline">{topicStabilityConfirmationLabel(form.prescribedStability, form.prescribedPhase)}</Badge>
                ) : null}
              </div>
            </div>
          </CardHeader>
          <CardContent>
            <Alert>
              <ShieldCheck className="h-4 w-4" />
              <AlertDescription>
                The simulated student has hidden canonical truth. Your job is not to make the
                student progress. Preserve the prescribed condition and record what actually
                happened. Sandbox evidence never changes a real student.
              </AlertDescription>
            </Alert>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <CardTitle>Sandbox capability evidence</CardTitle>
                <p className="mt-1 text-sm text-muted-foreground">
                  Readiness follows the earliest unsupported Specialist capability, not a
                  scenario count or average score.
                </p>
              </div>
              <Badge variant={readiness.practicalsReady ? "default" : "outline"}>
                {readiness.practicalsReady
                  ? "Practicals ready"
                  : readiness.evidenceReady
                    ? "Evidence ready"
                    : "Developing"}
              </Badge>
            </div>
          </CardHeader>
          <CardContent className="space-y-4">
            {readiness.policyAvailable ? (
              <>
                <div className="grid gap-3 md:grid-cols-5">
                  {readiness.layers.map((layer) => (
                    <div key={layer.layer} className="rounded-lg border p-3">
                      <p className="text-sm font-medium">
                        {CAPABILITY_LABELS[layer.layer]}
                      </p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {humanize(layer.state)}
                      </p>
                      <p className="mt-2 text-[11px] text-muted-foreground">
                        {layer.validOpportunityCount}/{layer.minimumValidOpportunities} valid opportunities
                      </p>
                    </div>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-between gap-3 text-sm">
                  <span className="text-muted-foreground">
                    {readiness.earliestUnsupportedCapability
                      ? `Current evidence focus: ${CAPABILITY_LABELS[readiness.earliestUnsupportedCapability]}`
                      : "All capability layers currently supported"}
                  </span>
                  {readiness.policyStatus === "candidate" && (
                    <Badge variant="secondary">Policy under validation</Badge>
                  )}
                </div>
              </>
            ) : (
              <p className="text-sm text-muted-foreground">{readiness.reason}</p>
            )}
          </CardContent>
        </Card>

        {readiness.qualification ? (
          <Card>
            <CardHeader>
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <CardTitle>Sandbox qualification progress</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    Your progress shows what remains without revealing hidden student profiles or canonical answers.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Button variant="outline" size="sm" onClick={() => setShowCoverage(true)}>
                    Inspect coverage
                  </Button>
                  <Badge variant={readiness.qualification.qualificationReady ? "default" : "outline"}>
                    {readiness.qualification.qualificationReady
                      ? "Qualified pending TD review"
                      : readiness.qualification.developmentCoverageReady
                        ? "Final run in progress"
                        : "Locked"}
                  </Badge>
                </div>
              </div>
            </CardHeader>
            <CardContent className="space-y-4">
              {!readiness.qualification.developmentCoverageReady &&
              typeof readiness.qualification.developmentCoverageCompletedSessions === "number" ? (
                <div className="rounded-lg border bg-muted/20 p-3" role="status" data-testid="sandbox-runner-coverage-session-target">
                  <p className="text-sm font-semibold">
                    Development coverage: {readiness.qualification.developmentCoverageCompletedSessions} completed sessions · planning aim {readiness.qualification.developmentCoverageTargetSessions || SANDBOX_COVERAGE_TARGET_SESSIONS} · system routes continue through {readiness.qualification.developmentCoverageContinuationCheckpointSessions || SANDBOX_COVERAGE_CONTINUATION_CHECKPOINT_SESSIONS} and beyond as needed
                  </p>
                  {readiness.qualification.developmentCoverageCompletedSessions >= (readiness.qualification.developmentCoverageContinuationCheckpointSessions || SANDBOX_COVERAGE_CONTINUATION_CHECKPOINT_SESSIONS) ? (
                    <Alert className="mt-2">
                      <AlertDescription>
                        Coverage remains incomplete at the planning checkpoint. Continue the system-directed route for each unmet slot. Eligible authored lessons remain available; preserve evidence and record the student's actual response.
                      </AlertDescription>
                    </Alert>
                  ) : readiness.qualification.developmentCoverageCompletedSessions >= (readiness.qualification.developmentCoverageTargetSessions || SANDBOX_COVERAGE_TARGET_SESSIONS) ? (
                    <p className="mt-1 text-xs text-muted-foreground">The planning aim has been reached. Follow the eligible authored route for each unmet slot; the system continues routing until valid coverage is established.</p>
                  ) : (
                    <p className="mt-1 text-xs text-muted-foreground">This is a planning signal, not a progress credit. Only distinct valid evidence completes a coverage slot.</p>
                  )}
                </div>
              ) : null}
              <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-muted/20 p-3">
                <div>
                  <p className="text-sm font-semibold">
                    {readiness.qualification.developmentCoverageReady
                      ? `${readiness.qualification.qualifyingSessions}/${readiness.qualification.requiredSessions} clean sessions credited`
                      : "Graduation run locked"}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {readiness.qualification.developmentCoverageReady
                      ? "Two clean sessions are required in each phase."
                      : "Complete development coverage before final-run sessions can be credited."}
                  </p>
                </div>
                <Badge variant="secondary">Policy v{readiness.qualification.policyVersion || 1}</Badge>
              </div>
              <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
                {SANDBOX_PHASES.map((phase) => {
                  const count = readiness.qualification?.phaseCounts?.[phase] || 0;
                  const required = readiness.qualification?.phaseMinimums?.[phase] || 2;
                  const remaining = Math.max(0, required - count);
                  return (
                    <div key={phase} className="rounded-lg border p-3">
                      <p className="text-xs font-medium">{phase}</p>
                      <p className="mt-1 text-lg font-semibold">
                        {readiness.qualification?.developmentCoverageReady ? `${count}/${required}` : "Locked"}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {readiness.qualification?.developmentCoverageReady
                          ? remaining === 0 ? "Coverage complete" : `${remaining} clean session${remaining === 1 ? "" : "s"} remaining`
                          : "Coverage required first"}
                      </p>
                    </div>
                  );
                })}
              </div>
              <div className="rounded-lg border p-3 text-sm">
                <p className="font-medium">Next requirement</p>
                <p className="mt-1 text-muted-foreground">
                  {!readiness.qualification.developmentCoverageReady
                    ? "Development coverage is incomplete. The final graduation run is locked until the required capability coverage is established."
                    : readiness.qualification.qualificationReady
                      ? "All qualification requirements are complete. Await TD review; Sandbox does not transition automatically."
                      : (() => {
                          const next = SANDBOX_PHASES.find((phase) =>
                            (readiness.qualification?.phaseCounts?.[phase] || 0) < (readiness.qualification?.phaseMinimums?.[phase] || 2),
                          );
                          return next
                            ? `Complete a clean ${next} session through the next confirmed Sandbox lesson.`
                            : readiness.qualification.reason;
                        })()}
                </p>
              </div>
            </CardContent>
          </Card>
        ) : null}

        <Dialog open={showCoverage} onOpenChange={setShowCoverage}>
          <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-2xl">
            <DialogHeader>
              <DialogTitle>Development coverage</DialogTitle>
              <DialogDescription>
                Coverage must be established before Sandbox graduation sessions can be credited. Specialist-facing details remain limited to governed progress; canonical answers and hidden profile identities are not exposed.
              </DialogDescription>
            </DialogHeader>
            <div className="grid gap-3 sm:grid-cols-3">
              {readiness.qualification?.sourceStatus === "unavailable" ? (
                <Alert className="sm:col-span-3"><AlertDescription>Coverage source unavailable. These counters are not evidence of failure and will not be credited until the persisted source is readable.</AlertDescription></Alert>
              ) : null}
              {(readiness.qualification?.coverageCategories || []).map((category) => (
                <div key={category.key} className="rounded-lg border bg-muted/20 p-3 text-xs">
                  <p className="font-medium">{category.label}</p>
                  <p className="mt-1 text-muted-foreground">
                    {category.completedOpportunities}/{category.requiredOpportunities} valid opportunities
                  </p>
                  <p className="text-muted-foreground">
                    {category.met}/{category.required} requirements established
                  </p>
                  <p className="mt-2 text-muted-foreground">
                    {category.met === category.required ? "Complete" : "Still required"}
                  </p>
                </div>
              ))}
            </div>
          </DialogContent>
        </Dialog>

        {lastResult && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>
              Rep {lastResult.repNumber} recorded: {lastResult.matchingObservations}/
              {lastResult.totalObservations} observations aligned
              {lastResult.conditionKept === null
                ? ""
                : lastResult.conditionKept
                  ? " · condition preserved"
                  : " · condition changed"}
              {lastResult.sessionCompleted
                ? lastResult.sessionAuthority?.stateTrackAligned
                  ? " · session state remained aligned"
                  : " · session state diverged"
                : ""}.
            </AlertDescription>
          </Alert>
        )}

        {lastDiagnosisResult && (
          <Alert>
            <CheckCircle2 className="h-4 w-4" />
            <AlertDescription>
              Targeted diagnosis evidence recorded: {lastDiagnosisResult.matchingObservations}/
              {lastDiagnosisResult.totalObservations} observations aligned
              {lastDiagnosisResult.conditionConformed
                ? " · probe condition preserved"
                : " · probe condition contaminated"}
              {lastDiagnosisResult.diagnosisComplete
                ? lastDiagnosisResult.authorityAligned
                  ? " · RI placement truth restored"
                  : " · RI placement diverged"
                : ""}.
            </AlertDescription>
          </Alert>
        )}

        {form.status === "rediagnosis_probe_ready" && diagnosisProbe ? (
          <>
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>Targeted re-diagnosis · {diagnosisProbe.label}</CardTitle>
                    <p className="mt-1 text-sm text-muted-foreground">
                      {diagnosisProbe.evidenceQuestion}
                    </p>
                  </div>
                  <Badge variant="outline">{form.targetPhase}</Badge>
                </div>
              </CardHeader>
              <CardContent className="space-y-6">
                <Alert>
                  <ShieldCheck className="h-4 w-4" />
                  <AlertDescription>
                    Ordinary Training is paused because earlier prerequisite truth became
                    untrustworthy. Run only the prescribed probe. Evidence decides where the
                    simulated student belongs; do not move them backward manually.
                  </AlertDescription>
                </Alert>

                <div className="rounded-lg border p-4">
                  <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                    DO THIS NOW
                  </p>
                  <p className="mt-2 text-sm">{diagnosisProbe.specialistInstruction}</p>
                  <p className="mt-3 text-xs text-muted-foreground">
                    {Object.entries(diagnosisProbe.constraints)
                      .map(([key, value]) => `${humanize(key)}: ${humanize(String(value))}`)
                      .join(" · ")}
                  </p>
                </div>

                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Simulated student behaviour
                  </p>
                  <p className="mt-2 leading-relaxed">
                    {diagnosisProbe.studentBehavior}
                  </p>
                </div>

                <div>
                  <p className="font-medium">What support actually occurred?</p>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {diagnosisProbe.supportOptions.map((option) => (
                      <Button
                        key={option.id}
                        type="button"
                        variant={diagnosisSupportEvent === option.id ? "default" : "outline"}
                        className="h-auto justify-start whitespace-normal py-3 text-left"
                        onClick={() => setDiagnosisSupportEvent(option.id)}
                      >
                        <span>
                          <span className="block font-medium">{option.label}</span>
                          <span className="mt-1 block text-xs opacity-80">{option.detail}</span>
                        </span>
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-5">
                  {diagnosisProbe.fields.map((field) => (
                    <div key={field.dimensionId} className="rounded-xl border p-4">
                      <p className="font-medium">{field.label}</p>
                      <p className="mt-1 text-xs text-muted-foreground">
                        {field.observationQuestion}
                      </p>
                      <div className="mt-3 grid gap-2 sm:grid-cols-2">
                        {field.options.map((option) => (
                          <Button
                            key={option.behaviorId}
                            type="button"
                            variant={
                              diagnosisSelections[field.dimensionId] === option.behaviorId
                                ? "default"
                                : "outline"
                            }
                            className="h-auto justify-start whitespace-normal py-3 text-left"
                            onClick={() =>
                              setDiagnosisSelections((current) => ({
                                ...current,
                                [field.dimensionId]: option.behaviorId,
                              }))
                            }
                          >
                            <span>
                              <span className="block">{option.label}</span>
                              <span className="mt-1 block text-xs opacity-80">{option.detail}</span>
                            </span>
                          </Button>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              </CardContent>
            </Card>

            <Button
              className="w-full"
              disabled={!diagnosisAllComplete || submitDiagnosisProbe.isPending}
              onClick={() => submitDiagnosisProbe.mutate()}
            >
              {submitDiagnosisProbe.isPending
                ? "Recording targeted diagnosis evidence..."
                : "Record probe and continue"}
            </Button>

            {submitDiagnosisProbe.error && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {submitDiagnosisProbe.error instanceof Error
                    ? submitDiagnosisProbe.error.message
                    : "Targeted re-diagnosis submission failed."}
                </AlertDescription>
              </Alert>
            )}
          </>
        ) : form.status === "rediagnosis_blocked" || form.status === "rediagnosis_resolution_ready" ? (
          <Card>
            <CardHeader><CardTitle>{form.status === "rediagnosis_resolution_ready" ? "Recorded diagnosis result ready" : "Continue evidence gathering next session"}</CardTitle></CardHeader>
            <CardContent className="space-y-4">
              <p>{form.reason}</p>
              {form.status === "rediagnosis_resolution_ready" ? (
                <Button disabled={applyDiagnosisRoute.isPending} onClick={() => applyDiagnosisRoute.mutate("resolve")}>Apply recorded diagnosis result</Button>
              ) : form.canContinue ? (
                <Button disabled={applyDiagnosisRoute.isPending} onClick={() => applyDiagnosisRoute.mutate("continue")}>Continue in this confirmed lesson</Button>
              ) : <Button onClick={() => navigate("/specialist/sessions")}>Open Sessions for the next confirmed lesson</Button>}
              {applyDiagnosisRoute.error && <p role="alert">{applyDiagnosisRoute.error instanceof Error ? applyDiagnosisRoute.error.message : "The diagnosis route could not be applied."}</p>}
            </CardContent>
          </Card>
        ) : form.status === "targeted_rediagnosis_required" ? (
          <Card>
            <CardHeader>
              <CardTitle>Targeted re-diagnosis required</CardTitle>
            </CardHeader>
            <CardContent className="space-y-3">
              <p className="text-sm text-muted-foreground">
                The simulated student produced evidence that made an earlier prerequisite
                untrustworthy. Ordinary Training is paused. The RI route now requires targeted
                evidence-complete re-diagnosis
                {form.targetPhase ? ` at ${form.targetPhase}` : ""}.
              </p>
              <Alert>
                <ShieldCheck className="h-4 w-4" />
                <AlertDescription>
                  The trajectory has been preserved. Training will not silently continue through
                  an unresolved prerequisite.
                </AlertDescription>
              </Alert>
            </CardContent>
          </Card>
        ) : rep ? (
          <>
            {repNotice && <p className="mb-4 text-sm" role="status">{repNotice}</p>}
            <Card>
              <CardHeader>
                <div className="flex flex-wrap items-start justify-between gap-3">
                  <div>
                    <CardTitle>{rep.setName} · Rep {rep.repNumber}</CardTitle>
                    <p className="mt-1 text-sm text-muted-foreground">{rep.setPurpose}</p>
                  </div>
                  <Badge variant="outline">
                    {(form.sessionProgress?.completedReps || 0) + 1} / {form.sessionProgress?.totalReps || 0}
                  </Badge>
                </div>
                <p className="text-xs text-muted-foreground">
                  {Object.entries(rep.constraints)
                    .map(([key, value]) => `${humanize(key)}: ${humanize(String(value))}`)
                    .join(" · ")}
                </p>
              </CardHeader>
              <CardContent className="space-y-6">
                <div className="rounded-lg bg-muted/40 p-4">
                  <p className="text-xs font-medium uppercase tracking-wide text-muted-foreground">
                    Simulated student behaviour
                  </p>
                  <p className="mt-2 leading-relaxed">{rep.studentBehavior}</p>
                </div>

                <div>
                  <p className="font-medium">What did you do during this rep?</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Record the intervention that actually occurred. The Sandbox will determine
                    whether it preserved the prescribed condition and which evidence remains
                    eligible.
                  </p>
                  <div className="mt-3 grid gap-2 md:grid-cols-2">
                    {rep.interventionOptions.map((option) => (
                      <Button
                        key={option.id}
                        type="button"
                        variant={interventionEvent === option.id ? "default" : "outline"}
                        className="h-auto justify-start whitespace-normal py-3 text-left"
                        onClick={() => setInterventionEvent(option.id)}
                      >
                        <span>
                          <span className="block font-medium">{option.label}</span>
                          <span className="mt-1 block text-xs opacity-80">{option.detail}</span>
                        </span>
                      </Button>
                    ))}
                  </div>
                </div>

                <div className="grid gap-6">
                  {rep.fields.map((field) => {
                    const selection = selections[field.fieldKey];
                    return (
                      <div key={field.fieldKey} className="rounded-xl border p-4">
                        <p className="font-medium">{humanize(field.dimensionId)}</p>
                        <div className="mt-3 grid gap-2 sm:grid-cols-2">
                          {field.options.map((option) => (
                            <Button
                              key={option.optionId}
                              type="button"
                              variant={
                                selection?.evidenceStatus === "observed" &&
                                selection?.optionId === option.optionId
                                  ? "default"
                                  : "outline"
                              }
                              className="h-auto justify-start whitespace-normal py-3 text-left"
                              onClick={() => chooseOption(field.fieldKey, option.optionId)}
                            >
                              {option.label}
                            </Button>
                          ))}
                        </div>
                        <div className="mt-3 flex flex-wrap gap-2">
                          {(["observed", "not_observed", "confounded"] as EvidenceStatus[]).map((status) => {
                            const hasObservedBehavior =
                              selection?.evidenceStatus === "observed" &&
                              Boolean(selection?.optionId);
                            return (
                              <Button
                                key={status}
                                size="sm"
                                type="button"
                                disabled={status === "observed" && !hasObservedBehavior}
                                variant={selection?.evidenceStatus === status ? "secondary" : "ghost"}
                                onClick={() =>
                                  chooseStatus(
                                    field.fieldKey,
                                    status,
                                    field.options[0]?.optionId,
                                  )
                                }
                              >
                                {humanize(status)}
                              </Button>
                            );
                          })}
                          {selection?.evidenceStatus !== "observed" && (
                            <span className="self-center text-xs text-muted-foreground">
                              No behavior option is required for ineligible evidence.
                            </span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </CardContent>
            </Card>

            {requiresPrerequisiteSentinel && rep.prerequisiteSentinel && (
              <Card>
                <CardHeader>
                  <CardTitle>Earlier-layer verification</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {rep.prerequisiteSentinel.evidenceQuestion}
                  </p>
                </CardHeader>
                <CardContent className="space-y-4">
                  <div className="rounded-lg border p-4">
                    <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                      DO THIS NOW
                    </p>
                    <p className="mt-2 text-sm">
                      {rep.prerequisiteSentinel.specialistInstruction}
                    </p>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-2">
                    {rep.prerequisiteSentinel.options.map((option) => (
                      <Button
                        key={option.id}
                        type="button"
                        variant={prerequisiteSentinel === option.id ? "default" : "outline"}
                        className="h-auto justify-start whitespace-normal py-3 text-left"
                        onClick={() => setPrerequisiteSentinel(option.id)}
                      >
                        {option.label}
                      </Button>
                    ))}
                  </div>
                </CardContent>
              </Card>
            )}

            {rep.inheritedRescueSignal && (
              <Card>
                <CardHeader>
                  <CardTitle>Rescue-seeking evidence</CardTitle>
                  <p className="mt-1 text-sm text-muted-foreground">
                    {rep.inheritedRescueSignal.evidenceQuestion}
                  </p>
                </CardHeader>
                <CardContent className="grid gap-2 sm:grid-cols-2">
                  {rep.inheritedRescueSignal.options.map((option) => (
                    <Button
                      key={option.id}
                      type="button"
                      variant={inheritedRescueSignal === option.id ? "default" : "outline"}
                      className="h-auto justify-start whitespace-normal py-3 text-left"
                      onClick={() => setInheritedRescueSignal(option.id)}
                    >
                      <span>
                        <span className="block font-medium">{option.label}</span>
                        <span className="mt-1 block text-xs opacity-80">{option.detail}</span>
                      </span>
                    </Button>
                  ))}
                </CardContent>
              </Card>
            )}

            <Button
              className="w-full"
              disabled={!allComplete || submitRep.isPending}
              onClick={confirmRep}
            >
              {submitRep.isPending ? "Recording rep evidence..." : "Record rep and continue"}
            </Button>

            {submitRep.error && !repNotice && (
              <Alert variant="destructive">
                <AlertCircle className="h-4 w-4" />
                <AlertDescription>
                  {submitRep.error instanceof Error
                    ? submitRep.error.message
                    : "Sandbox rep submission failed."}
                </AlertDescription>
              </Alert>
            )}
          </>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle className="flex items-center gap-2">
              <History className="h-4 w-4" /> Trajectory record
            </CardTitle>
          </CardHeader>
          <CardContent className="space-y-4">
            {(historyQuery.data?.sessions || []).length > 0 && (
              <div className="space-y-2">
                <p className="text-sm font-medium">Completed sessions</p>
                {historyQuery.data!.sessions.slice(0, 5).map((session) => (
                  <div
                    key={session.id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-sm"
                  >
                    <div>
                      <p className="font-medium">
                        Session {session.sessionNumber} · {session.topicKey ? session.topicKey.split(" ").map(word => word.charAt(0).toUpperCase() + word.slice(1)).join(" ") + " · " : ""}{session.phase}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        RI authority {session.authorityAligned ? "aligned" : "diverged"} · state{" "}
                        {session.stateTrackAligned ? "aligned" : "diverged"}
                      </p>
                    </div>
                    <Badge variant={session.stateTrackAligned ? "default" : "outline"}>
                      {session.stateTrackAligned ? "Truth preserved" : "Review evidence"}
                    </Badge>
                  </div>
                ))}
              </div>
            )}
            <p className="text-xs text-muted-foreground">
              {historyQuery.data?.trajectory.completedRepCount || 0} Sandbox reps have been
              recorded on this persistent trajectory.
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
