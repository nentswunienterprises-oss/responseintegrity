import type { Express, Request, Response } from "express";
import { isAuthenticated } from "../supabaseAuth";
import { pool } from "../db";
import { createSandboxEvidenceDossierHandler } from "../sandboxEvidenceDossier";
import { getSpecialistCapabilityTrainingState } from "../capabilitySequencing";
import { getSandboxCapabilityReadiness } from "../sandboxEnvironment";
import { getLatestSandboxReadinessAssessment } from "../sandboxReadiness";
import { getPracticalCompletionStatus } from "../capabilityPracticalEvidence";
import { createCooSandboxQualificationReview, createTdSandboxQualificationReview } from "../sandboxQualificationReview";
import { getSpecialistDevelopmentPathway } from "../specialistDevelopmentPathway";
import { getTrialCaseById } from "../trialCertification";

function isMissingSpecialistDevelopmentPathwayTable(error: unknown) {
  const candidate = error as { code?: unknown; message?: unknown };
  const code = String(candidate?.code || "").trim().toUpperCase();
  const message = String(candidate?.message || "").toLowerCase();
  return (
    code === "PGRST205" ||
    (message.includes("specialist_development_pathways") &&
      message.includes("schema cache"))
  );
}

async function loadPathwayForDevelopmentRecord(tutorId: string) {
  try {
    return await getSpecialistDevelopmentPathway(tutorId);
  } catch (error) {
    if (isMissingSpecialistDevelopmentPathwayTable(error)) return null;
    throw error;
  }
}

function requireTd(req: Request, res: Response) {
  const dbUser = (req as any).dbUser;
  if (!dbUser?.id) {
    res.status(401).json({ message: "Authentication required." });
    return null;
  }
  if (String(dbUser.role || "").toLowerCase() !== "td") {
    res.status(403).json({ message: "TD access required." });
    return null;
  }
  return dbUser;
}

function requireCoo(req: Request, res: Response) {
  const dbUser = (req as any).dbUser;
  if (!dbUser?.id) {
    res.status(401).json({ message: "Authentication required." });
    return null;
  }
  if (String(dbUser.role || "").toLowerCase() !== "coo") {
    res.status(403).json({ message: "COO access required." });
    return null;
  }
  return dbUser;
}

function parseDocumentStatuses(value: unknown): Record<string, unknown> {
  if (!value) return {};
  if (typeof value === "object" && !Array.isArray(value)) {
    return value as Record<string, unknown>;
  }
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" && !Array.isArray(parsed)
        ? (parsed as Record<string, unknown>)
        : {};
    } catch {
      return {};
    }
  }
  return {};
}

function documentsComplete(row: any) {
  const direct = [
    row?.doc_1_submission_verified,
    row?.doc_2_submission_verified,
    row?.doc_3_submission_verified,
    row?.doc_4_submission_verified,
    row?.doc_5_submission_verified,
    row?.doc_6_submission_verified,
  ].every(Boolean);
  if (direct) return true;
  const statuses = parseDocumentStatuses(row?.documents_status);
  return ["1", "2", "3", "4", "5", "6"].every(
    (step) => String(statuses[step] || "").trim().toLowerCase() === "approved",
  );
}

function deriveCurrentStage(input: {
  operationalMode: string;
  latestSandboxDecision?: string | null;
  sandboxPracticalsReady?: boolean;
  practicalsComplete?: boolean;
  trial: any | null;
}) {
  const mode = String(input.operationalMode || "").trim().toLowerCase();

  if (
    mode === "certified_live" ||
    input.trial?.certificationDecision?.decision === "certified"
  ) {
    return "certified_live";
  }

  if (input.trial) {
    if (
      input.trial.gate?.reviewable ||
      input.trial.status === "reviewable"
    ) {
      return "certification";
    }
    return "trial";
  }

  if (
    mode === "sandbox" &&
    String(input.latestSandboxDecision || "").toLowerCase() === "passed" &&
    input.sandboxPracticalsReady === true
  ) {
    return input.practicalsComplete === true ? "trial_ready" : "practicals";
  }

  if (mode === "sandbox") return "sandbox";
  if (mode === "trial") return "trial_ready";
  if (mode === "training") return "training";
  return "application";
}

function stageSummary(assessments: any[], stage: string) {
  const rows = assessments.filter((assessment) => assessment.stage === stage);
  return {
    complete: rows.filter((assessment) => assessment.status === "complete").length,
    total: rows.length,
  };
}

