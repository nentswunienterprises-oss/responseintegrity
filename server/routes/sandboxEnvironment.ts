import { randomUUID } from "node:crypto";
import type { Express, Request, Response } from "express";
import { z } from "zod";
import { parseSandboxPreparationQuery } from "../sandboxPreparationQuery";
import { isAuthenticated } from "../supabaseAuth";
import {
  getSandboxEnvironmentHistory,
  prepareSandboxEnvironment,
  recordSandboxPreparation,
  getSandboxSessionPreparationPreview,
  submitSandboxEnvironmentRep,
} from "../sandboxEnvironment";
import {
  prepareSandboxLiveEvidenceSimulation,
  prepareSandboxRediagnosis,
  resolveSandboxRecordedDiagnosis,
  continueSandboxDiagnosis,
  submitSandboxLiveEvidenceSimulation,
  submitSandboxRediagnosisProbe,
} from "../sandboxRediagnosis";
import { loadTutorOperationalModeAuthorityForTutor } from "../tutorOperationalModeAuthority";
import { parseSandboxRediagnosisActionInput } from "../sandboxRediagnosisRouteContract";

const evidenceStatusSchema = z.enum(["observed", "not_observed", "confounded"]);

const repSubmissionSchema = z.object({
  tutorAssignmentId: z.string().trim().min(1),
  studentId: z.string().trim().min(1),
  bankVersion: z.number().int().positive(),
  trajectoryId: z.string().trim().min(1),
  eventSequence: z.number().int().positive(),
  eventFormId: z.string().trim().min(1),
  scheduledSessionId: z.string().trim().uuid().optional(),
  topic: z.string().trim().max(200).optional(),
  submission: z.object({
    interventionEvent: z.enum([
      "none",
      "neutral_clarification",
      "first_step_confirmation",
      "method_or_step_prompt",
      "full_rescue_or_teaching",
      "timer_changed",
    ]),
    observations: z.record(z.object({
      optionId: z.string().trim().min(1),
      evidenceStatus: evidenceStatusSchema.optional(),
    })),
    prerequisiteSentinel: z.enum([
      "held",
      "contradicted",
      "not_observed",
      "confounded",
    ]).optional(),
    inheritedRescueSignal: z.enum([
      "none",
      "isolated",
      "repeated",
      "not_observed",
      "confounded",
    ]).optional(),
  }),
});


const preparationSubmissionSchema = z.object({
  studentId: z.string().trim().min(1),
  scheduledSessionId: z.string().trim().uuid(),
  topic: z.string().trim().min(1).max(200),
  // The existing Map preparation checkbox affirms this displayed phase.
  // The server must independently verify it against the active Sandbox set.
  attestedPhase: z.enum(["Clarity","Structured Execution","Controlled Discomfort","Time Pressure Stability"]),
  planFingerprint: z.string().regex(/^[0-9a-f]{64}$/),
  problemPrepared: z.literal(true),
  conditionsReviewed: z.literal(true),
  evidencePlanReviewed: z.literal(true),
}).strict();

const sandboxLiveEvidenceQuerySchema = z.object({
  tutorAssignmentId: z.string().trim().min(1),
  studentId: z.string().trim().min(1),
  scope: z.enum(["diagnosis", "handover"]),
  sourceContextId: z.string().trim().min(1),
  topic: z.string().trim().min(1).max(200),
  startingPhase: z.enum([
    "Clarity",
    "Structured Execution",
    "Controlled Discomfort",
    "Time Pressure Stability",
  ]),
  sequenceNumber: z.coerce.number().int().positive(),
  probeId: z.enum([
    "stack.timed_challenge",
    "stack.challenge_no_timer",
    "stack.normal_independent",
    "clarity.recognition",
    "execution.repeatability",
    "difficulty.recovery",
    "time.consistency",
  ]).optional(),
});

