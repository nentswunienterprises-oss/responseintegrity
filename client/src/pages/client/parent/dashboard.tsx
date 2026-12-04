import { useAuth } from "@/hooks/useAuth";
import { Card, CardContent, CardHeader, CardTitle, CardDescription } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  UserRound,
  LogOut,
  MessageSquare,
} from "lucide-react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { apiRequest, getQueryFn } from "@/lib/queryClient";
import { useEffect, useState } from "react";
import { Dialog, DialogContent, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import ProposalView from "@/components/parent/ProposalView";
import { PushOptInCard } from "@/components/push/PushOptInCard";
import { useNavigate } from "react-router-dom";
import { getAuthMode } from "@/lib/authMode";
import { getParentDashboardCopyByState } from "@shared/topicConditioningEngine";
import { displayTopicStability, topicStabilityConfirmationLabel } from "@shared/topicStabilityPresentation";
import { RESPONSE_SYMPTOM_GROUPS } from "@shared/responseSymptomMapping";
import { formatScheduledSessionTime } from "@/lib/scheduledSessionTime";

interface StudentStats {
  introDiagnosisCompleted?: number;
  bossBattlesCompleted: number;
  solutionsUnlocked: number;
  confidenceGrowth: number;
  sessionsCompleted: number;
  trainingSessionsCompleted?: number;
  currentStreak: number;
  totalCommitments: number;
}

interface TutorInfo {
  id: string;
  name: string;
  email?: string;
  bio?: string;
}

interface IntroSessionInfo {
  status:
    | "not_scheduled"
    | "awaiting_tutor_acceptance"
    | "pending_tutor_confirmation"
    | "pending_parent_confirmation"
    | "confirmed";
  scheduled_time?: string;
  timezone?: string;
  introCompleted?: boolean;
}

const PHASE_SEQUENCE = ["Clarity", "Structured Execution", "Controlled Discomfort", "Time Pressure Stability"] as const;
const STABILITY_SEQUENCE = ["Low", "Medium", "High", "High Maintenance"] as const;

type PhaseLabel = (typeof PHASE_SEQUENCE)[number];
type StabilityLabel = (typeof STABILITY_SEQUENCE)[number];

type ParentStateCopy = {
  status: string;
  meaning: string;
  focus: string;
};

type ParentTopicState = {
  topic: string;
  phase: string | null;
  stability: string | null;
  lastUpdated?: string | null;
  previousPhase?: string | null;
  previousStability?: string | null;
  movement?: "none" | "improved" | "regressed" | "changed";
  bucket?: "active" | "recent" | "older";
};

function normalizeTopicText(value?: string | null): string[] {
  const raw = String(value || "").trim();
  if (!raw) return [];

  if (raw.startsWith("[") && raw.endsWith("]")) {
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed
          .map((item) => String(item || "").trim())
          .filter(Boolean);
      }
    } catch {
      // Fall through to plain-text splitting.
    }
  }

  return [raw];
}

function splitList(value?: string): string[] {
  if (!value) return [];
  return value
    .split(/[\n,;|]+/)
    .flatMap((item) => normalizeTopicText(item.replace(/^[-*\u2022\s]+/, "").trim()))
    .filter(Boolean);
}

function formatListWithAnd(items: string[]): string {
  const cleaned = Array.from(new Set(items.map((item) => item.trim()).filter(Boolean)));
  if (cleaned.length === 0) return "";
  if (cleaned.length === 1) return cleaned[0];
  if (cleaned.length === 2) return `${cleaned[0]} and ${cleaned[1]}`;
  return `${cleaned.slice(0, -1).join(", ")}, and ${cleaned[cleaned.length - 1]}`;
}

function extractTopicConditioning(proposal: any) {
  if (!proposal) {
    return { topic: null, entryPhase: null, stability: null };
  }

  if (proposal.topicConditioning) {
    return {
      topic: normalizeTopicText(proposal.topicConditioning.topic)[0] || null,
      entryPhase:
        String(
          proposal.topicConditioning.entryPhase ??
          proposal.topicConditioning.entry_phase ??
          ""
        ).trim() || null,
      stability: proposal.topicConditioning.stability?.trim() || null,
    };
  }

  const noteText = String(proposal.tutorNotes || "");
  const justificationText = String(proposal.justification || "");

  return {
    topic: normalizeTopicText(String(proposal.currentTopics || ""))[0] || null,
    entryPhase:
      noteText.match(/Entry Phase:\s*([^\n\r]+)/i)?.[1]?.trim() ||
      justificationText.match(/Entry phase\s*([^|\.]+)/i)?.[1]?.trim() ||
      null,
    stability:
      noteText.match(/Stability:\s*([^\n\r]+)/i)?.[1]?.trim() ||
      justificationText.match(/Stability\s*([^|\.]+)/i)?.[1]?.trim() ||
      null,
  };
}