async function loadDevelopmentSummaryForAssignment(assignment: any) {
  const tutorId = String(assignment.tutor_id);
  const assignmentId = String(assignment.id);
  const [pathway, latestSandboxAssessment, sandboxReadiness, trialIdResult] = await Promise.all([
    loadPathwayForDevelopmentRecord(tutorId),
    getLatestSandboxReadinessAssessment(assignmentId),
    getSandboxCapabilityReadiness({ tutorAssignmentId: assignmentId, tutorId }),
    pool.query(
      `SELECT id
         FROM public.tutor_trial_cases
        WHERE tutor_id = $1
        ORDER BY started_at DESC
        LIMIT 1`,
      [tutorId],
    ),
  ]);

  const trialId = trialIdResult.rows[0]?.id
    ? String(trialIdResult.rows[0].id)
    : null;
  const trial = trialId ? await getTrialCaseById(trialId) : null;
  const practicalCompletion = String(assignment.operational_mode || "").toLowerCase() === "sandbox" &&
    String(latestSandboxAssessment?.decision || "").toLowerCase() === "passed" && sandboxReadiness.practicalsReady === true
      ? await getPracticalCompletionStatus(String(assignment.id), tutorId)
      : null;
  const currentStage = deriveCurrentStage({
    operationalMode: String(assignment.operational_mode || ""),
    latestSandboxDecision: latestSandboxAssessment?.decision || null,
    sandboxPracticalsReady: sandboxReadiness.practicalsReady === true,
    practicalsComplete: practicalCompletion?.readyForTrial === true,
    trial,
  });

  return [
    tutorId,
    {
      currentStage,
      assignment: {
        operationalMode: String(assignment.operational_mode || ""),
        certificationStatus: String(assignment.certification_status || ""),
      },
      pathway: pathway
        ? {
            status: pathway.status,
            timeline: pathway.timeline,
          }
        : null,
    },
  ] as const;
}

async function loadPodDevelopmentSummaries(podId: string) {
  const assignmentsResult = await pool.query(
    `SELECT id,
            tutor_id,
            operational_mode,
            certification_status
       FROM public.tutor_assignments
      WHERE pod_id = $1
      ORDER BY created_at ASC`,
    [podId],
  );

  const summaries = await Promise.all(
    assignmentsResult.rows.map(loadDevelopmentSummaryForAssignment),
  );
  return Object.fromEntries(summaries);
}

