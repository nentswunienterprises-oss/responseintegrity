import { useState } from "react";
import { useQuery, useMutation, useQueryClient } from "@tanstack/react-query";
import { useNavigate } from "react-router-dom";
import { apiRequest } from "@/lib/queryClient";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { useToast } from "@/hooks/use-toast";

type Proof = {
  key: "service_readiness";
  version: number;
  title: string;
  purpose: string;
  mustShow: string[];
  requiredArtifactTypes: string[];
  declarationPrompts: Array<{ key: string; prompt: string; minLength: number }>;
  reviewRubric: { version: number; criteria: Array<{ key: string; label: string; observableStandard: string; clearAnchor: string; partialAnchor: string; failAnchor: string }> };
};
type Evidence = { proofKey: string; attemptNumber: number; status: string; feedback: string | null; submittedAt?: string; recordingLinkExpiresAt?: string | null; recordingRetentionDays?: number | null };
type Data = { entry: { ready: boolean; blockers: string[] }; completion: { complete: boolean; proofs: Array<{ key: string; status: string }> }; proofs: Proof[]; evidence: Evidence[] };
type Pod = { assignment?: { id?: string } };

const walkthrough = [
  {
    title: "1. Setup and privacy",
    instructions: [
      "Show the camera framing and background, microphone, connection, visible work surface and tools needed for one-to-one delivery. Keep the background private and unobstructed; appearance, décor and possessions are not assessed.",
      "Explain how you will keep the learner's written work and spoken response observable.",
      "Keep real learner records, credentials, household members and unrelated private information out of view.",
    ],
  },
  {
    title: "2. Pre-session preparation",
    instructions: [
      "Using one Grade 6–10 topic and a fictional assigned learner profile, identify the relevant background and latest valid topic evidence. Separate recorded facts from assumptions, then state the session objective, assigned drill and condition, what you will prepare and observe, and any blocker to resolve before starting.",
      "Explain that preparation confirms the current system direction; it does not let the Specialist replace the topic state, drill or support boundary.",
    ],
  },
  {
    title: "3. Two different baseline questions",
    instructions: [
      "Neutral topic placement: when no trustworthy starting signal exists, begin with a familiar-form, normal-difficulty problem, independently, without a timer or method help. The response guides the system's next evidence question; it does not assign a phase by itself.",
      "TPS timing baseline: explain the valid no-pressure timing source, show how three clean comparable times such as 43, 45 and 44 seconds give a median of 44 seconds, and distinguish system-measured execution time from Specialist admin time.",
      "Name the two legitimate timing routes: the most recent complete clean Independent Execution set in the current Structured Execution epoch, or the comparable timing evidence Diagnosis needs when it is establishing an above-SE placement. No hidden calibration, cherry-picking or Specialist-chosen timer.",
    ],
  },
  {
    title: "4. Topic reference and Clarity model",
    instructions: [
      "Build a usable three-layer reference for the chosen topic: Vocabulary; Method, including recognition and ordered steps; Reason, why the method fits.",
      "Model a short example by connecting the vocabulary, why the method applies, and its ordered execution. Ask the learner to explain the mental map back.",
      "Say clearly that a modeled example is instructional preparation, not proof of the learner's independent capability.",
    ],
  },
  {
    title: "5. Diagnosis or Training",
    instructions: [
      "Demonstrate a neutral diagnostic prompt that gathers the minimum evidence needed to find where the response first becomes unreliable; do not teach during that evidence opportunity.",
      "Then give a separate example of a Training instruction: repeat the system-prescribed drill at the diagnosed load to condition the response. Training does not assign or move the topic state.",
    ],
  },
  {
    title: "6. Evidence and authority",
    instructions: [
      "State what you would record as visible or audible behavior, what would only be inference, and how you would record any support or deviation honestly.",
      "Leave placement and progression to RI-OS. Explain what you would stop and escalate instead of improvising.",
    ],
  },
];