const sandboxLiveEvidenceSubmissionSchema = z.object({
  tutorAssignmentId: z.string().trim().min(1),
  studentId: z.string().trim().min(1),
  scope: z.enum(["diagnosis", "handover"]),
  sourceContextId: z.string().trim().min(1),
  topic: z.string().trim().min(1).max(200),
  startingPhase: z.enum([
    "Clarity",
    "Structured Execution",
    "Controlled Discomfort",
    "Time Pressure Stability",
  ]),
  sequenceNumber: z.number().int().positive(),
  probeId: z.enum([
    "stack.timed_challenge",
    "stack.challenge_no_timer",
    "stack.normal_independent",
    "clarity.recognition",
    "execution.repeatability",
    "difficulty.recovery",
    "time.consistency",
  ]).optional(),
  formId: z.string().trim().min(1),
  supportEvent: z.enum([
    "none",
    "neutral_clarification",
    "first_step_confirmation",
    "teaching",
  ]),
  observations: z.array(z.object({
    dimensionId: z.string().trim().min(1),
    behaviorId: z.string().trim().min(1),
  })).min(1),
});

const rediagnosisSubmissionSchema = z.object({
  tutorAssignmentId: z.string().trim().min(1),
  studentId: z.string().trim().min(1),
  scheduledSessionId: z.string().trim().uuid().optional(),
  bankVersion: z.number().int().positive(),
  trajectoryId: z.string().trim().min(1),
  rediagnosisRunId: z.string().trim().min(1),
  sequenceNumber: z.number().int().positive(),
  turnFormId: z.string().trim().min(1),
  submission: z.object({
    probeId: z.enum([
      "stack.timed_challenge",
      "stack.challenge_no_timer",
      "stack.normal_independent",
      "clarity.recognition",
      "execution.repeatability",
      "difficulty.recovery",
      "time.consistency",
    ]),
    supportEvent: z.enum([
      "none",
      "neutral_clarification",
      "first_step_confirmation",
      "teaching",
    ]),
    observations: z.array(z.object({
      dimensionId: z.string().trim().min(1),
      behaviorId: z.string().trim().min(1),
    })).min(1),
  }),
});

function requireSpecialist(req: Request, res: Response) {
  const dbUser = (req as any).dbUser;
  if (!dbUser?.id) {
    res.status(401).json({ message: "Authentication required." });
    return null;
  }
  if (String(dbUser.role || "").toLowerCase() !== "tutor") {
    res.status(403).json({ message: "Specialist access required." });
    return null;
  }
  return dbUser;
}

function sendError(res: Response, error: unknown, fallback: string) {
  if (error instanceof z.ZodError) {
    return res.status(400).json({ message: "Invalid Sandbox environment submission.", issues: error.issues });
  }
  const status = Number((error as any)?.status || 500);
  const message = error instanceof Error ? error.message : fallback;
  return res.status(status).json({ message });
}