async function loadSpecialistDevelopmentRecordPayload(tutorId: string) {
  const assignmentResult = await pool.query(
    `SELECT ta.id,
            ta.tutor_id,
            ta.pod_id,
            ta.operational_mode,
            ta.certification_status,
            ta.created_at,
            u.name,
            u.email,
            u.first_name,
            u.last_name,
            p.pod_name,
            p.td_id
       FROM public.tutor_assignments ta
       JOIN public.users u ON u.id = ta.tutor_id
       JOIN public.pods p ON p.id = ta.pod_id
      WHERE ta.tutor_id = $1
      ORDER BY ta.created_at DESC
      LIMIT 1`,
    [tutorId],
  );

  const assignment = assignmentResult.rows[0];
  if (!assignment) return null;

  const applicationResult = await pool.query(
    `SELECT id,
            status,
            reviewed_at,
            onboarding_completed_at,
            documents_status,
            doc_1_submission_verified,
            doc_2_submission_verified,
            doc_3_submission_verified,
            doc_4_submission_verified,
            doc_5_submission_verified,
            doc_6_submission_verified,
            created_at
       FROM public.tutor_applications
      WHERE user_id = $1
      ORDER BY created_at DESC
      LIMIT 1`,
    [tutorId],
  );
  const applicationRow = applicationResult.rows[0] || null;

  const [pathway, trainingState, sandboxReadiness, latestSandboxAssessment] =
    await Promise.all([
      loadPathwayForDevelopmentRecord(tutorId),
      getSpecialistCapabilityTrainingState({
        tutorAssignmentId: String(assignment.id),
        tutorId,
      }),
      getSandboxCapabilityReadiness({
        tutorAssignmentId: String(assignment.id),
        tutorId,
      }),
      getLatestSandboxReadinessAssessment(String(assignment.id)),
    ]);

  const latestAttemptsResult = await pool.query(
    `SELECT DISTINCT ON (assessment_key)
            assessment_key,
            bank_version,
            attempt_number,
            total_questions,
            correct_questions,
            percent,
            has_critical_fail,
            passed,
            completed_at
       FROM public.specialist_capability_assessment_attempts
      WHERE tutor_assignment_id = $1
        AND tutor_id = $2
      ORDER BY assessment_key, completed_at DESC`,
    [String(assignment.id), tutorId],
  );
  const latestAttemptByKey = Object.fromEntries(
    latestAttemptsResult.rows.map((row) => [
      String(row.assessment_key),
      {
        bankVersion: Number(row.bank_version),
        attemptNumber: Number(row.attempt_number),
        totalQuestions: Number(row.total_questions),
        correctQuestions: Number(row.correct_questions),
        percent: Number(row.percent),
        hasCriticalFail: Boolean(row.has_critical_fail),
        passed: Boolean(row.passed),
        completedAt: row.completed_at ? String(row.completed_at) : null,
      },
    ]),
  );

  const trialIdResult = await pool.query(
    `SELECT id
       FROM public.tutor_trial_cases
      WHERE tutor_id = $1
      ORDER BY started_at DESC
      LIMIT 1`,
    [tutorId],
  );
  const trialId = trialIdResult.rows[0]?.id
    ? String(trialIdResult.rows[0].id)
    : null;
  const trial = trialId ? await getTrialCaseById(trialId) : null;

  const certificationResult = await pool.query(
    `SELECT mode, updated_at, last_synced_at
       FROM public.tutor_portable_certification_snapshots
      WHERE tutor_id = $1
      LIMIT 1`,
    [tutorId],
  );
  const certificationRow = certificationResult.rows[0] || null;

  const assessments = trainingState.assessments.map((assessment) => ({
    ...assessment,
    latestAttempt:
      latestAttemptByKey[String(assessment.assessmentKey)] || null,
  }));

  const practicalCompletion = String(assignment.operational_mode || "").toLowerCase() === "sandbox" &&
    String(latestSandboxAssessment?.decision || "").toLowerCase() === "passed" && sandboxReadiness.practicalsReady === true
      ? await getPracticalCompletionStatus(String(assignment.id), tutorId)
      : null;
  const currentStage = deriveCurrentStage({
    operationalMode: String(assignment.operational_mode || ""),
    latestSandboxDecision: latestSandboxAssessment?.decision || null,
    sandboxPracticalsReady: sandboxReadiness.practicalsReady === true,
    practicalsComplete: practicalCompletion?.readyForTrial === true,
    trial,
  });

  return {
    tdId: String(assignment.td_id || ""),
    payload: {
      specialist: {
        id: tutorId,
        name:
          String(assignment.name || "").trim() ||
          [assignment.first_name, assignment.last_name]
            .map((value) => String(value || "").trim())
            .filter(Boolean)
            .join(" ") ||
          "Specialist",
        email: String(assignment.email || ""),
      },
      assignment: {
        id: String(assignment.id),
        podId: String(assignment.pod_id),
        podName: String(assignment.pod_name || "Pod"),
        operationalMode: String(assignment.operational_mode || "training"),
        certificationStatus: String(assignment.certification_status || "pending"),
        createdAt: assignment.created_at ? String(assignment.created_at) : null,
      },
      currentStage,
      pathway,
      application: applicationRow
        ? {
            id: String(applicationRow.id),
            status: String(applicationRow.status || "pending"),
            reviewedAt: applicationRow.reviewed_at
              ? String(applicationRow.reviewed_at)
              : null,
            onboardingCompletedAt: applicationRow.onboarding_completed_at
              ? String(applicationRow.onboarding_completed_at)
              : null,
            documentsComplete: documentsComplete(applicationRow),
            createdAt: applicationRow.created_at
              ? String(applicationRow.created_at)
              : null,
          }
        : null,
      training: {
        sandboxReady: trainingState.sandboxReady,
        assessments,
        summary: {
          transformation: stageSummary(assessments, "transformation_mastery"),
          cumulative: {
            complete: assessments.filter(
              (assessment) =>
                (assessment.stage === "transformation_retrieval" ||
                  assessment.stage === "transformation_transfer") &&
                assessment.status === "complete",
            ).length,
            total: assessments.filter(
              (assessment) =>
                assessment.stage === "transformation_retrieval" ||
                assessment.stage === "transformation_transfer",
            ).length,
          },
          executionStandards: stageSummary(
            assessments,
            "execution_standards_mastery",
          ),
          systemIntelligence: stageSummary(
            assessments,
            "system_intelligence_mastery",
          ),
          sessionInfrastructure: stageSummary(
            assessments,
            "session_infrastructure_mastery",
          ),
          operatingSystem: {
            complete: assessments.filter(
              (assessment) =>
                (assessment.stage === "operating_system_retrieval" ||
                  assessment.stage === "operating_system_transfer") &&
                assessment.status === "complete",
            ).length,
            total: assessments.filter(
              (assessment) =>
                assessment.stage === "operating_system_retrieval" ||
                assessment.stage === "operating_system_transfer",
            ).length,
          },
        },
      },
      sandbox: {
        readiness: sandboxReadiness,
        latestAssessment: latestSandboxAssessment,
      },
      trial,
      certification: certificationRow
        ? {
            mode: String(certificationRow.mode || ""),
            updatedAt: certificationRow.updated_at
              ? String(certificationRow.updated_at)
              : null,
            lastSyncedAt: certificationRow.last_synced_at
              ? String(certificationRow.last_synced_at)
              : null,
          }
        : null,
    },
  };
}