const RETENTION_CONFIRMATION = "Private link for assigned TD review; retain the original recording for 90 days after submission, then delete it from the hosting service.";
const RECORDING_CONSENT = "I consented before recording to my screen, face and voice being used only for this Service Readiness assessment and assigned TD review.";

export default function SpecialistPracticals() {
  const navigate = useNavigate();
  const { toast } = useToast();
  const queryClient = useQueryClient();
  const [url, setUrl] = useState("");
  const [topicAndGrade, setTopicAndGrade] = useState("");
  const [topicReferenceSource, setTopicReferenceSource] = useState("");
  const [minutes, setMinutes] = useState("");
  const [seconds, setSeconds] = useState("0");
  const [recordingStarted, setRecordingStarted] = useState(false);
  const [continuousUnedited, setContinuousUnedited] = useState(false);
  const [toolsShown, setToolsShown] = useState(false);
  const [privacyConfirmed, setPrivacyConfirmed] = useState(false);
  const [retentionConfirmed, setRetentionConfirmed] = useState(false);
  const [consentConfirmed, setConsentConfirmed] = useState(false);
  const [declarationConfirmed, setDeclarationConfirmed] = useState(false);
  const [walkthroughStarted, setWalkthroughStarted] = useState(false);

  const pod = useQuery<Pod>({ queryKey: ["/api/tutor/pod"] });
  const assignmentId = pod.data?.assignment?.id || "";
  const q = useQuery<Data>({
    queryKey: ["/api/tutor/capability-practicals", assignmentId],
    enabled: !!assignmentId,
    queryFn: async () => (await apiRequest("GET", "/api/tutor/capability-practicals?tutorAssignmentId=" + encodeURIComponent(assignmentId))).json(),
  });
  const proof = q.data?.proofs.find((candidate) => candidate.key === "service_readiness");
  const currentStatus = q.data?.completion?.proofs.find((candidate) => candidate.key === "service_readiness")?.status || "not_submitted";
  const history = q.data?.evidence.filter((item) => item.proofKey === "service_readiness") || [];
  const latestEvidence = history[0];
  const recordingRetentionDeadline = latestEvidence?.submittedAt
    ? new Date(latestEvidence.recordingLinkExpiresAt || new Date(new Date(latestEvidence.submittedAt).getTime() + 90 * 24 * 60 * 60 * 1000).toISOString())
    : null;
  const status = q.data?.completion.complete && currentStatus === "not_submitted" ? "approved" : currentStatus;
  const videoDurationSeconds = Number(minutes) * 60 + Number(seconds);
  const validTime = minutes.trim() !== "" && seconds.trim() !== "" && Number.isInteger(Number(minutes)) && Number.isInteger(Number(seconds)) && Number(minutes) >= 0 && Number(seconds) >= 0 && Number(seconds) < 60;
  const declaration: Record<string, string> = {
    topicAndGrade,
    topicReferenceSource,
    recordingConsent: RECORDING_CONSENT,
    recordingAccessAndRetention: RETENTION_CONFIRMATION,
  };

  const submit = useMutation({
    mutationFn: async () => {
      if (!proof) throw new Error("The Service Readiness Practical is not available.");
      return (await apiRequest("POST", "/api/tutor/capability-practicals/service_readiness", {
        tutorAssignmentId: assignmentId,
        proofVersion: proof.version,
        artifactUrl: url,
        artifactType: "screen_video",
        declaration,
        noRealStudentDataConfirmed: true,
        recording: {
          durationSeconds: videoDurationSeconds,
          recordingStartedBeforeWalkthrough: true,
          continuousUneditedRecording: true,
          setupToolsDemonstrated: true,
        },
      })).json();
    },
    onSuccess: async () => {
      toast({ title: "Service Readiness Practical submitted for TD review" });
      setUrl("");
      setMinutes("");
      setSeconds("0");
      setWalkthroughStarted(false);
      setDeclarationConfirmed(false);
      setRecordingStarted(false);
      setContinuousUnedited(false);
      setToolsShown(false);
      setPrivacyConfirmed(false);
      setRetentionConfirmed(false);
      setConsentConfirmed(false);
      await queryClient.invalidateQueries({ queryKey: ["/api/tutor/capability-practicals", assignmentId] });
    },
    onError: (error: Error) => toast({ title: "Submission blocked", description: error.message, variant: "destructive" }),
  });

  const canSubmit = !!proof && q.data?.entry.ready && walkthroughStarted &&
    (status === "not_submitted" || status === "repeat_required") &&
    validTime && Number.isSafeInteger(videoDurationSeconds) && videoDurationSeconds > 0 &&
    url.startsWith("https://") && topicAndGrade.trim().length >= 4 && topicReferenceSource.trim().length >= 4 &&
    recordingStarted && continuousUnedited && toolsShown && privacyConfirmed && retentionConfirmed && consentConfirmed && declarationConfirmed;

  return <div className="mx-auto max-w-5xl space-y-5 p-4 md:p-8">
    <Button variant="ghost" onClick={() => navigate("/specialist/pod")}>Back to Pod</Button>
    <div>
      <h1 className="text-2xl font-semibold">Practicals</h1>
      <p className="text-sm text-muted-foreground">Complete one recorded Service Readiness walkthrough showing how you prepare and deliver RI service.</p>
    </div>
    {q.isLoading ? <p>Loading Practicals...</p> : q.isError ? <p role="alert">Practicals could not load: {String((q.error as Error)?.message || "unknown error")}</p> : <>
      {!q.data?.entry.ready && <Card><CardContent className="space-y-2 pt-5"><strong>Practicals not available yet</strong>{q.data?.entry.blockers.map((blocker, index) => <p key={index} className="text-sm">{blocker}</p>)}</CardContent></Card>}
      {q.data?.completion.complete && <Card><CardContent className="space-y-2 pt-5"><strong>Practicals completion is recorded</strong><p className="text-sm">Your assigned TD has approved completion. Trial remains a separate governed stage.</p></CardContent></Card>}
      {proof && !q.data?.completion.complete && <>
        <Card>
          <CardHeader>
            <CardTitle>{proof.title}</CardTitle>
            <p className="text-sm">{proof.purpose}</p>
          </CardHeader>
          <CardContent className="space-y-5">
            <div className="rounded-md border p-4">
              <h2 className="font-medium">Prepare before you record</h2>
              <p className="mt-2 text-sm">Choose one Grade 6–10 topic you can model. Prepare a trustworthy topic reference and one short example. Use fictional material only. A polished or expensive workspace is not required; the needed work and audio simply have to be observable.</p>
              <label className="mt-3 block text-sm">Topic and grade band<Input className="mt-1" value={topicAndGrade} onChange={(event) => setTopicAndGrade(event.target.value)} placeholder="For example, Grade 8 linear equations" /></label>
              <label className="mt-3 block text-sm">Topic reference or source used<Input className="mt-1" value={topicReferenceSource} onChange={(event) => setTopicReferenceSource(event.target.value)} placeholder="Textbook, curriculum resource or prepared reference" /></label>
            </div>

            <div className="space-y-3">
              <h2 className="font-medium">Walkthrough guide</h2>
              {walkthrough.map((section) => <div key={section.title} className="rounded-md border p-4">
                <h3 className="font-medium">{section.title}</h3>
                <ul className="mt-2 list-disc space-y-1 pl-5 text-sm">{section.instructions.map((instruction) => <li key={instruction}>{instruction}</li>)}</ul>
              </div>)}
            </div>

            {latestEvidence && <div className="rounded-md border p-4 text-sm"><strong>Previous attempt {latestEvidence.attemptNumber}: {latestEvidence.status}</strong>{latestEvidence.feedback && <p className="mt-1">{latestEvidence.feedback}</p>}</div>}

            {(status === "not_submitted" || status === "repeat_required") && <div className="space-y-4 border-t pt-4">
              <h2 className="font-medium">Start the recorded walkthrough</h2>
              <p className="text-sm">Confirm consent first. Then start one continuous original screen, camera and microphone recording. At the very start, state on camera that you consented before recording and are making this walkthrough for assigned-TD review; then follow the guide. There is no fixed duration pass/fail target.</p>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={consentConfirmed} onChange={(event) => setConsentConfirmed(event.target.checked)} />I consent before recording to my screen, face and voice being used only to assess this Practical and for assigned TD review. The original is kept for 90 days after submission, then deleted from the hosting service.</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={recordingStarted} onChange={(event) => setRecordingStarted(event.target.checked)} />My screen, camera and microphone recording is already running, before I begin the walkthrough.</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={continuousUnedited} onChange={(event) => setContinuousUnedited(event.target.checked)} />This will be one continuous, unedited recording with no cuts, pauses, speed changes or omitted intervals.</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={toolsShown} onChange={(event) => setToolsShown(event.target.checked)} />I will show the functional setup and tools needed to make work and audio observable.</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={privacyConfirmed} onChange={(event) => setPrivacyConfirmed(event.target.checked)} />I will use fictional material only and keep real learner data, credentials and unrelated people out of view.</label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={retentionConfirmed} onChange={(event) => setRetentionConfirmed(event.target.checked)} />I will submit a private link for my assigned TD, keep the original recording for 90 days after submission, then delete it from the hosting service.</label>
              <Button disabled={!recordingStarted || !continuousUnedited || !toolsShown || !privacyConfirmed || !retentionConfirmed || !consentConfirmed} onClick={() => setWalkthroughStarted(true)}>
                {walkthroughStarted ? "Walkthrough started — keep recording" : "Begin walkthrough"}
              </Button>
            </div>}

            {walkthroughStarted && (status === "not_submitted" || status === "repeat_required") && <div className="space-y-4 rounded-md border border-primary/40 p-4">
              <h2 className="font-medium">Submit the original recording link</h2>
              <p className="text-sm">The TD checks the link, the whole walkthrough and each observable standard. Duration is recorded for calibration only. Do not upload a recording here or use a public link.</p>
              <div className="flex flex-wrap gap-3">
                <label className="text-sm">Minutes<Input className="mt-1 w-28" inputMode="numeric" type="number" min={0} value={minutes} onChange={(event) => setMinutes(event.target.value)} /></label>
                <label className="text-sm">Remaining seconds<Input className="mt-1 w-28" inputMode="numeric" type="number" min={0} max={59} value={seconds} onChange={(event) => setSeconds(event.target.value)} /></label>
              </div>
              <label className="block text-sm">Private HTTPS link with access granted to your assigned TD<Input className="mt-1" value={url} onChange={(event) => setUrl(event.target.value)} placeholder="https://..." /></label>
              <label className="flex items-start gap-2 text-sm"><input type="checkbox" checked={declarationConfirmed} onChange={(event) => setDeclarationConfirmed(event.target.checked)} />I confirm this link opens the original recording, has no public sharing or embedded access token, and follows the 90-day retention rule above.</label>
              <Button disabled={!canSubmit || submit.isPending} onClick={() => submit.mutate()}>{submit.isPending ? "Submitting..." : "Submit for TD review"}</Button>
            </div>}

            {status === "submitted" && <div className="rounded-md border p-4 text-sm"><p>Your recording is with your assigned TD for review.</p>{recordingRetentionDeadline && <p className="mt-1">Keep the original private and available until {recordingRetentionDeadline.toLocaleDateString("en-ZA", { timeZone: "Africa/Johannesburg" })}, then delete it from the hosting service. RI-OS will retire its review link after {latestEvidence?.recordingRetentionDays || 90} days.</p>}</div>}
            {status === "integrity_review" && <p className="rounded-md border border-destructive p-4 text-sm">This attempt is under integrity review and remains locked until the authorised review is resolved.</p>}
          </CardContent>
        </Card>
      </>}
      <p className="text-sm text-muted-foreground">Practicals approval is not certification or permission to take live families. Trial is a separate governed stage.</p>
    </>}
  </div>;
}
