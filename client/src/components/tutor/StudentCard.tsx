Warning: truncated output (original token count: 20034)
Total output lines: 1755

import { Avatar, AvatarFallback } from "@/components/ui/avatar";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { useEffect, useMemo, useState } from "react";
// import { useQuery } from "@tanstack/react-query";
import { buildTopics } from "./topicUtils";
import { useQuery } from "@tanstack/react-query";
import { apiRequest } from "@/lib/queryClient";
import { getAuthMode } from "@/lib/authMode";
import { useStudentWorkflowState, useMarkHandoverCompleted, useRespondToAssignment } from "@/hooks/useStudentWorkflowState";
import { TutorIntroSessionActions } from "./TutorIntroSessionActions";
import { ProofSandboxIntroBookingAction } from "./ProofSandboxIntroBookingAction";
import { useScheduledSession, useTrainingSessions } from "@/hooks/useScheduledSession";
import { resolveTrainingPackageProgressSummary } from "@shared/trainingPackageQuota";
import { displayTopicStability, topicStabilityConfirmationLabel } from "@shared/topicStabilityPresentation";
import { useToast } from "@/hooks/use-toast";
import { Input } from "@/components/ui/input";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { ChevronDown, ChevronUp, Copy, Compass } from "lucide-react";
import { useNavigate } from "react-router-dom";
import { getSandboxGuideSteps } from "./sandboxGuide";
import {
  buildStartingPhaseRationale,
  deriveResponseSignalScores,
  getResponseSymptomLabels,
  normalizeResponseSymptoms,
  recommendStartingPhaseFromSymptoms,
} from "@shared/responseSymptomMapping";
import {
  DIAGNOSIS_OBSERVATION_MATRIX,
  type DiagnosisDimensionId,
} from "@shared/diagnosisObservationMatrix";

function splitReportedTopics(rawValue) {
  const ignoredContexts = new Set([
    "word problems",
    "tests",
    "timed work",
    "new topics",
    "careless errors",
  ]);
  if (!rawValue || typeof rawValue !== "string") return [];
  return rawValue
    .split(/[,\n;|]+/)
    .map((part) => part.replace(/^[-*\u2022\s]+/, "").trim())
    .filter(Boolean)
    .filter((part) => !ignoredContexts.has(part.toLowerCase()));
}

function normalizePhaseLabel(rawValue) {
  const value = String(rawValue || "").toLowerCase();
  if (value.includes("clarity")) return "Clarity";
  if (value.includes("structured")) return "Structured Execution";
  if (value.includes("discomfort")) return "Controlled Discomfort";
  if (value.includes("time") || value.includes("pressure")) return "Time Pressure Stability";
  return null;
}

function normalizeStabilityLabel(rawValue) {
  const value = String(rawValue || "").toLowerCase();
  if (value.includes("high maintenance") || value.includes("maintenance")) return "High Maintenance";
  if (value.includes("high")) return "High";
  if (value.includes("medium")) return "Medium";
  if (value.includes("low")) return "Low";
  return null;
}

function normalizeTopicLabel(rawValue) {
  const cleaned = String(rawValue || "").trim();
  if (!cleaned) return null;
  if (cleaned.toLowerCase() === "onboarding baseline diagnostic") return null;
  return cleaned;
}

function normalizeTopicKey(rawValue) {
  const normalized = normalizeTopicLabel(rawValue);
  return normalized ? normalized.toLowerCase() : null;
}

function formatTutorGradeLabel(grade) {
  const trimmed = String(grade || "").trim();
  return /^grade\b/i.test(trimmed) ? trimmed : trimmed ? `Grade ${trimmed}` : trimmed;
}

function formatStudentGender(rawValue) {
  const value = String(rawValue || "").trim().toLowerCase();
  if (!value) return null;
  if (value === "m" || value === "male") return "Male";
  if (value === "f" || value === "female") return "Female";
  if (value === "nonbinary" || value === "non-binary" || value === "nb") return "Non-binary";
  return value.charAt(0).toUpperCase() + value.slice(1);
}

function resolveStudentSchool(student) {
  return (
    student?.personalProfile?.school ||
    student?.parentInfo?.school_name ||
    student?.parentInfo?.schoolName ||
    null
  );
}

function resolveStudentGender(student) {
  return (
    formatStudentGender(student?.personalProfile?.gender) ||
    formatStudentGender(student?.parentInfo?.student_gender) ||
    null
  );
}

function getTopicMapValue(source, topic) {
  if (!source || typeof source !== "object") return null;
  const normalizedTopic = normalizeTopicKey(topic);
  if (!normalizedTopic) return null;

  const matchedEntry = Object.entries(source).find(
    ([key]) => normalizeTopicKey(key) === normalizedTopic
  );

  return matchedEntry ? matchedEntry[1] : null;
}

function getRawTopicSymptomLabels(rawValue) {
  if (!Array.isArray(rawValue)) return [];
  return Array.from(
    new Set(
      rawValue
        .map((value) => String(value || "").trim())
        .filter(Boolean)
    )
  );
}

function trimRationaleSignals(rawValue) {
  return String(rawValue || "")
    .replace(/\s*Most relevant signals:\s*[\s\S]*$/i, "")
    .trim();
}

function scoreTone(score) {
  if (score >= 6) return "text-primary border-primary/35 bg-primary/10";
  if (score >= 3) return "text-[var(--ri-world-blush)] border-primary/20 bg-primary/[0.06]";
  return "text-muted-foreground border-border bg-muted/30";
}