const DASHBOARD_SIGNALS_BY_STATE: Record<PhaseLabel, Record<StabilityLabel, string[]>> = {
  Clarity: {
    Low: [
      "Recognition of what the question is asking is still inconsistent",
      "Method selection often needs support",
      "First steps are not yet reliably structured",
      "The foundation is still being rebuilt",
    ],
    Medium: [
      "The question is usually understood with some support",
      "Correct method selection is appearing more often",
      "First steps are becoming more accurate",
      "Clarity is forming but still varies across problems",
    ],
    High: [
      "The question is being read and interpreted accurately",
      "The right method is being selected early and with little support",
      "First steps are accurate and appropriately structured",
      "Strong clarity is visible; RI is now watching whether it stays reliable across different questions and repeated sessions",
    ],
    "High Maintenance": [
      "Accurate recognition is holding across different questions",
      "Correct method selection is repeatable without support",
      "First steps remain accurate across sessions",
      "Clarity is sustained and ready for a progression decision",
    ],
  },
  "Structured Execution": {
    Low: [
      "The correct method is not yet being held consistently from start to finish",
      "Step order still breaks without support",
      "Independent starts are unreliable",
      "Execution needs rebuilding before more pressure is added",
    ],
    Medium: [
      "Independent starts are becoming more consistent",
      "The correct method is being held through more of the problem",
      "Step order is improving across attempts",
      "Execution is strengthening but still varies",
    ],
    High: [
      "The correct method is being applied independently",
      "Step order is accurate and repeatable",
      "Problems are being carried through with minimal support",
      "Strong execution is visible; RI is now watching whether it stays reliable across varied problems and repeated sessions",
    ],
    "High Maintenance": [
      "Independent execution is holding across varied problems",
      "Step order remains reliable without prompting",
      "The method is sustained across sessions",
      "Execution is sustained and ready for a progression decision",
    ],
  },
  "Controlled Discomfort": {
    Low: [
      "Structure breaks when the work becomes harder or unfamiliar",
      "Hesitation rises quickly under challenge",
      "Support is still needed to restart after difficulty appears",
      "Response control under challenge is still being built",
    ],
    Medium: [
      "Structure is holding through more difficult work",
      "Hesitation is reducing under challenge",
      "Independent recovery is appearing more often",
      "Control under difficulty is strengthening but still varies",
    ],
    High: [
      "Structure is staying intact when the work becomes difficult",
      "The student is continuing without early rescue when questions feel unfamiliar",
      "Starts and decisions remain composed under challenge",
      "Strong control is visible; RI is now watching whether it stays reliable across repeated difficult work",
    ],
    "High Maintenance": [
      "Structure remains intact across varied difficult work",
      "Composed starts are repeatable without rescue",
      "Control under challenge is sustained across sessions",
      "Challenge response is sustained and ready for a progression decision",
    ],
  },
  "Time Pressure Stability": {
    Low: [
      "Structure becomes less reliable once pace pressure is added",
      "Rushed decisions are still affecting execution",
      "Completion quality drops under time limits",
      "Timed stability is still being built",
    ],
    Medium: [
      "Structure is holding for longer under pace pressure",
      "Rushed breakdowns are becoming less frequent",
      "Timed decisions are becoming more controlled",
      "Time-pressure stability is strengthening but still varies",
    ],
    High: [
      "Structure is staying intact under time pressure",
      "Pace is controlled without sacrificing the method",
      "Decisions and completion remain reliable while timed",
      "Strong timed performance is visible; RI is now watching whether it stays reliable across varied timed work",
    ],
    "High Maintenance": [
      "Structure remains reliable across varied timed work",
      "Pace and decision quality hold across sessions",
      "Completion remains stable under repeated time pressure",
      "Timed performance is sustained and ready for transfer decisions",
    ],
  },
};

function getDashboardSignalsForState(
  phase: PhaseLabel | null,
  stability: StabilityLabel | null,
): string[] {
  if (!phase || !stability) {
    return [
      "The current observed state is still being established",
      "The next scored session will make the active response pattern clearer",
    ];
  }

  return DASHBOARD_SIGNALS_BY_STATE[phase][stability];
}

function getStabilityParentRoleLine(stability: StabilityLabel | null): string | null {
  switch (stability) {
    case "Low":
      return "Expect the current layer to be rebuilt before the system asks for more pressure.";
    case "Medium":
      return "Look for steadier repetition before treating the current response as secure.";
    case "High":
      return "Treat this as strong performance under confirmation, not as progression into the next training layer.";
    case "High Maintenance":
      return "Expect progression only after the system confirms that this sustained level has held reliably.";
    default:
      return null;
  }
}

function getParentRoleLinesForState(
  phase: PhaseLabel | null,
  stability: StabilityLabel | null,
  diagnosisOnly: boolean,
): string[] {
  const baseLines = [
    "Keep session attendance steady and protected.",
    "Use the Specialist and training plan as the operating reference.",
  ];

  let phaseLines: string[];

  switch (phase) {
    case "Clarity":
      phaseLines = [
        diagnosisOnly
          ? "Let your child explain what the question is asking before stepping in with the answer."
          : "Look for clearer reading and better first-step recognition, not only marks.",
        "Do not rush them into speed before the structure is clear.",
      ];
      break;
    case "Structured Execution":
      phaseLines = [
        "Let your child start the problem independently before stepping in.",
        diagnosisOnly
          ? "Look for steadier starts and method order, not speed or perfection yet."
          : "Look for more repeatable method use and steadier starts, not only marks.",
      ];
      break;
    case "Controlled Discomfort":
      phaseLines = [
        "Let discomfort happen before stepping in with reassurance.",
        "Look for calmer starts and steadier attempts when the work feels harder.",
      ];
      break;
    case "Time Pressure Stability":
      phaseLines = [
        "Protect focused timed work without adding extra panic from outside the session.",
        "Look for structure under pace, not just whether the answer was finished quickly.",
      ];
      break;
    default:
      phaseLines = [
        "Look for steadier starts and clearer structure in the work.",
        "Do not rescue too early when the child is still trying to organize the method.",
      ];
      break;
  }

  const stabilityLine = getStabilityParentRoleLine(stability);
  return stabilityLine
    ? [...baseLines, ...phaseLines, stabilityLine]
    : [...baseLines, ...phaseLines];
}

function normalizePhaseLabel(phase?: string | null) {
  if (!phase) return null;
  const normalized = phase.trim().toLowerCase();
  const matched = PHASE_SEQUENCE.find((item) => item.toLowerCase() === normalized);
  return matched || null;
}

function normalizeStabilityLabel(stability?: string | null): StabilityLabel | null {
  const v = String(stability || "").toLowerCase();
  if (v.includes("high maintenance") || v.includes("maintenance")) return "High Maintenance";
  if (v.includes("high")) return "High";
  if (v.includes("medium")) return "Medium";
  if (v.includes("low")) return "Low";
  return null;
}

function stabilityIndicator(stability: StabilityLabel | null): "Developing" | "Strengthening" | "Stable" | "Unconfirmed" {
  if (!stability) return "Unconfirmed";
  if (stability === "High" || stability === "High Maintenance") return "Stable";
  if (stability === "Medium") return "Strengthening";
  return "Developing";
}

function parentCopyForState(phase?: string | null, stability?: string | null): ParentStateCopy {
  const normalizedPhase = normalizePhaseLabel(phase);
  const normalizedStability = normalizeStabilityLabel(stability);

  if (!normalizedPhase || !normalizedStability) {
    return {
      status: "This topic has been activated, but the current observed stage has not been confirmed yet.",
      meaning: "Response Integrity has the topic in conditioning, but a session-scored stage and stability label is not yet available here.",
      focus: "The next logged session will confirm where this topic currently sits and what needs reinforcing first.",
    };
  }

  return getParentDashboardCopyByState(normalizedPhase, normalizedStability);
}

