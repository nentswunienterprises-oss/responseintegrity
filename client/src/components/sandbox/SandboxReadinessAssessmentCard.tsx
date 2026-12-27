import { useEffect, useState } from "react";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card } from "@/components/ui/card";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { apiRequest } from "@/lib/queryClient";
import { getSandboxCoverageGuidance } from "@/lib/sandboxCoverageGuidance";
import { useToast } from "@/hooks/use-toast";

type CapabilityLayer = {
  layer: string;
  state: string;
  validOpportunityCount: number;
  minimumValidOpportunities: number;
  supportedCount?: number;
  breakdownCount?: number;
  recoveredAfterBreakdown?: boolean;
  prerequisiteSupported?: boolean;
  authoritative?: boolean;
};

export type CapabilityReadiness = {
  policyAvailable: boolean;
  bankKey?: string | null;
  bankVersion?: number | null;
  policyVersion?: number | null;
  policyStatus?: "candidate" | "approved";
  evidenceReady: boolean;
  practicalsReady: boolean;
  automaticTransition: false;
  nextStage: "practicals";
  earliestUnsupportedCapability: string | null;
  layers: CapabilityLayer[];
  breadthReady: boolean;
  longitudinalReady: boolean;
  reason: string;
  cleanWindow?: { qualified: boolean; completeCleanSessions: number; requiredCleanSessions: number | null; reason: string };
  exposure?: {
    distinctPhases: number;
    distinctSets: number;
    distinctRepPositions: number;
    completedSessions: number;
    stateChangeObserved: boolean;
    breakdownRecoveryObserved: boolean;
  };
  qualification?: {
    developmentCoverageReady: boolean;
    qualificationReady: boolean;
    sourceStatus?: "available" | "unavailable";
    prerequisiteRouteAvailability?: {
      status: "available" | "unavailable";
      bookedTrainingStudents: number;
      eligiblePhaseStudents: number;
      missingTimerStudents: number;
      rosterCapacity?: "established" | "uninitialized_student" | "additional_student_required" | "unavailable";
    };
    recoveryRouteAvailability?: {
      status: "available" | "unavailable";
      bookedTrainingStudents: number;
      eligibleRecoveryStudents: number;
      lessonsUntilNextAuthoredRoute: number | null;
    };
    qualifyingSessions: number;
    requiredSessions: number | null;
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
    coverageRequirements?: Array<{
      key: string;
      category: string;
      label: string;
      required: number;
      distinctCorrect: number;
      encountered: number;
      met: boolean;
    }>;
    reason: string;
  };
};

type SandboxCoverageReviewPayload = {
  qualification: NonNullable<CapabilityReadiness["qualification"]>;
};

type SandboxReadinessPayload = {
  tutorId: string;
  tutorAssignmentId: string;
  mode: string;
  capabilityReadiness: CapabilityReadiness;
  latestAssessment: {
    decision: "passed" | "remediation_required";
    evidenceNote: string;
    assessedAt: string;
    assessedByUserId: string;
  } | null;
  gate: {
    readyForPracticals: boolean;
    blockers: string[];
    preparationBlockers: string[];
    systemPracticalsReady: boolean;
    tdApproved: boolean;
    nextStage: "practicals";
    automaticTransition: false;
  };
};

type DiagnosisDossierObservation = {
  dimensionId: string;
  dimensionLabel: string;
  behaviorId: string;
  behaviorLabel: string;
};
type DiagnosisDossierProbe = {
  sequenceNumber: number;
  probeId: string;
  phase?: string | null;
  studentBehavior?: string | null;
  narrativePreserved: boolean;
  bankVersion?: number | null;
  behaviorModelVersion?: number | null;
  truthPresent: boolean;
  recordedObservations: DiagnosisDossierObservation[];
  expectedObservations: DiagnosisDossierObservation[] | null;
  comparisons: Array<{
    dimensionId: string;
    dimensionLabel: string;
    recorded: DiagnosisDossierObservation | null;
    expected: DiagnosisDossierObservation | null;
    matched: boolean;
  }>;
  recordedSupportEvent?: string | null;
  expectedSupportEvent?: string | null;
  supportEventMatched?: boolean | null;
  conditionConformed?: boolean | null;
  observationExact?: boolean | null;
  matchingObservations?: number | null;
  totalObservations: number;
  completedAt?: string | null;
};
type DiagnosisDossierRun = {
  id: string;
  studentId: string;
  topic: string;
  startingPhase: string;
  sessionContext: string;
  sessionContainer?: string | null;
  activityKind?: string | null;
  scheduledSessionId?: string | null;
  scheduledSessionType?: string | null;
  scheduledTime?: string | null;
  completedAt?: string | null;
  placementPhase?: string | null;
  confidence?: string | null;
  stability?: string | null;
  reason?: string | null;
  probes: DiagnosisDossierProbe[];
};

type SandboxDossier = {
  students: Array<{id:string;name?:string|null}>;
  diagnosisRuns: DiagnosisDossierRun[];
  reps: Array<{id:string; trajectoryId:string; studentId:string; studentName?:string|null; sessionNumber:number; phase:string; setId:string; repNumber:number;
    studentBehavior:string; observationExact:boolean|null; evidenceExact:boolean|null;
    conditionKept:boolean|null; intervention?:string|null; expectedIntervention?:string|null; truthPresent:boolean; comparisons:Array<{
      fieldKey:string; recorded:{optionId:string;label?:string|null;evidenceStatus?:string}|null;
      expected:{optionId:string;label?:string|null;evidenceStatus?:string}|null; matched:boolean;
    }> }>;
  sessions:Array<{id:string;trajectoryId:string;studentId:string;studentName?:string|null;sessionNumber:number;phase:string;topicKey?:string|null;completedAt?:string|null;
    stateChangeObserved?:boolean|null;authorityAligned:boolean;stateTrackAligned:boolean;truthPresent:boolean;
    specialistAuthority:any;canonicalAuthority:any}>;
};