function parseStoredJson(value: unknown): any {
  if (value && typeof value === "object") return value;
  if (typeof value === "string") {
    try { return JSON.parse(value); } catch { return null; }
  }
  return null;
}

async function loadCapabilityInspectionAttempts(tutorId: string, assessmentKey: string) {
  const assignmentResult = await pool.query(
    `SELECT id FROM public.tutor_assignments WHERE tutor_id = $1 ORDER BY created_at DESC LIMIT 1`,
    [tutorId],
  );
  const assignmentId = assignmentResult.rows[0]?.id;
  if (!assignmentId) return [];
  const attemptsResult = await pool.query(
    `SELECT id, assessment_key, bank_version, attempt_number, form_id,
            total_questions, correct_questions, percent, has_critical_fail,
            passed, completed_at, form_item_keys, responses, question_results,
            experience_rating, experience_feedback, experience_feedback_submitted_at
       FROM public.specialist_capability_assessment_attempts
      WHERE tutor_assignment_id = $1 AND tutor_id = $2 AND assessment_key = $3
      ORDER BY attempt_number DESC, completed_at DESC`,
    [String(assignmentId), tutorId, assessmentKey],
  );
  const attempts: any[] = [];
  for (const row of attemptsResult.rows) {
    const formItemKeys = Array.isArray(parseStoredJson(row.form_item_keys))
      ? parseStoredJson(row.form_item_keys).map((key: unknown) => String(key))
      : [];
    const itemResult = await pool.query(
      `SELECT item_key, prompt, question_kind, options, correct_option_keys,
              explanation, option_feedback
         FROM private.specialist_capability_assessment_items
        WHERE assessment_key = $1 AND bank_version = $2
          AND item_key = ANY($3::text[])`,
      [assessmentKey, Number(row.bank_version), formItemKeys],
    );
    const items = new Map(itemResult.rows.map((item) => [String(item.item_key), item]));
    const responses = Array.isArray(parseStoredJson(row.responses)) ? parseStoredJson(row.responses) : [];
    const responseByKey = new Map(responses.map((response: any) => [
      String(response.questionKey || response.question_key || ""),
      Array.isArray(response.selectedOptionKeys || response.selected_option_keys)
        ? (response.selectedOptionKeys || response.selected_option_keys).map((key: unknown) => String(key))
        : [],
    ]));
    const results = Array.isArray(parseStoredJson(row.question_results)) ? parseStoredJson(row.question_results) : [];
    const resultByKey = new Map(results.map((result: any) => [String(result.questionKey || result.question_key || ""), result]));
    const questions = formItemKeys.map((questionKey) => {
      const item = items.get(questionKey);
      const result: any = resultByKey.get(questionKey) || {};
      const selectedOptionKeys = Array.isArray(result.selectedOptionKeys)
        ? result.selectedOptionKeys.map((key: unknown) => String(key))
        : (responseByKey.get(questionKey) || []);
      const options = Array.isArray(parseStoredJson(item?.options))
        ? parseStoredJson(item?.options).map((option: any) => ({ key: String(option.key), label: String(option.label) }))
        : [];
      const correctOptionKeys = Array.isArray(result.correctOptionKeys)
        ? result.correctOptionKeys.map((key: unknown) => String(key))
        : (Array.isArray(parseStoredJson(item?.correct_option_keys))
          ? parseStoredJson(item?.correct_option_keys).map((key: unknown) => String(key))
          : []);
      const labels = (keys: string[]) => keys.map((key) => options.find((option) => option.key === key)?.label || key);
      const optionFeedback = parseStoredJson(item?.option_feedback);
      const optionReview = options.map((option) => ({
        key: option.key,
        label: option.label,
        selected: selectedOptionKeys.includes(option.key),
        correct: correctOptionKeys.includes(option.key),
        feedback: optionFeedback && typeof optionFeedback === "object"
          ? String((optionFeedback as Record<string, unknown>)[option.key] || "")
          : "",
      }));
      return {
        questionKey,
        prompt: String(item?.prompt || ""),
        questionKind: String(item?.question_kind || ""),
        selectedOptionKeys,
        selectedOptions: labels(selectedOptionKeys),
        correctOptionKeys,
        correctOptions: labels(correctOptionKeys),
        optionReview,
        correct: Boolean(result.correct),
        criticalFail: Boolean(result.criticalFail),
        explanation: String(result.explanation || item?.explanation || ""),
        feedback: selectedOptionKeys
          .map((key) => optionReview.find((option) => option.key === key)?.feedback)
          .filter(Boolean)
          .join(" "),
      };
    });
    attempts.push({
      attemptId: String(row.id),
      attemptNumber: Number(row.attempt_number),
      bankVersion: Number(row.bank_version),
      formId: String(row.form_id),
      totalQuestions: Number(row.total_questions),
      correctQuestions: Number(row.correct_questions),
      percent: Number(row.percent),
      hasCriticalFail: Boolean(row.has_critical_fail),
      passed: Boolean(row.passed),
      completedAt: row.completed_at ? String(row.completed_at) : null,
      experienceRating: row.experience_rating == null ? null : Number(row.experience_rating),
      experienceFeedback: row.experience_feedback ? String(row.experience_feedback) : null,
      experienceFeedbackSubmittedAt: row.experience_feedback_submitted_at ? String(row.experience_feedback_submitted_at) : null,
      questions,
    });
  }
  return attempts;
}