function formatRelativeTime(date) {
  if (!(date instanceof Date) || Number.isNaN(date.getTime())) return "Unknown";
  const diffMs = Date.now() - date.getTime();
  if (diffMs < 60 * 1000) return "just now";
  const minutes = Math.floor(diffMs / (60 * 1000));
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  const days = Math.floor(hours / 24);
  if (days < 7) return `${days}d ago`;
  const weeks = Math.floor(days / 7);
  if (weeks < 5) return `${weeks}w ago`;
  const months = Math.floor(days / 30);
  return `${months}mo ago`;
}

function getWorkflowLabel(workflow) {
  if (!workflow) return "Loading";
  if (!workflow.assignmentAccepted) return "Assignment Pending";
  if (workflow.handoverVerificationRequired && !workflow.handoverCompleted) {
    return workflow.handoverSessionConfirmed ? "Continuity Check Booked" : "Continuity Check";
  }
  if (!workflow.introConfirmed) return "Intro Booking";
  if (!workflow.introCompleted) return "Intro Confirmed";
  if (workflow.proposalAccepted && workflow.introCompleted) return "Active Training";
  if (!workflow.proposalSent) return "Proposal Draft";
  if (!workflow.proposalAccepted) return "Awaiting Parent";
  return "Active Training";
}

function usesDirectDrillLaunch(operationalMode?: string | null) {
  return !["trial", "certified_live"].includes(String(operationalMode || "").trim().toLowerCase());
}

const SANDBOX_CARD_THEMES = [
  { accent: "#D95D39" },
  { accent: "#B7791F" },
  { accent: "#2F855A" },
  { accent: "#2B6CB0" },
  { accent: "#805AD5" },
  { accent: "#B83280" },
];

function getSandboxCardTheme(student: any) {
  const name = String(student?.name || "");
  const ordinalMatch = name.match(/sandbox student\s+(\d+)/i);
  const parsedOrdinal = Number(ordinalMatch?.[1] || 0);
  const fallbackHash = Array.from(String(student?.id || name)).reduce(
    (sum, character) => sum + character.charCodeAt(0),
    0,
  );
  const ordinal = parsedOrdinal > 0 ? parsedOrdinal : (fallbackHash % SANDBOX_CARD_THEMES.length) + 1;

  return {
    ordinal,
    ...SANDBOX_CARD_THEMES[(ordinal - 1) % SANDBOX_CARD_THEMES.length],
  };
}

function inferReportedSymptoms({ struggleAreas, parentMotivation }) {
  const combined = `${struggleAreas || ""} ${parentMotivation || ""}`.toLowerCase();
  const symptoms = [];

  if (/(freeze|freezes|panic|panics|stuck|blank)/.test(combined)) {
    symptoms.push("Freezes when questions look unfamiliar");
  }
  if (/(rush|rushed|careless|quickly|too fast)/.test(combined)) {
    symptoms.push("Rushes under time pressure");
  }
  if (/(guess|guesses|guessing)/.test(combined)) {
    symptoms.push("Guesses without full structure");
  }
  if (/(avoid|avoids|avoidance)/.test(combined)) {
    symptoms.push("Avoids difficult problems");
  }
  if (/(help|depends|dependent|reassurance|support)/.test(combined)) {
    symptoms.push("Seeks help early");
  }

  return symptoms;
}