const CAPABILITY_LABELS: Record<string, string> = {
  condition_integrity: "Condition Integrity",
  observation_integrity: "Observation Integrity",
  evidence_integrity: "Evidence Integrity",
  authority_integrity: "Authority Integrity",
  continuity_integrity: "Continuity Integrity",
};

function humanize(value: string | null | undefined) {
  return String(value || "unresolved")
    .replace(/[._]/g, " ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function formatReadinessReason(value: string | null | undefined) {
  return String(value || "Readiness is still developing.").replace(/\b[a-z]+(?:_[a-z]+)+\b/g, (token) => humanize(token));
}

function formatIntervention(value: string | null | undefined) {
  if (!value || value === "none") return "No intervention";
  return humanize(value);
}

function repEvidenceAligned(rep: {
  truthPresent: boolean;
  observationExact: boolean | null;
  evidenceExact: boolean | null;
  conditionKept: boolean | null;
}) {
  return rep.truthPresent && rep.observationExact === true && rep.evidenceExact === true && rep.conditionKept === true;
}

function formatOptionId(value: string) {
  const optionMatch = value.match(/(?:^|\.)Option\.(\d+)$/i);
  return optionMatch ? `Option ${optionMatch[1]}` : humanize(value);
}

function formatRecordedValue(value: string) {
  const [rawValue, ...statusParts] = value.split(" · ");
  const optionMatch = rawValue.match(/(?:^|\.)Option[. ](\d+)$/i);
  const readableValue = optionMatch ? `Option ${optionMatch[1]}` : humanize(rawValue);
  return [readableValue, ...statusParts.map((part) => humanize(part))].join(" · ");
}

function formatEvidenceValue(value: unknown): string {
  if (value == null || value === "") return "Not recorded";
  if (typeof value === "object" && !Array.isArray(value)) {
    const record = value as Record<string, unknown>;
    if (record.optionId || record.label || record.evidenceStatus) {
      return [record.label ? String(record.label) : record.optionId ? formatOptionId(String(record.optionId)) : null, record.evidenceStatus ? humanize(String(record.evidenceStatus)) : null]
        .filter(Boolean)
        .join(" · ");
    }
    return Object.entries(record)
      .map(([key, entry]) => humanize(key) + ": " + formatEvidenceValue(entry))
      .join(" · ");
  }
  if (Array.isArray(value)) return value.map((entry) => formatEvidenceValue(entry)).join(", ");
  return formatRecordedValue(String(value));
}

function formatDossierTimestamp(value?: string | null) {
  if (!value) return "Time not recorded";
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? "Time not recorded" : date.toLocaleString();
}

function authorityParts(value: unknown) {
  const labelMap: Record<string, string> = {
    Route: "Next step",
    Reason: "Why",
    "Next Phase": "Phase",
    "Next Stability": "Stability",
    "Transition Reason": "Change",
  };
  return formatEvidenceValue(value)
    .split(" · ")
    .map((part) => {
      const separator = part.indexOf(":");
      const rawLabel = separator > 0 ? part.slice(0, separator).trim() : "Decision";
      return separator > 0
        ? { label: labelMap[rawLabel] || rawLabel, value: part.slice(separator + 1).trim() }
        : { label: "Decision", value: part.trim() };
    })
    .filter((part) => part.value && part.value.toLowerCase() !== "not recorded");
}

export function SandboxReadinessAssessmentCard({
  tutorId,
  tutorName,
  operationalMode,
  apiBasePath = "/api/td",
  readOnly = false,
  initialReadiness,
  initialLatestAssessment,
}: {
  tutorId: string;
  tutorName: string;
  operationalMode?: string | null;
  apiBasePath?: "/api/td" | "/api/coo";
  readOnly?: boolean;
  initialReadiness?: CapabilityReadiness;
  initialLatestAssessment?: SandboxReadinessPayload["latestAssessment"];
}) {
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [decision, setDecision] = useState<"passed" | "remediation_required">(
    "remediation_required",
  );
  const [evidenceNote, setEvidenceNote] = useState("");
  const isSandbox = String(operationalMode || "").toLowerCase() === "sandbox";
  const queryKey = [apiBasePath, "tutors", tutorId, "sandbox-readiness"];

  const { data, isLoading } = useQuery<SandboxReadinessPayload>({
    queryKey,
    queryFn: async () => {
      const response = await apiRequest(
        "GET",
        `${apiBasePath}/tutors/${tutorId}/sandbox-readiness`,
      );
      return response.json();
    },
    enabled: !!tutorId && isSandbox && !initialReadiness,
    refetchOnWindowFocus: true,
  });

  useEffect(() => {
    if (!data?.latestAssessment) return;
    setDecision(data.latestAssessment.decision);
    setEvidenceNote(data.latestAssessment.evidenceNote || "");
  }, [data?.latestAssessment]);

  const mutation = useMutation({
    mutationFn: async () => {
      const response = await apiRequest(
        "POST",
        `${apiBasePath}/tutors/${tutorId}/sandbox-readiness-assessment`,
        {
          decision,
          evidenceNote,
        },
      );
      return response.json();
    },
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey }),
        queryClient.invalidateQueries({ queryKey: [`${apiBasePath}/pod-overview`] }),
      ]);
      toast({
        title:
          decision === "passed"
            ? "Practicals readiness approved"
            : "Sandbox remediation recorded",
        description:
          decision === "passed"
            ? `${tutorName} is approved for Practicals entry. Sandbox lifecycle permission remains in place until the governed stage transition is executed.`
            : `${tutorName} remains in Sandbox while the identified capability gap is recovered.`,
      });
    },
    onError: (error: any) =>
      toast({
        title: "Readiness decision blocked",
        description:
          error?.message || "Failed to record the Sandbox readiness assessment.",
        variant: "destructive",
      }),
  });

  const { data: cooCoverage, isLoading: cooCoverageLoading, isError: cooCoverageError } =
    useQuery<SandboxCoverageReviewPayload>({
      queryKey: [apiBasePath, "tutors", tutorId, "sandbox-qualification-review"],
      queryFn: async () => {
        const response = await apiRequest(
          "GET",
          `${apiBasePath}/tutors/${encodeURIComponent(tutorId)}/sandbox-qualification-review`,
        );
        return response.json();
      },
      enabled: !!tutorId && isSandbox && readOnly,
      staleTime: 0,
      refetchOnWindowFocus: true,
    });

  const [showCoverage, setShowCoverage] = useState(false);
  const [showDossier, setShowDossier] = useState(false);
  const { data: dossier, isFetching: dossierLoading, isError: dossierError } = useQuery<SandboxDossier>({
    queryKey: [apiBasePath, "tutors", tutorId, "sandbox-evidence-dossier"],
    enabled: !!tutorId && showDossier && isSandbox && !readOnly,
    gcTime: 0,
    staleTime: 0,
    networkMode: "always",
    queryFn: async () => {
      const response = await apiRequest("GET", `${apiBasePath}/tutors/${encodeURIComponent(tutorId)}/sandbox-evidence-dossier`);
      return response.json();
    },
  });

  if (!isSandbox) return null;

  const readiness = initialReadiness || data?.capabilityReadiness;
  const latestAssessment = data?.latestAssessment || initialLatestAssessment || null;
  const latestDecision = latestAssessment?.decision || null;
  const canOpenPracticals =
    readiness?.practicalsReady === true &&
    (data?.gate.preparationBlockers?.length || 0) === 0 &&
    !!evidenceNote.trim();
  const qualification = readOnly ? cooCoverage?.qualification : readiness?.qualification;
  const graduationPhases = [
    "Clarity",
    "Structured Execution",
    "Controlled Discomfort",
    "Time Pressure Stability",
  ];

  return (
    <Card className="border-sky-500/25 bg-sky-500/5 p-4 sm:p-5">
      <div className="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <p className="text-[11px] font-semibold uppercase tracking-[0.1em] text-sky-700 dark:text-sky-300">
            Sandbox Specialist Evaluation
          </p>
          <h3 className="mt-1 text-lg font-semibold text-foreground">
            {readOnly ? "Sandbox Development Record" : "TD Readiness Review"}
          </h3>
          <p className="mt-1 max-w-3xl text-sm text-muted-foreground">
            The Sandbox engine builds Specialist capability truth continuously.
            {readOnly
              ? " This is a read-only view of the same committed evidence and readiness state available to the TD."
              : " The TD reviews that evidence, records remediation where needed, and approves Practicals readiness only when the system is ready."}
          </p>
          {readiness?.bankKey && readiness?.bankVersion && readiness?.policyVersion ? (
            <p className="mt-2 text-xs text-muted-foreground">
              Evidence lineage: Sandbox bank v{readiness.bankVersion}, capability policy v{readiness.policyVersion} ({readiness.policyStatus || "unapproved"}). TD sign-off applies only to these exact versions.
            </p>
          ) : null}
        </div>
        <div className="flex flex-wrap gap-2">
          <Badge variant={readiness?.practicalsReady ? "default" : "outline"}>
            {readiness?.practicalsReady ? "System ready" : "Developing"}
          </Badge>
          {latestDecision ? (
            <Badge
              variant={
                latestDecision === "passed" ? "default" : "destructive"
              }
            >
              {latestDecision === "passed"
                ? "TD signed off"
                : "Remediation active"}
            </Badge>
          ) : (
            <Badge variant="outline">TD review pending</Badge>
          )}
        </div>
      </div>

      {isLoading ? (
        <p className="mt-4 text-sm text-muted-foreground">
          Loading Sandbox capability evidence...
        </p>
      ) : (
        <div className="mt-5 space-y-5">
          <div className="rounded-lg border bg-background p-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Development coverage</p>
                <p className="text-xs text-muted-foreground">Inspect the required operating modes, preparation contexts and response situations.</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setShowCoverage(true)}>
                Inspect coverage
              </Button>
            </div>
          </div>

          {qualification ? (
            <div className="rounded-lg border border-sky-500/25 bg-sky-500/10 p-3 space-y-3">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">Sandbox graduation gate</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    Development coverage unlocks the remaining Deep Dives. After those and RI-OS Retention/Application, the separate protected eight-session graduation run is the final gate.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <Badge variant={qualification.qualificationReady ? "default" : qualification.sourceStatus === "unavailable" ? "destructive" : "outline"}>
                    {qualification.qualificationReady
                      ? "Ready for TD review"
                      : qualification.sourceStatus === "unavailable"
                      ? "Evidence unavailable"
                      : "Final stage follows post-Sandbox gates"}
                  </Badge>
                </div>
              </div>
              <div className="grid gap-2 sm:grid-cols-2">
                <div className="rounded-md border bg-background px-3 py-2 text-sm">
                  <p className="text-xs text-muted-foreground">Development coverage</p>
                  <p className="mt-1 font-medium">
                    {qualification.developmentCoverageReady ? "Established" : "Developing"}
                  </p>
                </div>
                <div className="rounded-md border bg-background px-3 py-2 text-sm">
                  <p className="text-xs text-muted-foreground">Zero-divergence graduation run</p>
                  <p className="mt-1 font-medium">
                    {qualification.qualificationReady
                      ? `${qualification.qualifyingSessions}/${qualification.requiredSessions ?? "—"} clean sessions complete`
                      : qualification.sourceStatus === "unavailable"
                        ? "Evidence unavailable; do not treat missing counters as Specialist failure"
                        : "Final gate follows remaining Deep Dives and RI-OS Retention/Application"}
                  </p>
                </div>
              </div>
              {qualification.coverageCategories?.length ? (
                <div className="rounded-md border bg-background p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Development coverage</p>
                    <Badge variant={qualification.developmentCoverageReady ? "default" : "outline"}>
                      {qualification.sourceStatus === "unavailable" ? "Evidence unavailable" : qualification.developmentCoverageReady ? "Established" : "Required to unlock Deep Dives"}
                    </Badge>
                  </div>
                  <div className="grid gap-2 sm:grid-cols-3">
                    {qualification.coverageCategories.map((category) => (
                      <div key={category.key} className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
                        <p className="font-medium">{category.label}</p>
                        <p className="mt-1 text-muted-foreground">
                          {category.completedOpportunities}/{category.requiredOpportunities} opportunities · {category.met}/{category.required} requirements
                        </p>
                      </div>
                    ))}
                  </div>
                  <p className="text-xs text-muted-foreground">
                    The protected graduation counters open only after every coverage category is established.
                  </p>
                </div>
              ) : null}
              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                {graduationPhases.map((phase) => {
                  const count = qualification.phaseCounts?.[phase] || 0;
                  const minimum = qualification.phaseMinimums?.[phase] || 2;
                  return (
                    <div key={phase} className="rounded-md border bg-background px-3 py-2 text-xs">
                      <p className="font-medium">{phase}</p>
                      <p className="mt-1 text-muted-foreground">
                        {qualification.qualificationReady ? `${count}/${minimum} complete` : `${minimum} required at final gate`}
                      </p>
                    </div>
                  );
                })}
              </div>
              <p className="text-xs text-muted-foreground">
                {formatReadinessReason(qualification.reason)}
              </p>
            </div>
          ) : null}

          <Dialog open={showCoverage} onOpenChange={setShowCoverage}>
            <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-4xl">
              <DialogHeader>
                <DialogTitle>Development coverage</DialogTitle>
                <DialogDescription>
                  These named opportunities establish Sandbox development coverage and unlock the remaining Deep Dives. They are separate from the protected eight-session final graduation run.
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-4">
                {readOnly && cooCoverageLoading ? (
                  <p className="text-sm text-muted-foreground">Loading persisted coverage evidence...</p>
                ) : null}
                {readOnly && cooCoverageError ? (
                  <p className="text-sm text-destructive">Coverage evidence is unavailable. Counts are withheld.</p>
                ) : null}
                {(!readOnly || cooCoverage) ? <>
                {["Operating modes", "Preparation contexts", "Response situations"].map((category) => (
                  <section key={category} className="rounded-md border p-3">
                    <h3 className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">{category}</h3>
                    <div className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                      {(qualification?.coverageRequirements || [])
                        .filter((requirement) => requirement.category === category)
                        .map((requirement) => {
                          const guidance = getSandboxCoverageGuidance(requirement.key, requirement.category, requirement.label);
                          const routes = requirement.key === "situation:prerequisite" && !requirement.met ? qualification?.prerequisiteRouteAvailability : undefined;
                          const recoveryRoutes = requirement.key === "situation:recovery" && !requirement.met ? qualification?.recoveryRouteAvailability : undefined;
                          return (
                            <div key={requirement.key} className="rounded-md border bg-muted/20 px-3 py-2 text-xs">
                              <div className="flex items-center justify-between gap-2">
                                <p className="font-medium">{requirement.label}</p>
                                <Badge variant={requirement.met ? "default" : "outline"}>
                                  {requirement.met ? "Complete" : "Needed"}
                                </Badge>
                              </div>
                              <p className="mt-1 text-muted-foreground">
                                {requirement.distinctCorrect}/{requirement.required} valid opportunities
                              </p>
                              {requirement.encountered > requirement.distinctCorrect ? (
                                <p className="mt-1 text-muted-foreground">
                                  {requirement.encountered} encountered · {requirement.distinctCorrect} valid
                                </p>
                              ) : null}
                              <div className="mt-3 space-y-2 border-t pt-2">
                                {routes ? <p role="status"><span className="font-semibold">Training route availability:</span>{" "}
                                  {routes.status === "unavailable" ? "Unable to verify routes; investigate source access."
                                    : `${routes.eligiblePhaseStudents} of ${routes.bookedTrainingStudents} booked trajectories have an eligible Training phase and required timer. ${routes.missingTimerStudents} missing timer. This does not predict a prerequisite check.`}
                                </p> : null}
                                {routes?.rosterCapacity === "additional_student_required" ? <p><span className="font-semibold">Roster capacity:</span> Existing students lack developmental diversity. COO: provision one fresh Sandbox account through the governed fresh-account action. TD: request this correction; do not alter existing student evidence.</p>
                                  : routes?.rosterCapacity === "uninitialized_student" ? <p><span className="font-semibold">Roster capacity:</span> An assigned synthetic student has not initialized V4 development. Complete its normal onboarding and Diagnosis before requesting another account.</p>
                                  : routes?.rosterCapacity === "unavailable" ? <p><span className="font-semibold">Roster capacity:</span> Unable to verify roster capacity; investigate source access.</p> : null}
                                {recoveryRoutes ? <p role="status"><span className="font-semibold">Recovery route availability:</span>{" "}
                                  {recoveryRoutes.status === "unavailable" ? "Unable to verify assigned routes; investigate source access."
                                    : recoveryRoutes.eligibleRecoveryStudents > 0 ? `${recoveryRoutes.eligibleRecoveryStudents} booked student(s) have an eligible authored Recovery lesson. Follow the assigned lesson; only validated saved evidence counts.`
                                      : recoveryRoutes.lessonsUntilNextAuthoredRoute != null ? `No route is eligible in the current lesson. The nearest booked authored route is scheduled after ${recoveryRoutes.lessonsUntilNextAuthoredRoute} completed lesson(s); do not induce a breakdown.`
                                        : recoveryRoutes.bookedTrainingStudents === 0 ? "No active booked Training route is available; investigate assignment and booking availability."
                                          : "No currently booked student has an authored Recovery route; ask the TD to review route allocation. Do not repeat generic sessions."}
                                </p> : null}
                                <p><span className="font-semibold">What to do:</span> {guidance.whatToDo}</p>
                                <p className="text-muted-foreground"><span className="font-semibold text-foreground">What counts:</span> {guidance.whatCounts}</p>
                              </div>
                            </div>
                          );
                        })}
                    </div>
                  </section>
                ))}
                <p className="rounded-md border border-sky-500/25 bg-sky-500/10 p-3 text-xs text-muted-foreground">
                  A single opportunity may contribute to more than one requirement. Earlier development evidence is retained, but it does not become graduation-run evidence retroactively.
                </p>
                </> : null}
              </div>
            </DialogContent>
          </Dialog>

          {!readOnly ? <div className="rounded-lg border bg-background p-3 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <p className="text-sm font-semibold">Sandbox evidence</p>
                <p className="text-xs text-muted-foreground">Compare the Specialist’s decisions with the expected decisions and resulting state.</p>
              </div>
              <Button variant="outline" size="sm" onClick={() => setShowDossier(value => !value)}>
                {showDossier ? "Hide evidence" : "Inspect evidence"}
              </Button>
            </div>
            {showDossier && dossierLoading ? <p className="text-sm">Loading committed Sandbox evidence...</p> : null}
            {showDossier && dossierError ? <p className="text-sm text-destructive">Evidence unavailable; readiness must not be inferred.</p> : null}
            {showDossier && !dossierLoading && !dossierError && dossier ? (
              <div className="space-y-4 max-h-[700px] overflow-y-auto">
                <div className="rounded-lg border bg-muted/20 px-3 py-3 text-xs text-muted-foreground">
                  Completed sessions are shown together for each student. Training sessions contain set and rep dossiers; diagnosis sessions contain probe dossiers.
                </div>
                <section className="space-y-3">
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Assigned students</p>
                    <Badge variant="outline">{dossier.students.length} students · {dossier.sessions.length + new Set(dossier.diagnosisRuns.map((run) => `${run.studentId}:${run.scheduledSessionId || `unlinked:${run.id}`}`)).size} sessions · {dossier.reps.length} reps · {dossier.diagnosisRuns.length} diagnoses</Badge>
                  </div>
                  {(() => {
                    const byId = new Map<string, any>(
                      dossier.students.map((student) => [
                        student.id,
                        { studentId: student.id, studentName: student.name },
                      ]),
                    );
                    dossier.sessions.forEach((session) => {
                      const existing = byId.get(session.studentId);
                      byId.set(session.studentId, {
                        ...existing,
                        ...session,
                        studentName: session.studentName || existing?.studentName || null,
                      });
                    });
                    return Array.from(byId.values());
                  })()
                    .sort((a, b) => String(a.studentName || a.studentId).localeCompare(String(b.studentName || b.studentId)))
                    .map((student) => {
                      const studentSessions = dossier.sessions
                        .filter((session) => session.studentId === student.studentId)
                        .sort((a, b) => (b.completedAt || "").localeCompare(a.completedAt || ""));
                      const studentReps = dossier.reps.filter((rep) => rep.studentId === student.studentId);
                      const studentDiagnosisRuns = dossier.diagnosisRuns.filter((run) => run.studentId === student.studentId);
                      return (
                        <details key={student.studentId} className="rounded-lg border bg-background p-3">
                          <summary className="cursor-pointer list-none">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <span className="text-sm font-semibold">{student.studentName || humanize(student.studentId)}</span>
                              <span className="text-xs text-muted-foreground">{studentSessions.length + new Set(studentDiagnosisRuns.map((run) => run.scheduledSessionId || `unlinked:${run.id}`)).size} sessions · {studentReps.length} reps</span>
                            </div>
                          </summary>
                          <div className="mt-3 space-y-3 border-t pt-3">
                            {(() => {
                              const diagnosisGroups = new Map<string, {
                                id: string;
                                scheduledTime?: string | null;
                                runs: DiagnosisDossierRun[];
                              }>();
                              studentDiagnosisRuns.forEach((run) => {
                                const key = run.scheduledSessionId || `unlinked:${run.id}`;
                                const group = diagnosisGroups.get(key) || {
                                  id: key,
                                  scheduledTime: run.scheduledTime,
                                  runs: [],
                                };
                                group.runs.push(run);
                                diagnosisGroups.set(key, group);
                              });
                              const timeline = [
                                ...studentSessions.map((session) => ({
                                  kind: "training" as const,
                                  id: `training:${session.id}`,
                                  occurredAt: session.completedAt || "",
                                  phase: session.phase,
                                  session,
                                })),
                                ...Array.from(diagnosisGroups.values()).map((group) => ({
                                  kind: "diagnosis" as const,
                                  id: `diagnosis:${group.id}`,
                                  occurredAt: group.scheduledTime || group.runs[0]?.completedAt || "",
                                  phase: group.runs[0]?.startingPhase || "Phase unavailable",
                                  group,
                                })),
                              ]
                                .sort((a, b) =>
                                  String(a.occurredAt).localeCompare(String(b.occurredAt)) ||
                                  a.id.localeCompare(b.id),
                                )
                                .map((entry, index) => ({ ...entry, sessionNumber: index + 1 }))
                                .reverse();

                              return timeline.length ? timeline.map((entry) => {
                                if (entry.kind === "diagnosis") {
                                  const group = entry.group;
                                  return (
                                    <details key={entry.id} className="rounded-lg border bg-muted/10 p-3">
                                      <summary className="cursor-pointer list-none">
                                        <div className="flex flex-wrap items-center justify-between gap-2">
                                          <span className="text-sm font-medium">
                                            {`Session ${entry.sessionNumber} · ${Array.from(new Set(group.runs.map((run) => run.topic).filter(Boolean))).map(humanize).join(", ") || "Topic unavailable"} · ${humanize(entry.phase)} · Diagnosis`}
                                          </span>
                                          <Badge variant="outline">
                                            {group.runs.length} {group.runs.length === 1 ? "diagnosis dossier" : "diagnosis dossiers"}
                                          </Badge>
                                        </div>
                                      </summary>
                                      <div className="mt-3 space-y-3 border-t pt-3">
                                        {group.runs.map((run) => (
                                          <details key={run.id} className="rounded-md border bg-background p-3">
                                            <summary className="cursor-pointer list-none">
                                              <div className="flex flex-wrap items-center justify-between gap-2">
                                                <span className="text-sm font-semibold">{run.topic} · Diagnosis dossier</span>
                                                <div className="flex flex-wrap gap-1.5">
                                                  <Badge variant="outline">{run.placementPhase || "Placement unavailable"}</Badge>
                                                  <Badge variant={run.confidence === "strong" ? "default" : "secondary"}>{humanize(run.confidence || "confidence unavailable")}</Badge>
                                                  <Badge variant="outline">{humanize(run.stability || "stability unavailable")} stability</Badge>
                                                </div>
                                              </div>
                                            </summary>
                                            <div className="mt-3 space-y-3 border-t pt-3 text-xs">
                                              <p className="text-muted-foreground">
                                                {humanize(run.activityKind || run.sessionContext)} · Starting signal: {run.startingPhase} · Completed {formatDossierTimestamp(run.completedAt)}
                                              </p>
                                              {run.reason ? <p className="rounded-md bg-muted/30 p-2 text-muted-foreground">{run.reason}</p> : null}
                                              {run.probes.map((probe) => (
                                                <details key={`${run.id}-${probe.sequenceNumber}`} className="rounded-md border bg-muted/10 p-3">
                                                  <summary className="cursor-pointer list-none">
                                                    <div className="flex flex-wrap items-center justify-between gap-2">
                                                      <span className="font-semibold">Probe {probe.sequenceNumber} · {humanize(probe.probeId)}</span>
                                                      {probe.truthPresent ? (
                                                        <Badge variant={probe.observationExact === true ? "default" : "destructive"}>
                                                          {probe.matchingObservations ?? 0}/{probe.totalObservations} observations match
                                                        </Badge>
                                                      ) : <Badge variant="outline">Canonical comparison unavailable</Badge>}
                                                    </div>
                                                  </summary>
                                                  <div className="mt-3 space-y-3 border-t pt-3">
                                                    <div className="rounded-md border bg-background p-3">
                                                      <p className="font-semibold text-foreground">Original simulated student behaviour</p>
                                                      {probe.narrativePreserved ? (
                                                        <p className="mt-2 whitespace-pre-wrap text-sm leading-relaxed text-muted-foreground">{probe.studentBehavior}</p>
                                                      ) : (
                                                        <p className="mt-2 text-muted-foreground">The original simulated student narrative was not preserved for this probe. No replacement narrative has been generated.</p>
                                                      )}
                                                    </div>
                                                    <div className="grid gap-3 md:grid-cols-2">
                                                      <div className="rounded-md border bg-background p-3">
                                                        <p className="font-semibold text-foreground">Specialist recorded</p>
                                                        <div className="mt-2 space-y-2">
                                                          {probe.recordedObservations.map((observation) => (
                                                            <div key={observation.dimensionId} className="text-muted-foreground">
                                                              <p className="font-medium text-foreground">{observation.dimensionLabel}</p>
                                                              <p>{observation.behaviorLabel}</p>
                                                            </div>
                                                          ))}
                                                          <div className="border-t pt-2">
                                                            <p className="text-muted-foreground">Support event: {humanize(probe.recordedSupportEvent || "not recorded")}</p>
                                                          </div>
                                                        </div>
                                                      </div>
                                                      <div className="rounded-md border bg-background p-3">
                                                        <p className="font-semibold text-foreground">RI expected</p>
                                                        {probe.expectedObservations ? (
                                                          <div className="mt-2 space-y-2">
                                                            {probe.expectedObservations.map((observation) => (
                                                              <div key={observation.dimensionId} className="text-muted-foreground">
                                                                <p className="font-medium text-foreground">{observation.dimensionLabel}</p>
                                                                <p>{observation.behaviorLabel}</p>
                                                              </div>
                                                            ))}
                                                            <div className="flex items-center justify-between gap-2 border-t pt-2">
                                                              <p className="text-muted-foreground">Support event: {humanize(probe.expectedSupportEvent || "not recorded")}</p>
                                                              {probe.supportEventMatched == null ? null : <Badge variant={probe.supportEventMatched ? "default" : "destructive"}>{probe.supportEventMatched ? "Aligned" : "Diverged"}</Badge>}
                                                            </div>
                                                          </div>
                                                        ) : <p className="mt-2 text-muted-foreground">Private canonical evidence is not available for this probe.</p>}
                                                      </div>
                                                    </div>
                                                    {probe.truthPresent ? (
                                                      <div className="space-y-2">
                                                        <p className="font-semibold text-foreground">Observation comparison</p>
                                                        {probe.comparisons.map((comparison) => (
                                                          <div key={comparison.dimensionId} className="rounded-md border bg-background p-3">
                                                            <div className="flex items-center justify-between gap-2">
                                                              <p className="font-medium text-foreground">{comparison.dimensionLabel}</p>
                                                              <Badge variant={comparison.matched ? "default" : "destructive"}>{comparison.matched ? "Aligned" : "Diverged"}</Badge>
                                                            </div>
                                                            <div className="mt-2 grid gap-2 md:grid-cols-2">
                                                              <p className="text-muted-foreground"><span className="font-medium text-foreground">Specialist:</span> {comparison.recorded?.behaviorLabel || "Not recorded"}</p>
                                                              <p className="text-muted-foreground"><span className="font-medium text-foreground">RI expected:</span> {comparison.expected?.behaviorLabel || "Not recorded"}</p>
                                                            </div>
                                                          </div>
                                                        ))}
                                                        <p className="text-muted-foreground">Condition conformed: {probe.conditionConformed == null ? "Not recorded" : probe.conditionConformed ? "Yes" : "No"} · Observation exact: {probe.observationExact == null ? "Not recorded" : probe.observationExact ? "Yes" : "No"}</p>
                                                      </div>
                                                    ) : null}
                                                  </div>
                                                </details>
                                              ))}
                                              {!run.probes.length ? <p className="text-muted-foreground">No persisted probe history is available for this run.</p> : null}
                                            </div>
                                          </details>
                                        ))}
                                      </div>
                                    </details>
                                  );
                                }

                                const session = entry.session;
                                const sessionReps = dossier.reps
                                  .filter((rep) => rep.studentId === session.studentId && rep.trajectoryId === session.trajectoryId && rep.sessionNumber === session.sessionNumber)
                                  .sort((a, b) => a.repNumber - b.repNumber);
                                const setIds = Array.from(new Set(sessionReps.map((rep) => rep.setId)));
                                return (
                                  <details key={entry.id} className="rounded-lg border bg-muted/10 p-3">
                                    <summary className="cursor-pointer list-none text-sm font-medium">
                                      <div className="flex flex-wrap items-center justify-between gap-2">
                                        <span>{`Session ${entry.sessionNumber} · ${humanize(session.topicKey || "Topic unavailable")} · ${humanize(session.phase)} · Training`}</span>
                                        <Badge variant={session.authorityAligned && session.stateTrackAligned ? "default" : "destructive"}>{session.authorityAligned && session.stateTrackAligned ? "Evidence aligned" : "Review required"}</Badge>
                                      </div>
                                    </summary>
                                    <div className="mt-3 space-y-3 border-t pt-3 text-xs">
                                      <p className="text-muted-foreground">Completed {formatDossierTimestamp(session.completedAt)} · Decision: {session.authorityAligned ? "Aligned" : "Needs review"} · State: {session.stateTrackAligned ? "Aligned" : "Diverged"} · State change observed: {session.stateChangeObserved == null ? "Not recorded" : session.stateChangeObserved ? "Yes" : "No"}</p>
                                      <div className="grid gap-3 md:grid-cols-2">
                                        {[{ title: "Recorded decision", value: session.specialistAuthority }, { title: "Expected decision", value: session.canonicalAuthority }].map((decision) => (
                                          <div key={decision.title} className="rounded-md border bg-muted/20 p-3">
                                            <p className="font-semibold text-foreground">{decision.title}</p>
                                            <dl className="mt-2 space-y-1.5">
                                              {authorityParts(decision.value).map((part) => (
                                                <div key={`${decision.title}-${part.label}`} className="grid grid-cols-[auto_1fr] gap-2 text-xs">
                                                  <dt className="font-medium text-muted-foreground">{part.label}</dt>
                                                  <dd className="text-foreground">{part.value}</dd>
                                                </div>
                                              ))}
                                            </dl>
                                          </div>
                                        ))}
                                      </div>
                                      <div className="space-y-2">
                                        <p className="text-xs font-semibold uppercase tracking-[0.08em] text-muted-foreground">Sets</p>
                                        {setIds.map((setId, setIndex) => {
                                          const setReps = sessionReps.filter((rep) => rep.setId === setId);
                                          return (
                                            <details key={setId} className="rounded-md border bg-background p-3">
                                              <summary className="cursor-pointer list-none font-medium">Set {setIndex + 1} · {setReps.length} reps</summary>
                                              <div className="mt-3 space-y-2">
                                                {setReps.map((rep) => {
                                                  const aligned = repEvidenceAligned(rep);
                                                  return (
                                                    <details key={rep.id} className="rounded-md border bg-muted/10 p-3">
                                                      <summary className="cursor-pointer list-none">
                                                        <div className="flex items-center justify-between gap-2">
                                                          <span>Rep {rep.repNumber}</span>
                                                          <Badge variant={aligned ? "default" : "destructive"}>{aligned ? "Evidence aligned" : "Review required"}</Badge>
                                                        </div>
                                                      </summary>
                                                      <div className="mt-3 space-y-3 border-t pt-3">
                                                        <p><span className="font-semibold text-foreground">Student behaviour:</span> <span className="text-muted-foreground">{rep.studentBehavior}</span></p>
                                                        <p className="text-muted-foreground">Condition preserved: {rep.conditionKept == null ? "Not recorded" : rep.conditionKept ? "Yes" : "No"} · Canonical evidence: {rep.truthPresent ? "Available" : "Unavailable"}</p>
                                                        <div className="rounded-md border bg-muted/20 p-3">
                                                          <div className="flex items-center justify-between gap-2">
                                                            <p className="font-semibold text-foreground">Condition Integrity</p>
                                                            <Badge variant={!rep.truthPresent ? "outline" : rep.conditionKept === true ? "default" : "destructive"}>{!rep.truthPresent ? "Review required" : rep.conditionKept === true ? "Aligned" : "Diverged"}</Badge>
                                                          </div>
                                                          <div className="mt-2 grid gap-2 md:grid-cols-2">
                                                            <p className="text-muted-foreground"><span className="font-medium text-foreground">Recorded:</span> {formatIntervention(rep.intervention)}</p>
                                                            <p className="text-muted-foreground"><span className="font-medium text-foreground">Expected:</span> {formatIntervention(rep.expectedIntervention)}</p>
                                                          </div>
                                                        </div>
                                                        {rep.comparisons.map((comparison) => (
                                                          <div key={comparison.fieldKey} className="rounded-md border bg-muted/20 p-3">
                                                            <div className="flex items-center justify-between gap-2">
                                                              <p className="font-semibold text-foreground">{humanize(comparison.fieldKey)}</p>
                                                              <Badge variant={comparison.matched ? "default" : "destructive"}>{comparison.matched ? "Aligned" : "Diverged"}</Badge>
                                                            </div>
                                                            <div className="mt-2 grid gap-2 md:grid-cols-2">
                                                              <p className="text-muted-foreground"><span className="font-medium text-foreground">Recorded:</span> {formatEvidenceValue(comparison.recorded)}</p>
                                                              <p className="text-muted-foreground"><span className="font-medium text-foreground">Expected:</span> {formatEvidenceValue(comparison.expected)}</p>
                                                            </div>
                                                          </div>
                                                        ))}
                                                      </div>
                                                    </details>
                                                  );
                                                })}
                                              </div>
                                            </details>
                                          );
                                        })}
                                      </div>
                                    </div>
                                  </details>
                                );
                              }) : (
                                <p className="text-sm text-muted-foreground">No completed Sandbox sessions or diagnosis sessions recorded for this student.</p>
                              );
                            })()}


                          </div>
                        </details>
                      );
                    })}
                  {dossier.sessions.length === 0 && dossier.diagnosisRuns.length === 0 ? <p className="text-sm text-muted-foreground">No completed sessions recorded.</p> : null}
                </section>
              </div>
            ) : null}
          </div> : null}

          {readiness?.reason ? (
            <div className="rounded-lg border border-sky-500/25 bg-sky-500/10 px-3 py-2 text-sm text-foreground">
              {readiness.reason}
            </div>
          ) : null}

          {data?.gate.preparationBlockers?.length ? (
            <div className="rounded-lg border border-amber-200 bg-amber-50 p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-amber-900">
                Preparation blockers
              </p>
              <ul className="mt-2 space-y-1 text-sm text-amber-950">
                {data.gate.preparationBlockers.map((blocker) => (
                  <li key={blocker}>- {blocker}</li>
                ))}
              </ul>
            </div>
          ) : null}

          {data?.latestAssessment ? (
            <div className="rounded-lg border bg-background p-3">
              <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
                Latest TD decision
              </p>
              <p className="mt-1 text-sm font-medium">
                {data.latestAssessment.decision === "passed"
                  ? "Ready for Practicals"
                  : "Remediation required"}
              </p>
              <p className="mt-1 text-sm text-muted-foreground">
                {data.latestAssessment.evidenceNote}
              </p>
              <p className="mt-2 text-[11px] text-muted-foreground">
                {new Date(data.latestAssessment.assessedAt).toLocaleString("en-ZA")}
              </p>
            </div>
          ) : null}

          {!readOnly ? <div>
            <Label htmlFor={`sandbox-readiness-note-${tutorId}`}>
              TD evidence note
            </Label>
            <Textarea
              id={`sandbox-readiness-note-${tutorId}`}
              value={evidenceNote}
              onChange={(event) => setEvidenceNote(event.target.value)}
              className="mt-2"
              placeholder="Name the capability evidence, the remaining gap, and the remediation or readiness basis."
            />
          </div> : null}

          {!readOnly ? <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              variant={
                decision === "remediation_required" ? "destructive" : "outline"
              }
              onClick={() => setDecision("remediation_required")}
            >
              Remediation required
            </Button>
            <Button
              type="button"
              variant={decision === "passed" ? "default" : "outline"}
              disabled={!canOpenPracticals}
              onClick={() => setDecision("passed")}
            >
              Ready for Practicals
            </Button>
            <Button
              type="button"
              className="sm:ml-auto"
              disabled={
                mutation.isPending ||
                !evidenceNote.trim() ||
                (decision === "passed" && !canOpenPracticals)
              }
              onClick={() => mutation.mutate()}
            >
              {mutation.isPending
                ? "Saving..."
                : decision === "passed"
                  ? "Approve for Practicals"
                  : "Record remediation"}
            </Button>
          </div> : null}

          <p className="text-xs text-muted-foreground">
            {readOnly
              ? "Read-only record. Any readiness decision remains governed by the Territory Director workflow."
              : "This review does not auto-promote the Specialist to Trial. Practicals remains the next governed stage, while COO authority is reserved for policy, exceptions, and later lifecycle decisions."}
          </p>
        </div>
      )}
    </Card>
  );
}

export default SandboxReadinessAssessmentCard;