export function registerSandboxEnvironmentRoutes(app: Express) {
  app.get("/api/tutor/runtime-mode", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      res.setHeader("Cache-Control", "no-store, max-age=0");
      const authority = await loadTutorOperationalModeAuthorityForTutor(String(user.id));
      return res.json({
        assignmentId: authority?.assignmentId || null,
        operationalMode: authority?.mode || "training",
      });
    } catch (error) {
      return sendError(res, error, "Failed to resolve Specialist runtime mode.");
    }
  });

  app.get("/api/tutor/sandbox-live-evidence", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = sandboxLiveEvidenceQuerySchema.parse(req.query);
      return res.json(await prepareSandboxLiveEvidenceSimulation({
        tutorAssignmentId: payload.tutorAssignmentId,
        tutorId: String(user.id),
        studentId: payload.studentId,
        scope: payload.scope,
        sourceContextId: payload.sourceContextId,
        topic: payload.topic,
        startingPhase: payload.startingPhase,
        sequenceNumber: payload.sequenceNumber,
        probeId: payload.probeId || null,
      }));
    } catch (error) {
      return sendError(res, error, "Failed to prepare Sandbox simulated student behavior.");
    }
  });

  app.post("/api/tutor/sandbox-live-evidence", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = sandboxLiveEvidenceSubmissionSchema.parse(req.body);
      return res.status(201).json(await submitSandboxLiveEvidenceSimulation({
        tutorAssignmentId: payload.tutorAssignmentId,
        tutorId: String(user.id),
        studentId: payload.studentId,
        scope: payload.scope,
        sourceContextId: payload.sourceContextId,
        topic: payload.topic,
        startingPhase: payload.startingPhase,
        sequenceNumber: payload.sequenceNumber,
        probeId: payload.probeId || null,
        formId: payload.formId,
        supportEvent: payload.supportEvent,
        observations: payload.observations.map((observation) => ({
          dimensionId: observation.dimensionId as string,
          behaviorId: observation.behaviorId as string,
        })),
      }));
    } catch (error) {
      return sendError(res, error, "Failed to record Sandbox simulated evidence.");
    }
  });

  app.get("/api/tutor/sandbox-environment", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const tutorAssignmentId = String(req.query.tutorAssignmentId || "").trim();
      const studentId = String(req.query.studentId || "").trim();
      const requestedSessionNumberRaw = Number(req.query.sessionNumber || 0);
      const requestedSessionNumber =
        Number.isInteger(requestedSessionNumberRaw) &&
        requestedSessionNumberRaw > 0
          ? requestedSessionNumberRaw
          : null;
      const scheduledSessionId = String(req.query.scheduledSessionId || "").trim() || null;
      const topic = String(req.query.topic || "").trim() || null;
      if (!tutorAssignmentId || !studentId) {
        return res.status(400).json({ message: "tutorAssignmentId and studentId are required." });
      }
      const environment = await prepareSandboxEnvironment({
        tutorAssignmentId,
        tutorId: String(user.id),
        studentId,
        requestedSessionNumber,
        scheduledSessionId,
        topic,
        resumeOnly: req.query.resumeOnly === "1",
      });
      res.setHeader("Cache-Control", "no-store");
      if (environment.status === "targeted_rediagnosis_required") {
        const rediagnosis = await prepareSandboxRediagnosis({
          scheduledSessionId,
          tutorAssignmentId,
          tutorId: String(user.id),
          studentId,
        });
        return res.json({
          ...environment,
          ...rediagnosis,
          bankKey: environment.bankKey,
          bankVersion: environment.bankVersion,
          bankTitle: environment.bankTitle,
          readiness: environment.readiness,
        });
      }
      return res.json(environment);
    } catch (error) {
      return sendError(res, error, "Failed to prepare the Sandbox environment.");
    }
  });

  app.post("/api/tutor/sandbox-environment/timing-rediagnosis", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const studentId = String(req.body?.studentId || "").trim();
      const scheduledSessionId = String(req.body?.scheduledSessionId || "").trim();
      const topic = String(req.body?.topic || "").trim();
      if (!studentId || !scheduledSessionId || !topic) {
        return res.status(400).json({ message: "studentId, scheduledSessionId and topic are required." });
      }
      const authority = await loadTutorOperationalModeAuthorityForTutor(String(user.id));
      if (!authority || authority.mode !== "sandbox" || !authority.assignmentId) {
        return res.status(403).json({ message: "Active assigned Sandbox mode is required." });
      }
      return res.json(await prepareSandboxRediagnosis({
        tutorAssignmentId: authority.assignmentId,
        tutorId: String(user.id), studentId, scheduledSessionId,
      }));
    } catch (error) {
      return sendError(res, error, "Failed to open the Sandbox timing-baseline route.");
    }
  });

  app.get("/api/tutor/sandbox-environment/preparation-plan", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = parseSandboxPreparationQuery(req.query);
      const authority = await loadTutorOperationalModeAuthorityForTutor(String(user.id));
      if (!authority || authority.mode !== "sandbox" || !authority.assignmentId) {
        return res.status(403).json({ message: "Active assigned Sandbox mode is required." });
      }
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.json(await getSandboxSessionPreparationPreview({
        ...payload,
        studentId: payload.studentId as string,
        scheduledSessionId: payload.scheduledSessionId as string,
        topic: payload.topic as string,
        tutorAssignmentId: authority.assignmentId,
        tutorId: String(user.id),
      }));
    } catch (error) {
      return sendError(res, error, "Unable to load the current Sandbox preparation plan.");
    }
  });

  app.post("/api/tutor/sandbox-environment/preparation", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = preparationSubmissionSchema.parse(req.body);
      const authority = await loadTutorOperationalModeAuthorityForTutor(String(user.id));
      if (!authority || authority.mode !== "sandbox" || !authority.assignmentId) {
        return res.status(403).json({ message: "Active assigned Sandbox mode is required." });
      }
      const result = await recordSandboxPreparation({
        ...payload,
        studentId: payload.studentId as string,
        scheduledSessionId: payload.scheduledSessionId as string,
        topic: payload.topic as string,
        attestedPhase: payload.attestedPhase as string,
        planFingerprint: payload.planFingerprint as string,
        problemPrepared: payload.problemPrepared as boolean,
        conditionsReviewed: payload.conditionsReviewed as boolean,
        evidencePlanReviewed: payload.evidencePlanReviewed as boolean,
        tutorAssignmentId: authority.assignmentId,
        tutorId: String(user.id),
      });
      res.setHeader("Cache-Control", "no-store, max-age=0");
      return res.status(result.recorded ? 201 : 200).json(result);
    } catch (error) {
      return sendError(res, error, "Unable to verify Sandbox session preparation.");
    }
  });

  app.post("/api/tutor/sandbox-environment/rep", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = repSubmissionSchema.parse(req.body);
      const result = await submitSandboxEnvironmentRep({
        tutorAssignmentId: payload.tutorAssignmentId,
        tutorId: String(user.id),
        studentId: payload.studentId,
        bankVersion: payload.bankVersion,
        trajectoryId: payload.trajectoryId,
        eventSequence: payload.eventSequence,
        eventFormId: payload.eventFormId,
        scheduledSessionId: payload.scheduledSessionId || null,
        topic: payload.topic || null,
        submission: payload.submission as import("../sandboxEnvironment").SandboxRepSubmission,
      });
      res.setHeader("Cache-Control", "no-store");
      return res.status(result.replayed ? 200 : 201).json(result);
    } catch (error) {
      const conflict = error as { status?: number; code?: string; message?: string };
      if (conflict?.status === 409) {
        const requestId = randomUUID();
        const code = conflict.code ?? "SANDBOX_REP_CONTEXT_CONFLICT";
        console.info("[sandbox-rep] submission conflict", { requestId, code });
        res.setHeader("Cache-Control", "no-store");
        return res.status(409).json({ message: conflict.message, code, requestId });
      }
      return sendError(res, error, "Failed to save Sandbox rep evidence.");
    }
  });


  for (const [action, handler] of [["resolve", resolveSandboxRecordedDiagnosis], ["continue", continueSandboxDiagnosis]] as const) {
    app.post(`/api/tutor/sandbox-environment/rediagnosis/${action}`, isAuthenticated, async (req, res) => {
      try {
        const user = requireSpecialist(req, res); if (!user) return;
        const payload = parseSandboxRediagnosisActionInput(req.body, String(user.id));
        return res.json(await handler(payload));
      } catch (error) { return sendError(res, error, "The prescribed diagnosis continuation could not be applied."); }
    });
  }

  app.post("/api/tutor/sandbox-environment/rediagnosis", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const payload = rediagnosisSubmissionSchema.parse(req.body);
      const result = await submitSandboxRediagnosisProbe({
        scheduledSessionId: payload.scheduledSessionId,
        tutorAssignmentId: payload.tutorAssignmentId,
        tutorId: String(user.id),
        studentId: payload.studentId,
        bankVersion: payload.bankVersion,
        trajectoryId: payload.trajectoryId,
        rediagnosisRunId: payload.rediagnosisRunId,
        sequenceNumber: payload.sequenceNumber,
        turnFormId: payload.turnFormId,
        submission: {
          probeId: payload.submission.probeId,
          supportEvent: payload.submission.supportEvent,
          observations: payload.submission.observations as any,
        },
      });
      return res.status(201).json(result);
    } catch (error) {
      return sendError(res, error, "Failed to save Sandbox targeted re-diagnosis evidence.");
    }
  });

  app.get("/api/tutor/sandbox-environment/history", isAuthenticated, async (req, res) => {
    try {
      const user = requireSpecialist(req, res);
      if (!user) return;
      const tutorAssignmentId = String(req.query.tutorAssignmentId || "").trim();
      const studentId = String(req.query.studentId || "").trim();
      if (!tutorAssignmentId || !studentId) {
        return res.status(400).json({ message: "tutorAssignmentId and studentId are required." });
      }
      return res.json(await getSandboxEnvironmentHistory({
        tutorAssignmentId,
        tutorId: String(user.id),
        studentId,
      }));
    } catch (error) {
      return sendError(res, error, "Failed to load Sandbox environment history.");
    }
  });
}