export function StudentCard({
  student,
  operationalMode = "training",
  setSelectedStudentId,
  setSelectedStudentName,
  setIdentitySheetOpen,
  setTrackingDialogOpen,
  setAssignmentsDialogOpen,
  setProposalOpen,
  setTopicConditioningDialogOpen,
  setReportsDialogOpen,
  setCommunicationDialogOpen,
}) {
  const navigate = useNavigate();
  const [emergencyDbMode, setEmergencyDbMode] = useState(false);

  useEffect(() => {
    let active = true;
    getAuthMode().then((mode) => {
      if (active) setEmergencyDbMode(mode.emergencyDbMode);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  // ...existing code...
  // State for assignment modal
  const [assignmentModalOpen, setAssignmentModalOpen] = useState(false);
  const [preSessionIntelligenceCollapsed, setPreSessionIntelligenceCollapsed] = useState(true);
  const [showSandboxGuide, setShowSandboxGuide] = useState(false);

  const PreSessionIntelligenceSection = () => (
    <div className="pt-4 border-t border-border/60 space-y-3">
      <div className="rounded-xl border border-border/60 bg-background p-4">
        <div className="flex items-center justify-between gap-3">
          <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">
            Pre-Session Intelligence
          </p>
          <Button
            variant="outline"
            size="sm"
            onClick={() => setPreSessionIntelligenceCollapsed((prev) => !prev)}
            aria-expanded={!preSessionIntelligenceCollapsed}
          >
            {preSessionIntelligenceCollapsed ? "Show Pre-Session Intelligence" : "Hide Pre-Session Intelligence"}
          </Button>
        </div>
        <p className="mt-2 text-xs text-muted-foreground">
          Use this button to expand or collapse the Pre-Session Intelligence details.
        </p>
      </div>
      {!preSessionIntelligenceCollapsed && (
        <div className="space-y-3 p-4">
          <DetailedPreSessionIntelligence
            reportedTopics={reportedTopics}
            topicIntelligence={topicIntelligence}
          />
        </div>
      )}
    </div>
  );

  const isSandboxStudent =
    String(student?.name || "").toLowerCase().includes("sandbox") ||
    String(student?.parentContact || student?.parent_contact || "").toLowerCase().includes("sandbox") ||
    String(operationalMode || "").toLowerCase() === "sandbox";
  const initials = student.name
    .split(" ")
    .map((n) => n[0])
    .join("")
    .toUpperCase()
    .slice(0, 2);
  const studentSchool = resolveStudentSchool(student);
  const sandboxGuideSteps = getSandboxGuideSteps(student.name || "this sandbox student");
  const { toast } = useToast();

  const { data: workflow, isLoading: workflowLoading } = useStudentWorkflowState(student.id);
  const markHandoverCompleted = useMarkHandoverCompleted(student.id);
  const respondToAssignment = useRespondToAssignment(
    student.id,
    student.enrollmentId || student.parentEnrollmentId || student.parent_enrollment_id || student.parentInfo?.id || null
  );
  const { data: introSessionDetails } = useScheduledSession(student.id);
  const { data: trainingSessionsData, isError: trainingSessionsError } =
    useTrainingSessions(student.id, true);

  // Sandbox package usage is owned by the same live membership snapshot shown
  // in Training, not by the cumulative completed-session history in the Pod.
  const sandboxPackage = isSandboxStudent
    ? resolveTrainingPackageProgressSummary(trainingSessionsData?.monthlyQuota)
    : null;
  const progressAvailable = !isSandboxStudent || sandboxPackage !== null;
  const quotaSnapshot = student.parentInfo?.monthlyQuota || student.monthlyQuota || null;
  const progressLabel = isSandboxStudent ? "Current Package" : "Program Progress";
  const progressTotal = isSandboxStudent
    ? sandboxPackage?.sessionQuota ?? 1
    : Math.max(1, Number(quotaSnapshot?.session_quota ?? 8));
  const countedProgramProgress = (() => {
    const completedSessions = Math.max(0, Number(student.sessionProgress || 0));
    return completedSessions > 0 ? (((completedSessions - 1) % progressTotal) + 1) : 0;
  })();
  const sessionProgress = isSandboxStudent
    ? sandboxPackage?.sessionsUsed ?? 0
    : quotaSnapshot
      ? Math.max(0, Number(quotaSnapshot.sessions_used ?? 0))
      : countedProgramProgress;
  const sessionsRemaining = isSandboxStudent
    ? sandboxPackage?.sessionsRemaining ?? 0
    : quotaSnapshot
      ? Math.max(0, Number(quotaSnapshot.sessions_remaining ?? progressTotal))
      : sessionProgress === 0
        ? progressTotal
        : Math.max(0, progressTotal - sessionProgress);
  const unavailablePackageCopy = trainingSessionsError
    ? "Package balance could not be loaded."
    : trainingSessionsData
      ? "Package balance is unavailable or inconsistent. No estimate is shown."
      : "Checking the current package balance.";


  const effectiveWorkflow = useMemo(() => {
    const baseWorkflow = {
      assignmentAccepted: false,
      introConfirmed: false,
      introCompleted: false,
      identitySaved: false,
      proposalSent: false,
      proposalAccepted: false,
      ...(workflow || {}),
    };

    return baseWorkflow;
  }, [workflow]);

  // Fetch topic activations for this student (must be at the top of the function body)
  const { data: activationsData } = useQuery({
    queryKey: ["/api/tutor/students", student.id, "topic-conditioning-activations"],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/tutor/students/${student.id}/topic-conditioning-activations`
      );
      return res.json();
    },
    enabled: !!student.id,
    retry: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });

  const { data: communicationUnreadData } = useQuery({
    queryKey: ["/api/tutor/students", student.id, "communications", "unread-count"],
    queryFn: async () => {
      const res = await apiRequest(
        "GET",
        `/api/tutor/students/${student.id}/communications/unread-count`
      );
      return res.json();
    },
    enabled: !!student.id && !!workflow?.proposalAccepted,
    refetchInterval: emergencyDbMode ? false : 30000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
    retry: emergencyDbMode ? false : undefined,
  });

  const communicationUnreadCount = Number(communicationUnreadData?.unreadCount || 0);
  const hasPendingTutorConfirmation = Boolean(
    trainingSessionsData?.sessions?.some((session: any) => session?.status === "pending_tutor_confirmation")
  );


  const reportedSymptoms =
    (Array.isArray(student.parentInfo?.response_symptoms) ? student.parentInfo.response_symptoms : []).filter(Boolean)
      .map((symptom) => String(symptom).trim())
      .filter(Boolean);
  const topicResponseSymptomsRaw =
    student.parentInfo?.topic_response_symptoms && typeof student.parentInfo.topic_response_symptoms === "object"
      ? student.parentInfo.topic_response_symptoms
      : {};
  const topicResponseSymptomIdsRaw =
    student.parentInfo?.topic_response_symptom_ids && typeof student.parentInfo.topic_response_symptom_ids === "object"
      ? student.parentInfo.topic_response_symptom_ids
      : {};
  const topicRecommendedStartingPhasesRaw =
    student.parentInfo?.topic_recommended_starting_phases && typeof student.parentInfo.topic_recommended_starting_phases === "object"
      ? student.parentInfo.topic_recommended_starting_phases
      : {};
  const topicResponseSignalScoresRaw =
    student.parentInfo?.topic_response_signal_scores && typeof student.parentInfo.topic_response_signal_scores === "object"
      ? student.parentInfo.topic_response_signal_scores
      : {};

  const structuredTopicSymptomIds = Array.from(
    new Set(
      Object.values(topicResponseSymptomIdsRaw)
        .flatMap((value: any) => normalizeResponseSymptoms(value))
    )
  );

  const structuredTopicSymptomLabels = structuredTopicSymptomIds.length > 0
    ? getResponseSymptomLabels(structuredTopicSymptomIds)
    : Array.from(
        new Set(
          Object.values(topicResponseSymptomsRaw)
            .flatMap((value: any) => getRawTopicSymptomLabels(value))
        )
      );

  // Always define inferredSymptoms to prevent ReferenceError
  const inferredSymptoms = inferReportedSymptoms({
    struggleAreas: "",
    parentMotivation: student.parentInfo?.parent_motivation || ""
  });

  const symptomSignals =
    reportedSymptoms.length > 0
      ? reportedSymptoms
      : structuredTopicSymptomLabels.length > 0
        ? structuredTopicSymptomLabels
        : inferredSymptoms;


  // Derive reportedTopics from canonical intake fields first
  let reportedTopics: string[] = [];
  // 1. reported_topics (canonical derived array)
  if (Array.isArray(student.parentInfo?.reported_topics)) {
    reportedTopics = reportedTopics.concat(student.parentInfo.reported_topics.map(String));
  }
  // 2. topic_response_symptom_ids keys
  if (topicResponseSymptomIdsRaw && typeof topicResponseSymptomIdsRaw === "object") {
    reportedTopics = reportedTopics.concat(Object.keys(topicResponseSymptomIdsRaw));
  }
  // 3. topic_response_symptoms keys
  if (topicResponseSymptomsRaw && typeof topicResponseSymptomsRaw === "object") {
    reportedTopics = reportedTopics.concat(Object.keys(topicResponseSymptomsRaw));
  }
  // 4. topic_recommended_starting_phases keys
  if (topicRecommendedStartingPhasesRaw && typeof topicRecommendedStartingPhasesRaw === "object") {
    reportedTopics = reportedTopics.concat(Object.keys(topicRecommendedStartingPhasesRaw));
  }
  // 5. Add topics from topicConditioning if present
  if (student.topicConditioning && typeof student.topicConditioning === 'object') {
    const conditioningTopics = Object.values(student.topicConditioning?.topics || {})
      .map((t: any) => t?.topic)
      .filter(Boolean);
    reportedTopics = reportedTopics.concat(conditioningTopics);
  }
  // Deduplicate and clean
  reportedTopics = Array.from(new Set(reportedTopics.map(t => String(t).trim()).filter(Boolean)));

  const topicIntelligence = reportedTopics.map((topic) => {
    const topicSymptomsSource = getTopicMapValue(topicResponseSymptomsRaw, topic);
    const topicSymptomIdsSource = getTopicMapValue(topicResponseSymptomIdsRaw, topic);
    const topicSymptomIds = normalizeResponseSymptoms(
      topicSymptomIdsSource && Array.isArray(topicSymptomIdsSource) && topicSymptomIdsSource.length > 0
        ? topicSymptomIdsSource
        : topicSymptomsSource
    );
    const rawTopicSymptomLabels = getRawTopicSymptomLabels(topicSymptomsSource);
    const hasTopicSpecificSymptomEntry =
      Array.isArray(topicSymptomIdsSource) || Array.isArray(topicSymptomsSource);
    const topicSymptoms =
      topicSymptomIds.length > 0
        ? getResponseSymptomLabels(topicSymptomIds)
        : rawTopicSymptomLabels.length > 0
          ? rawTopicSymptomLabels
          : hasTopicSpecificSymptomEntry
            ? []
            : symptomSignals;
    const recommendedTopicData = getTopicMapValue(topicRecommendedStartingPhasesRaw, topic);
    const topicScoresRaw = getTopicMapValue(topicResponseSignalScoresRaw, topic) || {};
    const computedRecommendation = recommendStartingPhaseFromSymptoms(topicSymptomIds);
    const computedScores = deriveResponseSignalScores(topicSymptomIds);
    const recommendedPhase =
      normalizePhaseLabel((recommendedTopicData as any)?.phase) ||
      (topicSymptomIds.length > 0 ? computedRecommendation.phase : "Clarity");
    const recommendedReason =
      String((recommendedTopicData as any)?.rationale || "").trim() ||
      (topicSymptomIds.length > 0
        ? buildStartingPhaseRationale(computedRecommendation.phase, computedRecommendation.supportingSymptoms)
        : "Use parent-reported response patterns as the starting hypothesis, then verify performance through adaptive diagnosis.");
    const responseSignalBreakdown = [
      { phase: "Clarity", score: Number((topicScoresRaw as any).Clarity ?? computedScores.Clarity ?? 0) },
      { phase: "Structured Execution", score: Number((topicScoresRaw as any)["Structured Execution"] ?? computedScores["Structured Execution"] ?? 0) },
      { phase: "Controlled Discomfort", score: Number((topicScoresRaw as any)["Controlled Discomfort"] ?? computedScores["Controlled Discomfort"] ?? 0) },
      { phase: "Time Pressure Stability", score: Number((topicScoresRaw as any)["Time Pressure Stability"] ?? computedScores["Time Pressure Stability"] ?? 0) },
    ];
    const rankedResponseSignals = [...responseSignalBreakdown].sort((a, b) => b.score - a.score);
    const secondarySignal = rankedResponseSignals.find((entry) => entry.phase !== recommendedPhase && entry.score > 0) || null;

    return {
      topic,
      symptoms: topicSymptoms,
      recommendedStartingPhase: recommendedPhase,
      recommendedStartingReason: recommendedReason,
      responseSignalBreakdown,
      secondarySignal,
    };
  });
  const fallbackRecommendedStartingPhase = normalizePhaseLabel(student.parentInfo?.recommended_starting_phase) || "Clarity";
  const fallbackRecommendedStartingReason =
    String(student.parentInfo?.recommended_starting_reason || "").trim() ||
    "Use parent-reported response patterns as the starting hypothesis, then verify performance through adaptive diagnosis.";
  const fallbackResponseSignalScoresRaw =
    student.parentInfo?.response_signal_scores && typeof student.parentInfo.response_signal_scores === "object"
      ? student.parentInfo.response_signal_scores
      : {};
  const fallbackResponseSignalBreakdown = [
    { phase: "Clarity", score: Number(fallbackResponseSignalScoresRaw.Clarity || 0) },
    { phase: "Structured Execution", score: Number(fallbackResponseSignalScoresRaw["Structured Execution"] || 0) },
    { phase: "Controlled Discomfort", score: Number(fallbackResponseSignalScoresRaw["Controlled Discomfort"] || 0) },
    { phase: "Time Pressure Stability", score: Number(fallbackResponseSignalScoresRaw["Time Pressure Stability"] || 0) },
  ];
  const fallbackSecondarySignal = [...fallbackResponseSignalBreakdown]
    .sort((a, b) => b.score - a.score)
    .find((entry) => entry.phase !== fallbackRecommendedStartingPhase && entry.score > 0) || null;
  const primaryTopicIntelligence = topicIntelligence[0] || null;
  const suggestedTopic = primaryTopicIntelligence?.topic || reportedTopics[0] || "Current class topic with highest friction";
  const suggestedSymptoms = primaryTopicIntelligence?.symptoms || symptomSignals.slice(0, 2);
  const recommendedStartingPhase = primaryTopicIntelligence?.recommendedStartingPhase || fallbackRecommendedStartingPhase;
  const recommendedStartingReason = primaryTopicIntelligence?.recommendedStartingReason || fallbackRecommendedStartingReason;
  const responseSignalBreakdown = primaryTopicIntelligence?.responseSignalBreakdown || fallbackResponseSignalBreakdown;
  const secondarySignal = primaryTopicIntelligence?.secondarySignal || fallbackSecondarySignal;
  const topicConditioning = student.topicConditioning;

  // Prefer live session-derived topic states over the immutable proposal snapshot
  const persistedTopics: Record<string, any> =
    (student as any)?.conceptMastery?.topicConditioning?.topics &&
    typeof (student as any).conceptMastery.topicConditioning.topics === "object"
      ? (student as any).conceptMastery.topicConditioning.topics
      : {};

  // Merge activations with persisted topics
  const activationTopics = useMemo(() => {
    if (!activationsData?.activations) return [];
    const seen = new Set();
    return activationsData.activations.filter((a) => {
      if (!a.topic) return false;
      const t = Str…8034 tokens truncated…-2 ${reDiagnosisRequired ? "border-primary/35 bg-primary/10" : "border-[rgba(255,240,240,0.14)] bg-[rgba(255,240,240,0.035)]"}`}>
          <p className="text-[11px] font-semibold text-foreground">Continuity Result</p>
          <p className="text-sm font-medium text-foreground">{latestSummary.verificationOutcomeLabel || "Verification submitted"}</p>
          {reDiagnosisRequired ? (
            <div className="rounded-lg border border-primary/20 bg-background/70 px-3 py-2">
              <p className="text-xs leading-5 text-muted-foreground">
                The inherited placement was not confirmed. No replacement phase or stability has been assigned.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
              <div className="rounded-lg border border-primary/15 bg-background/80 px-3 py-2">
                <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Confirmed Phase</p>
                <p className="mt-1 text-sm font-medium text-foreground">{latestSummary.resultingPhase || "-"}</p>
              </div>
              <div className="rounded-lg border border-primary/15 bg-background/80 px-3 py-2">
                <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Confirmed Stability</p>
                <p className="mt-1 text-sm font-medium text-foreground">{latestSummary.resultingStability ? displayTopicStability(latestSummary.resultingStability) : "-"}</p>
                {topicStabilityConfirmationLabel(latestSummary.resultingStability, latestSummary.resultingPhase) ? (
                  <p className="mt-1 text-xs text-muted-foreground">{topicStabilityConfirmationLabel(latestSummary.resultingStability, latestSummary.resultingPhase)}</p>
                ) : null}
              </div>
            </div>
          )}
          {reDiagnosisRequired && decisionEvidenceDimensions.length > 0 ? (
            <div className="rounded-lg border border-primary/20 bg-background/70 px-3 py-3 space-y-3">
              <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                Evidence that triggered this result
              </p>
              <div className="space-y-3">
                {decisionEvidenceDimensions.map((dimension: any) => {
                  const canonical = DIAGNOSIS_OBSERVATION_MATRIX[
                    dimension.dimensionId as DiagnosisDimensionId
                  ];
                  const evidence = Array.isArray(dimension?.evidence) ? dimension.evidence : [];
                  const triggerEvidence = dimension?.state === "BREAKDOWN"
                    ? evidence.filter((item: any) => item?.evidenceClass === "breakdown")
                    : evidence.filter((item: any) =>
                        item?.evidenceClass === "not_observed" || item?.evidenceClass === "confounded"
                      );
                  const visibleEvidence = triggerEvidence.length > 0
                    ? triggerEvidence
                    : evidence.slice(-1);

                  return (
                    <div key={dimension.dimensionId} className="space-y-1.5">
                      <div className="flex items-start justify-between gap-3">
                        <p className="text-xs font-semibold text-foreground">
                          {canonical?.label || dimension.dimensionId}
                        </p>
                        <span className="shrink-0 text-[10px] uppercase tracking-[0.08em] text-muted-foreground">
                          {dimension.state === "BREAKDOWN" ? "Breakdown confirmed" : "Unresolved"}
                        </span>
                      </div>
                      {visibleEvidence.length > 0 ? (
                        <div className="space-y-1">
                          {visibleEvidence.map((item: any, index: number) => (
                            <p
                              key={`${dimension.dimensionId}-${item?.repNumber || index + 1}-${item?.fieldKey || "evidence"}`}
                              className="text-xs leading-5 text-muted-foreground"
                            >
                              <span className="font-medium text-foreground">
                                Opportunity {item?.repNumber || index + 1}:
                              </span>{" "}
                              {item?.rawOption || "No clean decision-eligible behavior was recorded."}
                            </p>
                          ))}
                        </div>
                      ) : (
                        <p className="text-xs leading-5 text-muted-foreground">
                          No clean decision-eligible behavior was recorded for this dimension.
                        </p>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>
          ) : null}
          {latestSummary.evidenceReason ? (
            <p className="text-xs leading-5 text-muted-foreground">
              <span className="font-medium text-foreground">Why this result:</span> {latestSummary.evidenceReason}
            </p>
          ) : null}
          <p className="text-xs text-muted-foreground">{latestSummary.nextAction || "No next action recorded."}</p>
          {latestSummary.constraint ? (
            <p className="text-xs text-muted-foreground">Constraint: <span className="font-medium text-foreground">{latestSummary.constraint}</span></p>
          ) : null}
        </div>
      ) : null}

      {sessionConfirmed && (
        <div className="space-y-2">
          {!reDiagnosisRequired ? (
            <Button
              className="w-full"
              variant="outline"
              size="sm"
              onClick={() => {
                const topicParam = encodeURIComponent(displayTopic);
                const phaseParam = `&phase=${encodeURIComponent(displayPhase)}`;
                const stabilityParam = `&stability=${encodeURIComponent(displayStability)}`;
                const sessionParam = session?.id
                  ? `&scheduledSessionId=${encodeURIComponent(session.id)}`
                  : "";
                navigate(`/specialist/intro-session/${studentId}?mode=handover&topic=${topicParam}${phaseParam}${stabilityParam}${sessionParam}`);
              }}
              disabled={!session?.id}
            >
              Open Handover Verification
            </Button>
          ) : null}
          {reDiagnosisRequired ? (
            <Button
              className="w-full"
              variant="default"
              size="sm"
              onClick={() => {
                const topicParam = encodeURIComponent(latestVerification?.topic || displayTopic);
                const phaseParam = `&phase=${encodeURIComponent(latestSummary?.resultingPhase || latestSummary?.phase || displayPhase)}`;
                const stabilityParam = `&stability=${encodeURIComponent(latestSummary?.resultingStability || latestSummary?.previousStability || displayStability)}`;
                const sessionParam = session?.id
                  ? `&scheduledSessionId=${encodeURIComponent(session.id)}`
                  : "";
                navigate(`/specialist/intro-session/${studentId}?mode=diagnosis&context=handover&rediagnosis=1&topic=${topicParam}${phaseParam}${stabilityParam}${sessionParam}`);
              }}
              disabled={!session?.id}
            >
              Open Targeted Re-Diagnosis
            </Button>
          ) : null}
          {!reDiagnosisRequired ? (
            <Button
              className="w-full"
              variant="default"
              size="sm"
              onClick={onMarkCompleted}
              disabled={isMarkingCompleted || !canMarkComplete}
            >
              {isMarkingCompleted ? "Saving..." : "Mark Continuity Check Complete"}
            </Button>
          ) : null}
          <p className="text-xs text-muted-foreground text-center">
            {reDiagnosisRequired
              ? "Run evidence-complete targeted re-diagnosis before standard training resumes."
              : "Submit a clean handover result, then mark continuity check complete to clear the handover gate."}
          </p>
        </div>
      )}

      {completionError ? (
        <p className="text-xs text-primary text-center">{completionError}</p>
      ) : null}
        </div>
      ) : null}
    </div>
  );
}

function PreSessionIntelligenceSummary({
  reportedTopics,
  topicIntelligence,
  compact = false,
  collapsible = true,
}) {
  const [collapsed, setCollapsed] = useState(collapsible);

  const hasSignals =
    reportedTopics.length > 0 ||
    topicIntelligence.length > 0;

  if (!hasSignals) {
    return null;
  }

  return (
    <div className="rounded-xl border border-primary/20 bg-background p-3 space-y-3">
      <div className="flex items-center justify-between gap-3">
        <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Pre-Session Intelligence</p>
        {collapsible ? (
          <button
            type="button"
            onClick={() => setCollapsed((prev) => !prev)}
            className="inline-flex items-center gap-2 rounded-full border border-border/60 bg-muted/20 px-3 py-1 text-sm font-medium text-foreground transition hover:bg-muted"
          >
            {collapsed ? "Show Pre-Session Intelligence" : "Hide Pre-Session Intelligence"}
            {collapsed ? (
              <ChevronDown className="h-4 w-4" />
            ) : (
              <ChevronUp className="h-4 w-4" />
            )}
          </button>
        ) : null}
      </div>

      {!collapsed ? (
        <div className="space-y-3">
          <div className="rounded-xl border border-border/60 bg-muted/20 p-3 space-y-2">
            <p className="text-[11px] font-medium text-foreground">Parent-Reported Topics</p>
            {reportedTopics.length > 0 ? (
              <ul className="text-xs text-muted-foreground space-y-1">
                {reportedTopics.map((topic) => (
                  <li key={topic}>{topic}</li>
                ))}
              </ul>
            ) : (
              <p className="text-xs text-muted-foreground">No specific topics listed by parent.</p>
            )}
          </div>

          {topicIntelligence.length > 0 ? (
            <div className="space-y-3">
              {topicIntelligence.map((entry) => (
                <div key={entry.topic} className="rounded-lg border border-primary/15 bg-background/80 px-3 py-2">
                  <div className="space-y-2">
                    <div>
                      <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Topic</p>
                      <p className="mt-1 text-sm font-medium text-foreground">{entry.topic}</p>
                    </div>

                    {entry.symptoms.length > 0 ? (
                      <div>
                        <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Symptoms</p>
                        <div className="mt-1 flex flex-wrap gap-1.5">
                          {entry.symptoms.map((symptom) => (
                            <Badge
                              key={`${entry.topic}-${symptom}`}
                              variant="outline"
                              className="max-w-full whitespace-normal break-words text-left leading-snug text-[10px] border-primary/20 bg-background/70 text-foreground"
                            >
                              {symptom}
                            </Badge>
                          ))}
                        </div>
                      </div>
                    ) : null}

                    <div>
                      <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Starting Phase</p>
                      <p className="mt-1 text-sm font-medium text-foreground">{entry.recommendedStartingPhase}</p>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}

function DetailedPreSessionIntelligence({
  reportedTopics,
  topicIntelligence,
  hideSectionTitle = false,
}) {
  return (
    <div className="space-y-3">
      <div className="rounded-xl border border-border/60 bg-muted/20 p-3 space-y-2">
        <p className="text-[11px] font-medium text-foreground">Parent-Reported Topics</p>
        {reportedTopics.length > 0 ? (
          <ul className="text-xs text-muted-foreground space-y-1">
            {reportedTopics.map((topic) => (
              <li key={topic}>{topic}</li>
            ))}
          </ul>
        ) : (
          <p className="text-xs text-muted-foreground">No specific topics listed by parent.</p>
        )}
      </div>

      {topicIntelligence.length > 0 ? (
        <div className="space-y-3">
          {topicIntelligence.map((entry) => (
            <div key={entry.topic} className="rounded-xl border border-border/60 bg-muted/20 p-3 space-y-2">
              <div>
                <p className="text-[11px] font-medium text-foreground">{entry.topic}</p>
                <p className="text-xs text-muted-foreground mt-1">
                  <span className="text-foreground font-medium">{entry.recommendedStartingPhase}</span>
                </p>
              </div>

              {entry.symptoms.length > 0 ? (
                <div className="space-y-1">
                  <p className="text-[10px] uppercase tracking-[0.08em] text-muted-foreground">Symptoms</p>
                  <div className="flex flex-wrap gap-1.5">
                    {entry.symptoms.map((symptom) => (
                      <Badge
                        key={`${entry.topic}-${symptom}`}
                        variant="outline"
                        className="max-w-full whitespace-normal break-words text-left leading-snug text-[10px] border-primary/20 bg-background/70 text-foreground"
                      >
                        {symptom}
                      </Badge>
                    ))}
                  </div>
                </div>
              ) : null}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}

function IntroDiagnosticTopicSection({
  student,
  introSession,
  operationalMode = "training",
  reportedTopics,
  symptomSignals,
  topicIntelligence,
  suggestedTopic,
  suggestedSymptoms,
  responseSignalBreakdown,
  recommendedStartingPhase,
  recommendedStartingReason,
  secondarySignal,
}) {
  const navigate = useNavigate();
  const [dialogOpen, setDialogOpen] = useState(false);
  const topicOptions = Array.from(new Set<string>(
    (Array.isArray(reportedTopics) ? reportedTopics : [])
      .map((topic: unknown) => String(topic || "").trim())
      .filter((topic: string) => Boolean(topic)),
  ));
  const [selectedDiagnosticTopics, setSelectedDiagnosticTopics] = useState<string[]>([]);
  const [activationError, setActivationError] = useState("");
  const directDrillLaunch = usesDirectDrillLaunch(operationalMode);
  const storageKey = `intro-diagnostic-topics:${student.id}`;
  const legacyStorageKey = `intro-diagnostic-topic:${student.id}`;

  useEffect(() => {
    const stored = window.sessionStorage.getItem(storageKey) || window.sessionStorage.getItem(legacyStorageKey);
    if (!stored) return;
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed)) {
        setSelectedDiagnosticTopics(Array.from(new Set(parsed.map((value) => String(value || "").trim()).filter(Boolean))).slice(0, 2));
      } else if (typeof stored === "string" && stored.trim()) {
        setSelectedDiagnosticTopics([stored.trim()]);
      }
    } catch {
      if (stored.trim()) setSelectedDiagnosticTopics([stored.trim()]);
    }
  }, [storageKey, legacyStorageKey]);

  const getTopicPhase = (topic: string) => {
    const intelligence = (topicIntelligence || []).find((entry) => normalizeTopicKey(entry.topic) === normalizeTopicKey(topic));
    return intelligence?.recommendedStartingPhase || "Clarity";
  };

  const toggleDiagnosticTopic = (topic: string, checked: boolean) => {
    setActivationError("");
    const alreadySelected = selectedDiagnosticTopics.some((entry) => normalizeTopicKey(entry) === normalizeTopicKey(topic));
    if (checked && !alreadySelected && selectedDiagnosticTopics.length >= 2) {
      setActivationError("An Intro Session can cover up to two topics.");
      return;
    }
    setSelectedDiagnosticTopics((current) =>
      checked
        ? alreadySelected ? current : [...current, topic]
        : current.filter((entry) => normalizeTopicKey(entry) !== normalizeTopicKey(topic)),
    );
  };

  const handleSaveTopics = () => {
    setActivationError("");
    const nextTopics = [...selectedDiagnosticTopics];
    if (nextTopics.length < 1 || nextTopics.length > 2) {
      setActivationError("Choose one or two topics to diagnose in the scheduled Intro Session.");
      return;
    }
    window.sessionStorage.setItem(storageKey, JSON.stringify(nextTopics));
    setSelectedDiagnosticTopics(nextTopics);
    setDialogOpen(false);
  };

  const launchTopics = selectedDiagnosticTopics;
  const launchPhases = launchTopics.map(getTopicPhase);
  const launchSymptoms = launchTopics.map((topic) => {
    const intelligence = (topicIntelligence || []).find(
      (entry) => normalizeTopicKey(entry.topic) === normalizeTopicKey(topic),
    );
    return Array.isArray(intelligence?.symptoms) ? intelligence.symptoms : [];
  });

  return (
    <div className="pt-4 border-t border-border/60 space-y-2">
      <DetailedPreSessionIntelligence
        reportedTopics={reportedTopics}
        topicIntelligence={topicIntelligence}
      />

      {!directDrillLaunch && introSession?.scheduled_time ? (
        <div className="rounded-xl border border-primary/20 bg-muted/20 p-3 space-y-1">
          <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Scheduled Intro Session</p>
          <p className="text-sm text-foreground">{new Date(introSession.scheduled_time).toLocaleString()}</p>
        </div>
      ) : null}

      {launchTopics.length > 0 ? (
        <div className="rounded-lg border border-primary/15 bg-muted/20 p-3 space-y-1">
          <p className="text-xs font-medium text-foreground">Intro Session diagnostic scope</p>
          {launchTopics.map((topic, index) => (
            <p key={topic} className="text-sm text-muted-foreground">{index + 1}. {topic} · Starting hypothesis: {launchPhases[index]}</p>
          ))}
        </div>
      ) : null}

      <Button className="w-full" variant="outline" size="sm" onClick={() => setDialogOpen(true)}>
        {launchTopics.length ? "Change Diagnostic Topics" : "Add Diagnostic Topic"}
      </Button>

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>Select Intro Session Topics</DialogTitle>
            <DialogDescription>
              Choose one or two topics for this learner’s scheduled first-time Intro Session. Parent reports guide the selection; the session itself establishes the diagnosis. No separate topic activation is required.
            </DialogDescription>
          </DialogHeader>
          <div className="space-y-3">
            {topicOptions.length > 0 ? (
              <div className="space-y-2">
                {topicOptions.map((topic) => {
                  const checked = selectedDiagnosticTopics.some((entry) => normalizeTopicKey(entry) === normalizeTopicKey(topic));
                  const intelligence = (topicIntelligence || []).find((entry) => normalizeTopicKey(entry.topic) === normalizeTopicKey(topic));
                  const phase = intelligence?.recommendedStartingPhase || "Clarity";
                  const symptoms = Array.isArray(intelligence?.symptoms) ? intelligence.symptoms : [];
                  return (
                    <label key={topic} className="flex items-start gap-3 rounded-md border p-3 text-sm">
                      <input
                        type="checkbox"
                        className="mt-1"
                        checked={checked}
                        disabled={!checked && selectedDiagnosticTopics.length >= 2}
                        onChange={(event) => toggleDiagnosticTopic(topic, event.target.checked)}
                      />
                      <span className="min-w-0">
                        <span className="block font-medium">{topic}</span>
                        <span className="mt-1 block text-xs text-muted-foreground">
                          Symptoms: {symptoms.length > 0 ? symptoms.join(" · ") : "No symptoms recorded"}
                        </span>
                        <span className="mt-1 block text-xs text-muted-foreground">Recommended starting phase: {phase}</span>
                      </span>
                    </label>
                  );
                })}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">There are no parent-reported topics available to select for this Intro Session.</p>
            )}
            {activationError ? <p role="alert" className="text-xs text-destructive">{activationError}</p> : null}
            <p className="text-xs text-muted-foreground">{selectedDiagnosticTopics.length} of 2 topics selected.</p>
          </div>
          <DialogFooter className="gap-2 sm:gap-0">
            <Button variant="outline" onClick={() => setDialogOpen(false)}>Cancel</Button>
            <Button onClick={handleSaveTopics}>Save Topics</Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      <Button
        className="w-full"
        variant="default"
        size="sm"
        onClick={() => {
          const topicsParam = encodeURIComponent(JSON.stringify(launchTopics));
          const phasesParam = encodeURIComponent(JSON.stringify(launchPhases));
          const symptomsParam = encodeURIComponent(JSON.stringify(launchSymptoms));
          // Sandbox launches use the direct runner, but when the specialist has
          // a confirmed Intro Session the diagnosis still belongs to that
          // booking. Preserve its identity so the workflow can consume the
          // completed Intro and progress into Training.
          const sessionParam = introSession?.id
            ? `&scheduledSessionId=${encodeURIComponent(introSession.id)}`
            : "";
          const firstTopic = encodeURIComponent(launchTopics[0] || "");
          navigate(`/specialist/intro-session/${student.id}?topic=${firstTopic}&topics=${topicsParam}&topicPhases=${phasesParam}&topicSymptoms=${symptomsParam}&context=intro${sessionParam}`);
        }}
        disabled={
          launchTopics.length < 1 ||
          (launchTopics.length === 2 && !introSession?.id) ||
          (!directDrillLaunch && (!introSession?.id || !["confirmed", "ready", "live", "scheduled"].includes(String(introSession?.status || ""))))
        }
      >
        Open Intro Session
      </Button>
      <p className="text-xs text-muted-foreground text-center">
        {launchTopics.length === 0
          ? "Select up to two topics before opening the scheduled Intro Session."
          : `Selected for first-time diagnosis: ${launchTopics.join(" and ")}.`}
      </p>
      {launchTopics.length === 2 && !introSession?.id ? (
        <p className="text-xs text-primary text-center">Diagnosing two topics requires one scheduled Intro Session so both results remain attached to the same booking.</p>
      ) : null}
      {!directDrillLaunch && (!introSession?.id || !["confirmed", "ready", "live", "scheduled"].includes(String(introSession?.status || ""))) ? (
        <p className="text-xs text-primary text-center">The proposed Intro Session must be confirmed before the diagnosis can begin.</p>
      ) : null}
    </div>
  );
}