export function registerSpecialistDevelopmentRoutes(app: Express) {
  app.get(
    "/api/td/tutors/:tutorId/capability-assessments/:assessmentKey/attempts",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const td = requireTd(req, res);
        if (!td) return;
        const tutorId = String(req.params.tutorId || "").trim();
        const record = await loadSpecialistDevelopmentRecordPayload(tutorId);
        if (!record) return res.status(404).json({ message: "Specialist assignment not found." });
        if (record.tdId !== String(td.id)) return res.status(403).json({ message: "This Specialist is not assigned to your Pod." });
        return res.json({ attempts: await loadCapabilityInspectionAttempts(tutorId, String(req.params.assessmentKey || "").trim()) });
      } catch (error) {
        console.error("Failed to load Capability assessment inspection:", error);
        return res.status(500).json({ message: "Capability assessment inspection unavailable." });
      }
    },
  );

  app.get(
    "/api/coo/tutors/:tutorId/capability-assessments/:assessmentKey/attempts",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const coo = requireCoo(req, res);
        if (!coo) return;
        const tutorId = String(req.params.tutorId || "").trim();
        const record = await loadSpecialistDevelopmentRecordPayload(tutorId);
        if (!record) return res.status(404).json({ message: "Specialist assignment not found." });
        return res.json({ attempts: await loadCapabilityInspectionAttempts(tutorId, String(req.params.assessmentKey || "").trim()) });
      } catch (error) {
        console.error("Failed to load COO Capability assessment inspection:", error);
        return res.status(500).json({ message: "Capability assessment inspection unavailable." });
      }
    },
  );

  app.get(
    "/api/td/tutors/:tutorId/sandbox-qualification-review",
    isAuthenticated,
    createTdSandboxQualificationReview(),
  );
  app.get(
    "/api/coo/tutors/:tutorId/sandbox-qualification-review",
    isAuthenticated,
    createCooSandboxQualificationReview(),
  );
  app.get("/api/td/tutors/:tutorId/sandbox-evidence-dossier", isAuthenticated,
    createSandboxEvidenceDossierHandler(pool),
  );
  app.get(
    "/api/td/pods/:podId/specialist-development-summaries",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const td = requireTd(req, res);
        if (!td) return;

        const podId = String(req.params.podId || "").trim();
        if (!podId) {
          return res.status(400).json({ message: "podId is required." });
        }

        const podResult = await pool.query(
          `SELECT td_id
             FROM public.pods
            WHERE id = $1
            LIMIT 1`,
          [podId],
        );
        const pod = podResult.rows[0];
        if (!pod) {
          return res.status(404).json({ message: "Pod not found." });
        }
        if (String(pod.td_id || "") !== String(td.id)) {
          return res.status(403).json({ message: "This Pod is not assigned to you." });
        }

        const summaries = await loadPodDevelopmentSummaries(podId);
        return res.json(summaries);
      } catch (error: any) {
        console.error("Failed to load Specialist development summaries:", error);
        return res.status(500).json({
          message: error?.message || "Failed to load Specialist development summaries.",
        });
      }
    },
  );

  app.get(
    "/api/coo/pods/:podId/specialist-development-summaries",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const coo = requireCoo(req, res);
        if (!coo) return;

        const podId = String(req.params.podId || "").trim();
        if (!podId) {
          return res.status(400).json({ message: "podId is required." });
        }

        const podResult = await pool.query(
          `SELECT id
             FROM public.pods
            WHERE id = $1
            LIMIT 1`,
          [podId],
        );
        if (!podResult.rows[0]) {
          return res.status(404).json({ message: "Pod not found." });
        }

        const summaries = await loadPodDevelopmentSummaries(podId);
        return res.json(summaries);
      } catch (error: any) {
        console.error("Failed to load COO Specialist development summaries:", error);
        return res.status(500).json({
          message: error?.message || "Failed to load Specialist development summaries.",
        });
      }
    },
  );

  app.get(
    "/api/tutor/development-pathway",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const user = (req as any).dbUser;
        if (!user?.id) return res.status(401).json({ message: "Authentication required." });
        if (String(user.role || "").toLowerCase() !== "tutor") {
          return res.status(403).json({ message: "Specialist access required." });
        }
        const record = await loadSpecialistDevelopmentRecordPayload(String(user.id));
        if (!record) return res.status(404).json({ message: "Specialist Development Pathway not found." });
        const payload = record.payload;
        return res.json({
          currentStage: payload.currentStage,
          pathway: payload.pathway,
          assignment: payload.assignment,
          application: payload.application,
          training: {
            sandboxReady: payload.training.sandboxReady,
            summary: payload.training.summary,
          },
          sandbox: {
            readiness: payload.sandbox.readiness,
            latestAssessment: payload.sandbox.latestAssessment,
          },
          trial: payload.trial,
          certification: payload.certification,
        });
      } catch (error) {
        console.error("Failed to load Specialist Development Pathway:", error);
        const status = Number((error as any)?.status || 500);
        return res.status(status).json({ message: "Failed to load Specialist Development Pathway." });
      }
    },
  );

  app.get(
    "/api/td/tutors/:tutorId/development-record",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const td = requireTd(req, res);
        if (!td) return;

        const tutorId = String(req.params.tutorId || "").trim();
        if (!tutorId) {
          return res.status(400).json({ message: "tutorId is required." });
        }

        const record = await loadSpecialistDevelopmentRecordPayload(tutorId);
        if (!record) {
          return res.status(404).json({ message: "Specialist assignment not found." });
        }
        if (record.tdId !== String(td.id)) {
          return res.status(403).json({ message: "This Specialist is not assigned to your Pod." });
        }

        return res.json(record.payload);
      } catch (error) {
        console.error("Failed to load Specialist development record", error);
        const status = Number((error as any)?.status || 500);
        return res.status(status).json({
          message:
            error instanceof Error
              ? error.message
              : "Failed to load Specialist development record.",
        });
      }
    },
  );

  app.get(
    "/api/coo/tutors/:tutorId/development-record",
    isAuthenticated,
    async (req: Request, res: Response) => {
      try {
        const coo = requireCoo(req, res);
        if (!coo) return;

        const tutorId = String(req.params.tutorId || "").trim();
        if (!tutorId) {
          return res.status(400).json({ message: "tutorId is required." });
        }

        const record = await loadSpecialistDevelopmentRecordPayload(tutorId);
        if (!record) {
          return res.status(404).json({ message: "Specialist assignment not found." });
        }

        return res.json(record.payload);
      } catch (error) {
        console.error("Failed to load COO Specialist development record", error);
        const status = Number((error as any)?.status || 500);
        return res.status(status).json({
          message:
            error instanceof Error
              ? error.message
              : "Failed to load Specialist development record.",
        });
      }
    },
  );
}
