import type { Express, Request, RequestHandler, Response } from "express";
import type { Pool, PoolClient } from "pg";
import { isCapabilityProofPreview } from "./proofTrainingBooking";

const UUID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

/**
 * Proof-only synthetic-parent action. It opens the ordinary Specialist intro
 * confirmation gate; it never writes learner responses or qualification data.
 */
export function proofSandboxIntroBookingHandler(
  pool: Pick<Pool, "connect">,
  env: NodeJS.ProcessEnv | Record<string, string | undefined> = process.env,
) {
  return async (req: Request, res: Response) => {
    if (!isCapabilityProofPreview(env)) {
      return res.status(404).json({ message: "Not found" });
    }

    const tutorId = String((req as any).dbUser?.id || "");
    const studentId = String(req.body?.studentId || "").trim();
    if (!UUID.test(studentId)) {
      return res.status(400).json({ message: "A valid Sandbox student is required." });
    }

    let client: PoolClient | null = null;
    try {
      client = await pool.connect();
      await client.query("BEGIN");
      await client.query("SELECT pg_advisory_xact_lock(hashtext($1))", [`proof-intro:${studentId}`]);

      const owned = await client.query(
        `SELECT s.parent_id, e.id AS enrollment_id, e.status, e.current_step,
                e.proposal_id, e.is_sandbox_account
           FROM public.students s
           JOIN public.parent_enrollments e ON e.id = s.parent_enrollment_id
          WHERE s.id = $1::uuid
            AND s.tutor_id = $2::uuid
            AND e.assigned_tutor_id = $2::uuid
          FOR UPDATE OF s, e`,
        [studentId, tutorId],
      );
      const enrollment = owned.rows[0];
      if (!enrollment || enrollment.is_sandbox_account !== true || !enrollment.parent_id) {
        await client.query("ROLLBACK");
        return res.status(404).json({ message: "Owned Sandbox student not found." });
      }
      if (
        String(enrollment.status || "").toLowerCase() !== "assigned" ||
        String(enrollment.current_step || "").toLowerCase() !== "assigned" ||
        enrollment.proposal_id
      ) {
        await client.query("ROLLBACK");
        return res.status(409).json({ message: "The synthetic parent intro step is not available at this stage." });
      }

      const existing = await client.query(
        `SELECT id, scheduled_time, timezone, status
           FROM public.scheduled_sessions
          WHERE student_id = $1::uuid
            AND tutor_id = $2::uuid
            AND type = 'intro'
            AND status NOT IN ('cancelled', 'declined')
          ORDER BY created_at DESC
          LIMIT 1`,
        [studentId, tutorId],
      );
      if (existing.rows[0]) {
        await client.query("COMMIT");
        return res.json({ session: existing.rows[0], reused: true, syntheticParentAction: true });
      }

      const inserted = await client.query(
        `INSERT INTO public.scheduled_sessions (
           parent_id, tutor_id, student_id, scheduled_time, scheduled_end, timezone,
           type, status, parent_confirmed, tutor_confirmed, workflow_stage, created_at, updated_at
         ) VALUES (
           $1::uuid, $2::uuid, $3::uuid, NOW() + INTERVAL '15 minutes', NOW() + INTERVAL '75 minutes',
           'Africa/Johannesburg', 'intro', 'pending_tutor_confirmation', TRUE, FALSE,
           'proof_synthetic_parent_intro', NOW(), NOW()
         )
         RETURNING id, scheduled_time, timezone, status, type, parent_confirmed, tutor_confirmed`,
        [String(enrollment.parent_id), tutorId, studentId],
      );
      await client.query(
        `UPDATE public.parent_enrollments
            SET current_step = 'intro_session_booked', updated_at = NOW()
          WHERE id = $1::uuid AND current_step = 'assigned'`,
        [String(enrollment.enrollment_id)],
      );
      await client.query("COMMIT");
      return res.json({ session: inserted.rows[0], reused: false, syntheticParentAction: true });
    } catch (error) {
      if (client) await client.query("ROLLBACK").catch(() => undefined);
      console.error("[PROOF] Synthetic Sandbox intro booking failed", error);
      return res.status(500).json({ message: "Could not start the synthetic Sandbox intro booking." });
    } finally {
      client?.release();
    }
  };
}

export function registerProofSandboxIntroBooking(
  app: Express,
  dependencies: {
    pool: Pick<Pool, "connect">;
    isAuthenticated: RequestHandler;
    requireTutor: RequestHandler;
  },
) {
  app.post(
    "/api/proof/sandbox-intro-booking",
    dependencies.isAuthenticated,
    dependencies.requireTutor,
    proofSandboxIntroBookingHandler(dependencies.pool),
  );
}