function formatDateLabel(dateText?: string | null): string {
  if (!dateText) return "Recently updated";
  const date = new Date(dateText);
  if (Number.isNaN(date.getTime())) return "Recently updated";
  return date.toLocaleDateString("en-US", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

function getCurrentStepCopy(introSession: IntroSessionInfo | null, hasProposal: boolean, hasCode: boolean) {
  if (hasCode) {
    return {
      title: "Student Access Is Ready",
      description: "Your child can now use the access code to enter the system and begin the active training journey.",
    };
  }

  if (introSession?.status === "pending_tutor_confirmation") {
    return {
      title: "Waiting For Specialist Confirmation",
      description: "A time has been proposed for the intro session. The next move is Specialist confirmation.",
    };
  }

  if (introSession?.status === "pending_parent_confirmation") {
    return {
      title: "Time Needs Your Confirmation",
      description: "Your Specialist proposed a new intro-session time. Confirming that time is the next move.",
    };
  }

  if (introSession?.status === "confirmed" && !introSession?.introCompleted) {
    return {
      title: "Intro Session Confirmed",
      description: "The intro session is scheduled. That session will identify the first place the work breaks down.",
    };
  }

  if (introSession?.status === "confirmed" && introSession?.introCompleted && hasProposal) {
    return {
      title: "Training Plan Is Active",
      description: "The intro session has been completed and Response Integrity is now training from the identified breakpoint.",
    };
  }

  return {
    title: "System Is In Motion",
    description: "Your dashboard reflects the current training state and the next thing Response Integrity is moving forward.",
  };
}

function formatParentGradeLabel(grade: string): string {
  const trimmed = grade.trim();
  return /^grade\b/i.test(trimmed) ? trimmed : `Grade ${trimmed}`;
}

export default function ParentDashboard() {
  const { user, logout } = useAuth();
  const navigate = useNavigate();
  const [emergencyDbMode, setEmergencyDbMode] = useState(false);
  const [proposalDialogOpen, setProposalDialogOpen] = useState(false);
  const [topicConditioningDialogOpen, setTopicConditioningDialogOpen] = useState(false);
  const [topicRequestOpen, setTopicRequestOpen] = useState(false);
  const [topicRequestName, setTopicRequestName] = useState("");
  const [topicRequestDescription, setTopicRequestDescription] = useState("");
  const [topicRequestSymptomIds, setTopicRequestSymptomIds] = useState<string[]>([]);
  const [topicRequestSubmitting, setTopicRequestSubmitting] = useState(false);
  const [topicRequestError, setTopicRequestError] = useState<string | null>(null);
  const [topicRequestNotice, setTopicRequestNotice] = useState<string | null>(null);
  const queryClient = useQueryClient();

  useEffect(() => {
    let active = true;
    getAuthMode().then((mode) => {
      if (active) setEmergencyDbMode(mode.emergencyDbMode);
    }).catch(() => undefined);
    return () => { active = false; };
  }, []);

  const { data: proposal, isLoading: proposalLoading, error: proposalError } = useQuery<any>({
    queryKey: ["/api/parent/proposal"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: emergencyDbMode ? false : 10000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  const { data: stats, isLoading: statsLoading, error: statsError } = useQuery<StudentStats>({
    queryKey: ["/api/parent/student-stats"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: emergencyDbMode ? false : 10000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  const { data: studentInfo, isLoading: studentInfoLoading, error: studentInfoError } = useQuery<any>({
    queryKey: ["/api/parent/student-info"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: emergencyDbMode ? false : 10000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  const { data: assignedTutor } = useQuery<TutorInfo | null>({
    queryKey: ["/api/parent/assigned-tutor"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: emergencyDbMode ? false : 10000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  const { data: introSession } = useQuery<IntroSessionInfo | null>({
    queryKey: ["/api/parent/intro-session-confirmation"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: emergencyDbMode ? false : 10000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  const { data: trainingSessionsData } = useQuery<{ operationalMode?: string; monthlyQuota?: { sessions_remaining?: number; session_quota?: number } | null }>({
    queryKey: ["/api/parent/training-sessions"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    refetchInterval: emergencyDbMode ? false : 15000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
    retry: emergencyDbMode ? false : undefined,
  });
  const sessionsRemaining = trainingSessionsData?.monthlyQuota != null ? Number(trainingSessionsData.monthlyQuota.sessions_remaining ?? 0) : null;

  const { data: communicationUnreadData } = useQuery<{ unreadCount: number }>({
    queryKey: ["/api/parent/communications/unread-count"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    refetchInterval: emergencyDbMode ? false : 60000,
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
    retry: emergencyDbMode ? false : undefined,
  });

  const { data: topicStatesData } = useQuery<ParentTopicState[]>({
    queryKey: ["/api/parent/topic-conditioning-states"],
    queryFn: getQueryFn({ on401: "returnNull" }),
    retry: false,
    staleTime: 0,
    refetchOnMount: "always",
    refetchInterval: (query) => (emergencyDbMode || query.state.error ? false : 15000),
    refetchOnWindowFocus: !emergencyDbMode,
    refetchOnReconnect: !emergencyDbMode,
  });

  if (proposalLoading || statsLoading || studentInfoLoading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="text-center">
          <div className="w-12 h-12 border-4 border-primary/20 border-t-primary rounded-full animate-spin mx-auto mb-4" />
          <p className="text-muted-foreground">Loading your dashboard...</p>
        </div>
      </div>
    );
  }

  if (proposalError || statsError || studentInfoError) {
    return (
      <Card className="border-orange-200 bg-orange-50">
        <CardHeader>
          <CardTitle className="text-orange-900">Dashboard Loading</CardTitle>
        </CardHeader>
        <CardContent className="text-orange-800">
          <p>The dashboard could not fully load the current parent state.</p>
          <p className="mt-3 text-sm">
            {proposalError?.message || statsError?.message || studentInfoError?.message}
          </p>
        </CardContent>
      </Card>
    );
  }

  const studentName = studentInfo?.name || proposal?.student?.name || "Your child";
  const studentFirstName = studentName.trim().split(/\s+/)[0] || "Your child";
  const topicConditioning = extractTopicConditioning(proposal);
  const focusArea = topicConditioning.topic || splitList(proposal?.currentTopics)[0] || "Current school topic";
  const hasAccessCode = !!proposal?.parentCode;
  const currentStep = getCurrentStepCopy(introSession || null, !!proposal, hasAccessCode);
  const isDiagnosisOnlyView = (stats?.trainingSessionsCompleted || 0) === 0;
  const nextSessionTime = introSession?.scheduled_time
    ? formatScheduledSessionTime(introSession.scheduled_time, introSession.timezone)
    : null;
  const introStatusesWithSchedule = new Set([
    "pending_tutor_confirmation",
    "pending_parent_confirmation",
    "confirmed",
  ]);
  const showScheduledTime = Boolean(
    nextSessionTime &&
      introSession?.status &&
      introStatusesWithSchedule.has(introSession.status) &&
      !hasAccessCode
  );
  const firstParentName = user?.name?.split(" ")[0] || user?.email?.split("@")[0] || "Parent";

  const normalizedTopicStates = Array.from(
    (topicStatesData || [])
      .map((item) => ({
        ...item,
        phase: normalizePhaseLabel(item.phase),
        stability: normalizeStabilityLabel(item.stability),
        topic: String(item.topic || "").trim(),
      }))
      .filter((item) => item.topic.length > 0)
      .reduce((map, item) => {
        const key = item.topic.toLowerCase();
        const existing = map.get(key);

        if (!existing) {
          map.set(key, item);
          return map;
        }

        const existingDate = new Date(existing.lastUpdated || 0).getTime();
        const itemDate = new Date(item.lastUpdated || 0).getTime();

        if (itemDate >= existingDate) {
          map.set(key, item);
        }

        return map;
      }, new Map<string, ParentTopicState>())
      .values()
  );

  const fallbackTopics = Array.from(
    new Set([
      topicConditioning.topic,
      ...splitList(proposal?.currentTopics),
    ].map((value) => String(value || "").trim()).filter(Boolean))
  );

  const fallbackTopicCards = fallbackTopics.map((topic) => ({
    topic,
    phase: normalizePhaseLabel(topicConditioning.entryPhase),
    stability: normalizeStabilityLabel(topicConditioning.stability),
    lastUpdated: null,
    movement: "none" as const,
    bucket: "active" as const,
  }));

  // Keep the activated proposal topic visible while the live topic-state
  // projection is empty or catching up after training activity.
  const topicCards = normalizedTopicStates.length > 0
    ? normalizedTopicStates
    : fallbackTopicCards;
  const primaryDashboardTopic = topicCards[0] || null;
  const primaryDashboardPhase = normalizePhaseLabel(primaryDashboardTopic?.phase);
  const primaryDashboardStability = normalizeStabilityLabel(primaryDashboardTopic?.stability);
  const currentBreakpointTopics = (topicCards.filter((item) => item.bucket === "active").length > 0
    ? topicCards.filter((item) => item.bucket === "active")
    : topicCards
  ).map((item) => item.topic);
  const currentBreakpointSummary = formatListWithAnd(currentBreakpointTopics) || focusArea;
  const dashboardSignals = getDashboardSignalsForState(
    primaryDashboardPhase,
    primaryDashboardStability,
  );
  const parentRoleLines = getParentRoleLinesForState(
    primaryDashboardPhase,
    primaryDashboardStability,
    isDiagnosisOnlyView,
  );
  const multiTopicObservationBlocks = topicCards.length > 1
    ? topicCards.map((item) => ({
        topic: item.topic,
        signals: getDashboardSignalsForState(
          normalizePhaseLabel(item.phase),
          normalizeStabilityLabel(item.stability),
        ).slice(-3),
      }))
    : [];
  const parentRoleNowLine = topicCards.length > 1
    ? `Read the topic cards individually because ${studentFirstName}'s current position is different across ${currentBreakpointSummary}.`
    : parentRoleLines[2] || parentRoleLines[0] || "Use the Specialist and training plan as the operating reference.";
  const diagnosisCompletedCount = stats?.introDiagnosisCompleted || 0;
  const activeTopicCount = topicCards.filter((item) => item.bucket === "active").length;

  const sessionMarkers = isDiagnosisOnlyView
    ? [
        {
          label: "Intro Diagnosis Completed",
          value: diagnosisCompletedCount,
        },
        {
          label: "Training Sessions Completed",
          value: 0,
        },
      ]
    : [
        {
          label: "Intro Diagnosis Completed",
          value: diagnosisCompletedCount,
        },
        {
          label: "Training Sessions Completed",
          value: stats?.trainingSessionsCompleted || 0,
        },
      ];

  const trainingMarkers = isDiagnosisOnlyView
    ? []
    : [
        {
          label: "Active Topics In Conditioning",
          value: activeTopicCount > 0 ? activeTopicCount : topicCards.length,
        },
      ];

  return (
    <div className="space-y-6 sm:space-y-8">
      <div className="relative overflow-hidden rounded-2xl border border-primary/20 bg-background p-5 sm:p-7">
        <div className="relative flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <p className="text-[11px] sm:text-xs font-medium uppercase tracking-[0.08em] text-foreground/65">Parent Dashboard</p>
            <p className="text-sm text-foreground/70 mt-1.5">
              {isDiagnosisOnlyView
                ? `Hi ${firstParentName}, here is the current Response Integrity diagnosis view.`
                : `Hi ${firstParentName}, here is the live Response Integrity operating view.`}
            </p>
            <h1
              className="text-2xl sm:text-[2.1rem] font-semibold tracking-[-0.01em] leading-tight mt-2"
              style={{ fontFamily: '"Avenir Next", "Segoe UI", "Helvetica Neue", sans-serif' }}
            >
              {isDiagnosisOnlyView ? `Current diagnosed starting point for ${studentName}` : `Current training state for ${studentName}`}
            </h1>
            <p className="text-sm sm:text-base text-foreground/75 mt-2.5 max-w-2xl leading-relaxed">
              {isDiagnosisOnlyView
                ? `Stay aligned with the starting position Response Integrity diagnosed before training sessions begin.`
                : `Stay aligned with how Response Integrity is training ${studentFirstName} right now.`}
            </p>
          </div>
          <div className="flex flex-wrap gap-2">
            {studentInfo?.grade && <Badge variant="outline" className="border-primary/30 bg-background/70">{formatParentGradeLabel(studentInfo.grade)}</Badge>}
            {studentInfo?.podName && <Badge className="bg-primary/90 text-primary-foreground">{studentInfo.podName}</Badge>}
          </div>
        </div>
      </div>

      <PushOptInCard
        enabled
        title="Enable out-of-app alerts"
        description="Turn on browser notifications so Response Integrity can alert you when reports are sent or when a Specialist action needs your response."
      />

      {Number(communicationUnreadData?.unreadCount || 0) > 0 && (
        <button
          type="button"
          onClick={() => navigate("/client/parent/updates?tab=messages")}
          className="flex w-full items-start justify-between gap-3 rounded-xl border border-primary/20 bg-primary/5 px-4 py-3 text-left transition-colors hover:bg-primary/10"
        >
          <span className="flex min-w-0 items-start gap-3">
            <MessageSquare className="mt-0.5 h-5 w-5 shrink-0 text-primary" />
            <span className="min-w-0">
              <span className="block text-sm font-semibold text-foreground">New Specialist message for {studentFirstName}</span>
              <span className="block text-xs text-muted-foreground">Open the parent inbox to read and reply inside the platform.</span>
            </span>
          </span>
          <Badge variant="destructive" className="shrink-0">
            {Number(communicationUnreadData?.unreadCount) > 9 ? "9+" : Number(communicationUnreadData?.unreadCount || 0)}
          </Badge>
        </button>
      )}

      {sessionsRemaining !== null && sessionsRemaining <= 2 && (
        <div
          className={`rounded-xl border px-4 py-3 text-sm flex items-center justify-between gap-3 ${
            sessionsRemaining <= 0
              ? "border-rose-200 bg-rose-50 text-rose-700"
              : "border-amber-200 bg-amber-50 text-amber-800"
          }`}
        >
          <span>
            {sessionsRemaining <= 0
              ? "This month's session quota is exhausted. Renew to schedule more sessions."
              : `${sessionsRemaining} session${sessionsRemaining === 1 ? "" : "s"} remaining this month before renewal is needed.`}
          </span>
          <Button
            size="sm"
            variant="outline"
            className={sessionsRemaining <= 0 ? "border-rose-300 text-rose-700 hover:bg-rose-100" : "border-amber-300 text-amber-800 hover:bg-amber-100"}
            onClick={() => navigate(sessionsRemaining <= 0 ? "/client/parent/gateway?renew=1" : "/client/parent/progress?tab=analytics")}
          >
            {sessionsRemaining <= 0 ? "Renew Now" : "View Renewal"}
          </Button>
        </div>
      )}

      <div className="grid lg:grid-cols-3 gap-4 sm:gap-6">
        <Card className="lg:col-span-2 border-primary/20 shadow-sm">
          <CardHeader className="pb-3 flex flex-row flex-wrap items-center justify-between gap-3">
            <CardTitle className="text-lg sm:text-xl font-semibold tracking-[-0.01em]">Topic Focus</CardTitle>
            <Button type="button" size="sm" variant="outline" onClick={() => { setTopicRequestError(null); setTopicRequestOpen(true); }}>
              Request New Topic Focus
            </Button>
          </CardHeader>
          <CardContent>
            {topicRequestNotice ? <div className="mb-4 rounded-lg border border-emerald-200 bg-emerald-50 px-3 py-2 text-sm text-emerald-800">{topicRequestNotice}</div> : null}
            {topicCards.length === 0 ? (
              <div className="rounded-lg border border-dashed p-4 text-sm text-muted-foreground">
                Topic cards appear as soon as a topic is activated or a scored session confirms its current state.
              </div>
            ) : (
              <div className="grid sm:grid-cols-2 gap-4">
                {topicCards.map((row) => {
                  const copy = parentCopyForState(row.phase, row.stability);
                  const hasProgressUpdate = !isDiagnosisOnlyView && row.movement === "improved";

                  return (
                    <div key={`${row.topic}-${row.phase}-${row.stability}`} className="rounded-xl border border-primary/20 bg-background p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <p className="text-base font-semibold tracking-tight text-foreground">{row.topic}</p>
                        <div className="flex items-center gap-2">
                          <Badge variant="outline" className="border-primary/30 bg-background/80">
                            {stabilityIndicator(row.stability as StabilityLabel | null)}
                          </Badge>
                          {row.bucket === "recent" && (
                            <Badge variant="secondary">Recently Trained</Badge>
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap gap-2">
                        <Badge variant="outline" className="border-primary/30 bg-background/80">
                          Stage: {row.phase || "Unknown"}
                        </Badge>
                        <Badge variant="outline" className="border-primary/30 bg-background/80">
                          Stability: {displayTopicStability(row.stability)}
                        </Badge>
                        {topicStabilityConfirmationLabel(row.stability, row.phase) ? (
                          <Badge variant="outline" className="border-primary/20 text-muted-foreground">
                            {topicStabilityConfirmationLabel(row.stability, row.phase)}
                          </Badge>
                        ) : null}
                      </div>

                      {hasProgressUpdate && (
                        <div className="rounded-md border border-green-200 bg-green-50 px-3 py-2">
                          <p className="text-sm font-medium text-green-800">Progress Update</p>
                          <p className="text-xs text-green-700">Your child has improved in this topic this week.</p>
                        </div>
                      )}

                      <div className="space-y-2">
                        <div>
                          <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Current Status</p>
                          <p className="text-sm text-foreground leading-relaxed">{copy.status}</p>
                        </div>
                        <div>
                          <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">What This Means</p>
                          <p className="text-sm text-foreground leading-relaxed">{copy.meaning}</p>
                        </div>
                        <div>
                          <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Current Focus</p>
                          <p className="text-sm text-foreground leading-relaxed">{copy.focus}</p>
                        </div>
                      </div>

                      <p className="text-xs text-muted-foreground">Last updated: {formatDateLabel(row.lastUpdated)}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>

        <div className="space-y-4">
          <Card className="border-primary/20">
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-lg font-semibold tracking-[-0.01em]">
                <UserRound className="w-5 h-5" />
                Specialist Context
              </CardTitle>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              <div>
                <p className="text-muted-foreground">Assigned Specialist</p>
                <p className="font-semibold text-foreground">{assignedTutor?.name || "Assigned through platform"}</p>
              </div>
              {assignedTutor?.bio && (
                <p className="text-muted-foreground">{assignedTutor.bio}</p>
              )}
              <div className="pt-2 border-t">
                <p className="text-muted-foreground">Parent role now</p>
                <p className="font-medium text-foreground">{parentRoleNowLine}</p>
              </div>
            </CardContent>
          </Card>

          <Card className="border-primary/20 shadow-sm">
            <CardHeader className="pb-3">
              <CardTitle className="text-lg font-semibold tracking-[-0.01em]">Next System Step</CardTitle>
            </CardHeader>
            <CardContent className="space-y-2 text-sm">
              <p className="font-medium text-foreground">{currentStep.title}</p>
              <p className="text-muted-foreground leading-relaxed">{currentStep.description}</p>
              {showScheduledTime && (
                <p className="text-xs text-muted-foreground">Scheduled time: {nextSessionTime}</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>

      <Card className="border-primary/20 shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg font-semibold tracking-[-0.01em]">How Topic Conditioning Progresses</CardTitle>
          <CardDescription>
            Each topic can sit at a different stage. The topic cards above show the current observed stage for each topic when known.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="grid md:grid-cols-4 gap-3">
            {PHASE_SEQUENCE.map((phase, idx) => {
              return (
                <div
                  key={phase}
                  className="rounded-lg border p-3 bg-background"
                >
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-[11px] uppercase tracking-[0.08em] text-muted-foreground">Stage {idx + 1}</p>
                  </div>
                  <p className="text-sm mt-2 font-medium leading-snug text-foreground">{phase}</p>
                </div>
              );
            })}
          </div>
          <div className="mt-3 rounded-lg bg-muted/40 p-3">
            <div className="flex items-start justify-between gap-3">
              <p className="text-sm text-muted-foreground">
                Parent view note: stage is tracked per topic, not as one global student stage.{" "}
                <button
                  onClick={() => setTopicConditioningDialogOpen(true)}
                  className="text-primary hover:underline font-medium"
                >
                  What is Topic Conditioning?
                </button>
              </p>
            </div>
          </div>
        </CardContent>
      </Card>

      <Card className="border-primary/15">
        <CardHeader className="pb-3">
          <CardTitle className="text-lg font-semibold tracking-[-0.01em]">What is Being Observed</CardTitle>
          <CardDescription>
            {topicCards.length > 1
              ? "These observations vary by topic:"
              : isDiagnosisOnlyView
                ? "The diagnosis is pointing to these observable signals:"
                : "The current training is being tracked through these observable signals:"}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {topicCards.length > 1 ? (
            <div className="space-y-3">
              {multiTopicObservationBlocks.map((block) => (
                <div key={block.topic} className="rounded-lg border border-primary/10 bg-muted/20 px-3 py-2">
                  <p className="text-xs font-medium uppercase tracking-[0.08em] text-muted-foreground">{block.topic}</p>
                  <ul className="mt-2 space-y-1 text-sm text-muted-foreground leading-relaxed">
                    {block.signals.map((signal) => (
                      <li key={`${block.topic}-${signal}`}>{signal}</li>
                    ))}
                  </ul>
                </div>
              ))}
            </div>
          ) : (
            <ul className="space-y-2 text-sm text-muted-foreground leading-relaxed">
              {dashboardSignals.map((signal) => (
                <li key={signal}>{signal}</li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <div className="grid lg:grid-cols-3 gap-4 sm:gap-6">
        <Card className="lg:col-span-2 border-primary/15">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg font-semibold tracking-[-0.01em]">Training Plan</CardTitle>
            <CardDescription>
              {isDiagnosisOnlyView
                ? "The accepted plan is the starting operating reference for this student."
                : "The accepted plan is the current operating reference for this student."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <div className="rounded-lg border border-primary/20 bg-muted/30 p-4">
              <p className="text-sm text-muted-foreground">
                {proposal
                  ? isDiagnosisOnlyView
                    ? `Response Integrity is starting from ${studentFirstName}'s diagnosed breakpoint inside ${currentBreakpointSummary}.`
                    : `Response Integrity is operating from ${studentFirstName}'s current breakpoint inside ${currentBreakpointSummary}.`
                  : `The training plan is still being loaded for ${studentFirstName}.`}
              </p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3">
              <Button onClick={() => setProposalDialogOpen(true)} disabled={!proposal} className="sm:flex-1 bg-primary hover:bg-primary/90">
                View Full Training Plan
              </Button>
              {proposal?.parentCode && (
                <Button
                  variant="outline"
                  className="sm:flex-1"
                  onClick={() => navigator.clipboard.writeText(proposal.parentCode)}
                >
                  Copy Student Access Code
                </Button>
              )}
            </div>
          </CardContent>
        </Card>

        <Card className="border-primary/15">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg font-semibold tracking-[-0.01em]">Parent Controls</CardTitle>
            <CardDescription>Use these when you need to make the next move quickly.</CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            <Button variant="outline" className="w-full justify-start text-sm" onClick={() => setProposalDialogOpen(true)}>
              Review Training Plan
            </Button>
            <Button variant="outline" className="w-full justify-start text-sm" onClick={() => navigate("/client/parent/updates?tab=messages")}>
              Message Specialist
            </Button>
            <Button variant="outline" className="w-full justify-start text-sm" onClick={() => navigate("/client/parent/progress?tab=analytics")}>
              View Analytics
            </Button>
            {proposal?.parentCode && (
              <Button variant="outline" className="w-full justify-start text-sm" onClick={() => navigator.clipboard.writeText(proposal.parentCode)}>
                Copy Student Code
              </Button>
            )}
            <Button
              variant="outline"
              className="w-full justify-start text-sm"
              onClick={logout}
            >
              <LogOut className="mr-2 h-4 w-4" />
              Log Out
            </Button>
          </CardContent>
        </Card>
      </div>

      <div className="grid lg:grid-cols-2 gap-4 sm:gap-6">
        <Card className="border-primary/20 bg-background shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg font-semibold tracking-[-0.01em]">Session Markers</CardTitle>
            <CardDescription> </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              {sessionMarkers.map((item) => {
                return (
                  <div key={item.label} className="rounded-xl border border-primary/20 bg-muted/20 px-4 py-3">
                    <p className="text-[11px] uppercase tracking-[0.07em] text-muted-foreground">{item.label}</p>
                    <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground">{item.value}</p>
                  </div>
                );
              })}
            </div>
          </CardContent>
        </Card>

        <Card className="border-primary/20 bg-background shadow-sm">
          <CardHeader className="pb-3">
            <CardTitle className="text-lg font-semibold tracking-[-0.01em]">Training Markers</CardTitle>
            <CardDescription>
              {isDiagnosisOnlyView
                ? "Training markers will appear here once regular Response Integrity training sessions begin."
                : " "}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {trainingMarkers.length === 0 ? (
              <div className="rounded-xl border border-dashed border-primary/20 bg-muted/10 px-4 py-6 text-sm text-muted-foreground">
                No training markers yet. This student has completed intro diagnosis, but live topic conditioning has not started.
              </div>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                {trainingMarkers.map((item) => {
                  const displayValue = item.value ?? "Unknown";
                  return (
                    <div key={item.label} className="rounded-xl border border-primary/20 bg-muted/20 px-4 py-3">
                      <p className="text-[11px] uppercase tracking-[0.07em] text-muted-foreground">{item.label}</p>
                      <p className="mt-2 text-2xl font-semibold tabular-nums text-foreground break-words">{displayValue}</p>
                    </div>
                  );
                })}
              </div>
            )}
          </CardContent>
        </Card>
      </div>

      <Dialog open={topicRequestOpen} onOpenChange={setTopicRequestOpen}>
        <DialogContent className="max-w-lg">
          <DialogHeader>
            <DialogTitle>Request New Topic Focus</DialogTitle>
          </DialogHeader>
          <form
            className="space-y-4"
            onSubmit={async (event) => {
              event.preventDefault();
              setTopicRequestSubmitting(true);
              setTopicRequestError(null);
              setTopicRequestNotice(null);
              try {
                const response = await apiRequest("POST", "/api/parent/topic-focus-requests", {
                  topic: topicRequestName,
                  description: topicRequestDescription,
                  symptomIds: topicRequestSymptomIds,
                });
                const result = await response.json();
                setTopicRequestNotice(result.message || "Your topic request has been sent to the Specialist.");
                setTopicRequestName("");
                setTopicRequestDescription("");
                setTopicRequestSymptomIds([]);
                setTopicRequestOpen(false);
                await Promise.all([
                  queryClient.invalidateQueries({ queryKey: ["/api/parent/topic-conditioning-states"] }),
                  queryClient.invalidateQueries({ queryKey: ["/api/parent/student-info"] }),
                ]);
              } catch (error) {
                setTopicRequestError(error instanceof Error ? error.message : "We could not submit your request. Please try again.");
              } finally {
                setTopicRequestSubmitting(false);
              }
            }}
          >
            <div className="space-y-2">
              <label htmlFor="parent-topic-request-name" className="text-sm font-medium">Topic</label>
              <input
                id="parent-topic-request-name"
                value={topicRequestName}
                onChange={(event) => setTopicRequestName(event.target.value)}
                maxLength={120}
                required
                placeholder="For example, Linear Equations"
                className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
            </div>
            <section className="space-y-3 rounded-lg border p-3">
              <div>
                <p className="text-sm font-medium">What patterns have you noticed?</p>
                <p className="mt-1 text-xs text-muted-foreground">Optional. Select any patterns that fit. These help suggest a starting phase; the Specialist will still validate it through diagnosis.</p>
              </div>
              {RESPONSE_SYMPTOM_GROUPS.map((group) => (
                <fieldset key={group.id} className="space-y-2">
                  <legend className="text-sm font-medium">{group.title}</legend>
                  <p className="text-xs text-muted-foreground">{group.prompt}</p>
                  <div className="space-y-2">
                    {group.options.map((option) => {
                      const checked = topicRequestSymptomIds.includes(option.id);
                      return (
                        <label key={option.id} className="flex cursor-pointer items-start gap-2 text-sm">
                          <input
                            type="checkbox"
                            className="mt-1"
                            checked={checked}
                            onChange={(event) => {
                              const isFallback = option.id.endsWith("_none_of_above") || option.id.endsWith("_not_sure");
                              setTopicRequestSymptomIds((current) => {
                                if (!event.target.checked) return current.filter((id) => id !== option.id);
                                const groupIds = new Set(group.options.map((item) => item.id));
                                const withoutGroup = current.filter((id) => !groupIds.has(id));
                                if (isFallback) return [...withoutGroup, option.id];
                                const fallbackIds = new Set(group.options
                                  .filter((item) => item.id.endsWith("_none_of_above") || item.id.endsWith("_not_sure"))
                                  .map((item) => item.id));
                                return [...current.filter((id) => !fallbackIds.has(id)), option.id];
                              });
                            }}
                          />
                          <span>
                            <span className="block">{option.label}</span>
                            <span className="block text-xs text-muted-foreground">{option.description}</span>
                          </span>
                        </label>
                      );
                    })}
                  </div>
                </fieldset>
              ))}
            </section>
            <div className="space-y-2">
              <label htmlFor="parent-topic-request-description" className="text-sm font-medium">Additional context <span className="text-muted-foreground font-normal">(optional)</span></label>
              <textarea
                id="parent-topic-request-description"
                value={topicRequestDescription}
                onChange={(event) => setTopicRequestDescription(event.target.value)}
                maxLength={600}
                rows={4}
                placeholder="Describe what you have noticed, such as where they get stuck or what happens when the work becomes difficult."
                className="w-full resize-y rounded-md border border-input bg-background px-3 py-2 text-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
              />
              <p className="text-xs text-muted-foreground">Use this note only if there is something important that the symptom selections do not capture. The Specialist will validate the starting phase through diagnosis.</p>
            </div>
            {topicRequestError ? <p role="alert" className="text-sm text-destructive">{topicRequestError}</p> : null}
            <div className="flex justify-end gap-2">
              <Button type="button" variant="outline" onClick={() => setTopicRequestOpen(false)}>Cancel</Button>
              <Button type="submit" disabled={topicRequestSubmitting || topicRequestName.trim().length === 0}>
                {topicRequestSubmitting ? "Sending..." : "Send Request"}
              </Button>
            </div>
          </form>
        </DialogContent>
      </Dialog>

      {proposal && (
        <Dialog open={proposalDialogOpen} onOpenChange={setProposalDialogOpen}>
          <DialogContent className="max-w-4xl max-h-[90vh] overflow-y-auto">
            <DialogHeader>
              <DialogTitle>{studentName} Training Plan</DialogTitle>
            </DialogHeader>
            <ProposalView
              proposal={proposal}
              topicStates={topicCards}
              forceDiagnosisView={isDiagnosisOnlyView}
              hidePricing={trainingSessionsData?.operationalMode === "sandbox"}
              packageSessionsOverride={Number(trainingSessionsData?.monthlyQuota?.session_quota || 0) || undefined}
              plannedSessionsPerWeekOverride={trainingSessionsData?.monthlyQuota?.session_quota ? Math.ceil(Number(trainingSessionsData.monthlyQuota.session_quota) / 4) : undefined}
            />
          </DialogContent>
        </Dialog>
      )}

      <Dialog open={topicConditioningDialogOpen} onOpenChange={setTopicConditioningDialogOpen}>
        <DialogContent className="max-w-2xl max-h-[90vh] overflow-y-auto">
          <DialogHeader>
            <DialogTitle>Topic Conditioning in Response Integrity</DialogTitle>
          </DialogHeader>
          <div className="space-y-4 text-sm text-foreground/90 leading-relaxed">
            <div>
              <h3 className="font-semibold text-base mb-2">What it is</h3>
              <p>
                Topic Conditioning is how Response Integrity uses the student's real school topics to train a stable response under pressure.
              </p>
              <ul className="mt-3 space-y-2 ml-4 text-sm">
                <li className="flex gap-2">
                  <span className="text-muted-foreground">•</span>
                  <span>It is not random tutoring.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-muted-foreground">•</span>
                  <span>It is not extra practice.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-muted-foreground">•</span>
                  <span>It is not "covering work."</span>
                </li>
              </ul>
              <p className="mt-3">It is this:</p>
              <ul className="mt-3 space-y-2 ml-4">
                <li className="flex gap-2">
                  <span className="text-muted-foreground">1.</span>
                  <span>Take the topic the student is currently struggling with.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-muted-foreground">2.</span>
                  <span>Find where their response breaks inside that topic.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-muted-foreground">3.</span>
                  <span>Run the Response Integrity system until their response becomes stable.</span>
                </li>
                <li className="flex gap-2">
                  <span className="text-muted-foreground">4.</span>
                  <span>That first diagnosis happens in the intro session. Training starts after the entry phase has been identified.</span>
                </li>
              </ul>
              <p className="mt-3 font-medium">That is Topic Conditioning.</p>
            </div>

            <div>
              <h3 className="font-semibold text-base mb-2">The simplest way to understand it</h3>
              <p className="font-medium mb-2">A topic is the training area.</p>
              <p className="mb-2">Examples:</p>
              <ul className="space-y-1 ml-4 mb-3">
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Fractions</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Algebra</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Exponents</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Word problems</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Linear equations</span></li>
              </ul>
              <p className="font-medium mb-2">The OS is the conditioning process.</p>
              <p className="mb-2">The phases are:</p>
              <ul className="space-y-1 ml-4">
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Clarity</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Structured Execution</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Controlled Discomfort</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Time Pressure Stability</span></li>
              </ul>
              <p className="mt-3">So Topic Conditioning means: A school topic becomes the area where Response Integrity-OS trains the student's response.</p>
            </div>

            <div>
              <h3 className="font-semibold text-base mb-2">Why this matters</h3>
              <p className="mb-3">Most tutoring asks: "Does the student understand this topic?"</p>
              <p className="mb-3 font-medium">Response Integrity asks a harder and more useful question:</p>
              <p className="mb-3 text-primary font-semibold">"In this topic, where does the student break?"</p>
              <p className="mb-3">That changes everything.</p>
              <p className="mb-2">Because a student can:</p>
              <ul className="space-y-1 ml-4 mb-3">
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>understand some parts of a topic</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>still freeze in that topic</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>still guess in that topic</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>still rush in that topic</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>still collapse under time in that topic</span></li>
              </ul>
              <p className="mb-2">So the real issue is not just topic knowledge.</p>
              <p className="font-medium">The real issue is:</p>
              <p className="mb-3">How the student behaves inside that topic when difficulty appears.</p>
              <p className="font-medium mb-3">That is what Response Integrity conditions.</p>
              <p className="mb-2 font-medium">Response Integrity is not trying to:</p>
              <ul className="space-y-1 ml-4 mb-3">
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>teach as much content as possible in one session</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>move through the syllabus as fast as possible</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>finish topics for the sake of progress</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>impress parents with volume</span></li>
              </ul>
              <p className="font-medium mb-2">Response Integrity is doing something more precise.</p>
              <p className="font-medium mb-3">Response Integrity is asking:</p>
              <ul className="space-y-1 ml-4">
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Inside this topic, is the student clear?</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Can they execute?</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Can they stay stable when difficulty appears?</span></li>
                <li className="flex gap-2"><span className="text-muted-foreground">•</span> <span>Can they stay stable when time pressure appears?</span></li>
              </ul>
              <p className="mt-3">If not, the topic is not conditioned yet.</p>
            </div>

            <div>
              <h3 className="font-semibold text-base mb-2">The core structure</h3>
              <p className="mb-3">Topic Conditioning in Response Integrity works like this:</p>
              <ul className="space-y-2 ml-4 mb-3">
                <li className="flex gap-2">
                  <span className="font-medium min-w-20">Topic:</span>
                  <span>The exact school concept the student is facing now.</span>
                </li>
                <li className="flex gap-2">
                  <span className="font-medium min-w-20">Phase:</span>
                  <span>The point in the Response Integrity system where the student currently breaks in that topic.</span>
                </li>
                <li className="flex gap-2">
                  <span className="font-medium min-w-20">Stability:</span>
                  <span>How reliable the student's response is inside that topic.</span>
                </li>
              </ul>
              <p className="mb-3">Put together: Topic + Phase + Stability = Response Integrity conditioning map</p>
              <div className="rounded-lg border border-muted-foreground/20 p-3 bg-muted/10 overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b border-muted-foreground/20">
                      <th className="text-left py-2 px-2 font-semibold">Topic</th>
                      <th className="text-left py-2 px-2 font-semibold">Phase</th>
                      <th className="text-left py-2 px-2 font-semibold">Stability</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="border-b border-muted-foreground/10">
                      <td className="py-2 px-2">Algebraic expressions</td>
                      <td className="py-2 px-2">Structured Execution</td>
                      <td className="py-2 px-2">Low</td>
                    </tr>
                    <tr className="border-b border-muted-foreground/10">
                      <td className="py-2 px-2">Fractions</td>
                      <td className="py-2 px-2">Clarity</td>
                      <td className="py-2 px-2">Medium</td>
                    </tr>
                    <tr>
                      <td className="py-2 px-2">Exponents</td>
                      <td className="py-2 px-2">Time Pressure Stability</td>
                      <td className="py-2 px-2">High</td>
                    </tr>
                  </tbody>
                </table>
              </div>
              <p className="mt-3">This is elite because it is precise.</p>
              <p className="mt-2 mb-2">It does not say: "The student is weak" or "The student struggles with math."</p>
              <p>It says: In this specific topic, the student's response breaks here. That is useful.</p>
            </div>
          </div>
        </DialogContent>
      </Dialog>
    </div>
  );
}
