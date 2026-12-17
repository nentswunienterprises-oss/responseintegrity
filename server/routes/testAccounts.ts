import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { pool } from "../db";
import { storage, supabase } from "../storage";
import { getOpenTrialCaseForTutor } from "../trialCertification";
import { isAuthenticated } from "../supabaseAuth";
import { PARENT_TEST_STATES, SPECIALIST_TEST_STATES } from "../../shared/testAccountPresets";
import { loadTestAccountFixture, testAccountControllerEnabled } from "../testAccountFixtures";
import { provisionTestAccount, publicFixtureReceipt } from "../testAccountProvisioning";

const requestSchema = z.object({
  requestId: z.string().uuid(), role: z.enum(["tutor", "parent"]), state: z.string().max(50),
  label: z.string().trim().min(1).max(60), email: z.string().trim().email().max(254).toLowerCase(), password: z.string().min(12).max(128),
}).strict();

export function registerTestAccountRoutes(app: Express) {
  const requireCoo: RequestHandler = (req, res, next) => {
    if ((req as any).dbUser?.role !== "coo") { res.status(403).json({ message: "COO access required" }); return; }
    next();
  };
  app.get("/api/coo/test-accounts/trial-ready-specialists", isAuthenticated, requireCoo, async (_req, res) => {
    if (!testAccountControllerEnabled()) return res.json([]);
    try {
      const approvedIds = new Set((await storage.getApprovedTutors()).map((tutor: any) => String(tutor.id)));
      const result = await pool.query(`SELECT f.user_id AS id, u.name, u.email, u.first_name, u.last_name,
          f.assignment_id, p.pod_name AS source_pod_name
        FROM private.test_account_fixtures f
        JOIN public.users u ON u.id=f.user_id
        JOIN public.tutor_assignments ta ON ta.id=f.assignment_id AND ta.tutor_id=f.user_id
        JOIN public.pods p ON p.id=ta.pod_id
        WHERE f.role='tutor' AND f.state='trial_ready' AND f.status='ready' AND f.preset_version=1
          AND u.email=f.email AND u.role::text=f.role AND COALESCE(ta.student_count,0)=0
          AND NOT EXISTS (SELECT 1 FROM public.students s WHERE s.tutor_id=f.user_id)
        ORDER BY f.created_at DESC`);
      const candidates = await Promise.all(result.rows.map(async (row: any) => {
        if (!approvedIds.has(String(row.id)) || await getOpenTrialCaseForTutor(String(row.id))) return null;
        return {
          id: String(row.id),
          name: row.name || [row.first_name, row.last_name].filter(Boolean).join(" ") || row.email,
          email: row.email,
          syntheticTestState: "trial_ready",
          sourcePodName: row.source_pod_name,
        };
      }));
      return res.json(candidates.filter(Boolean));
    } catch (error) {
      console.error("Failed to load Trial-ready test Specialists:", error);
      return res.status(503).json({ message: "Trial-ready test Specialists are unavailable." });
    }
  });

  app.post("/api/coo/test-accounts/assign-trial-specialists", isAuthenticated, requireCoo, async (req, res) => {
    if (!testAccountControllerEnabled()) return res.status(404).json({ message: "Not found" });
    const parsed = z.object({ podId: z.string().uuid(), tutorIds: z.array(z.string().uuid()).min(1).max(12) }).strict().safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ message: "Choose one or more valid Trial-ready test Specialists." });
    }
    if (new Set(parsed.data.tutorIds).size !== parsed.data.tutorIds.length) {
      return res.status(400).json({ message: "Choose each Trial-ready test Specialist only once." });
    }
    let approvedIds: Set<string>;
    try {
      approvedIds = new Set((await storage.getApprovedTutors()).map((tutor: any) => String(tutor.id)));
    } catch {
      return res.status(503).json({ message: "Specialist eligibility could not be checked." });
    }
    const client = await pool.connect();
    try {
      await client.query("BEGIN");
      const pod = await client.query(
        "SELECT id FROM public.pods WHERE id=$1 AND pod_type::text='trial' AND status::text='active' FOR UPDATE",
        [parsed.data.podId],
      );
      if (!pod.rows[0]) {
        await client.query("ROLLBACK");
        return res.status(400).json({ message: "Select an active Trial Pod." });
      }
      const count = await client.query(
        "SELECT count(*)::int AS count FROM public.tutor_assignments WHERE pod_id=$1",
        [parsed.data.podId],
      );
      if (Number(count.rows[0]?.count || 0) + parsed.data.tutorIds.length > 12) {
        await client.query("ROLLBACK");
        return res.status(400).json({ message: "A Trial Pod can have up to 12 Specialists." });
      }
      for (const tutorId of parsed.data.tutorIds) {
        if (!approvedIds.has(tutorId) || await getOpenTrialCaseForTutor(tutorId)) {
          throw Object.assign(new Error("This test Specialist is no longer eligible for a Trial Pod."), { status: 409 });
        }
        const fixture = await client.query(
          `SELECT f.assignment_id FROM private.test_account_fixtures f
            JOIN public.users u ON u.id=f.user_id
           WHERE f.user_id=$1 AND f.role='tutor' AND f.state='trial_ready' AND f.status='ready'
             AND f.preset_version=1 AND u.email=f.email AND u.role::text=f.role
           FOR UPDATE OF f`,
          [tutorId],
        );
        const assignmentId = fixture.rows[0]?.assignment_id;
        if (!assignmentId) throw Object.assign(new Error("Only Trial-ready test Specialists can be moved into this Pod."), { status: 400 });
        const move = await client.query(
          `UPDATE public.tutor_assignments ta SET pod_id=$1, operational_mode='trial'
            WHERE ta.id=$2 AND ta.tutor_id=$3 AND COALESCE(ta.student_count,0)=0
              AND NOT EXISTS (SELECT 1 FROM public.students s WHERE s.tutor_id=ta.tutor_id)
            RETURNING ta.id`,
          [parsed.data.podId, assignmentId, tutorId],
        );
        if (!move.rows[0]) throw Object.assign(new Error("This test Specialist has students or is no longer available to move."), { status: 409 });
        const status = await client.query(
          "UPDATE public.tutor_battle_test_statuses SET mode='trial' WHERE tutor_assignment_id=$1 AND tutor_id=$2 RETURNING id",
          [assignmentId, tutorId],
        );
        if (!status.rows[0]) throw new Error("Trial readiness status could not be updated.");
        await client.query(
          `UPDATE private.test_account_fixtures
              SET baseline=jsonb_set(COALESCE(baseline,'{}'::jsonb),'{podId}',to_jsonb($2::text),true), updated_at=now()
            WHERE user_id=$1 AND assignment_id=$3`,
          [tutorId, parsed.data.podId, assignmentId],
        );
      }
      await client.query("COMMIT");
      return res.json({ success: true, movedTutorIds: parsed.data.tutorIds });
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      console.error("Failed to assign Trial-ready test Specialists:", error);
      return res.status(Number((error as any)?.status || 503)).json({ message: (error as Error).message || "Could not assign Trial-ready test Specialists." });
    } finally {
      client.release();
    }
  });

  app.get("/api/coo/test-accounts", isAuthenticated, requireCoo, async (_req, res) => {
    if (!testAccountControllerEnabled()) return res.json({ enabled: false, accounts: [] });
    try {
      const result = await pool.query(`SELECT id,role,state,label,email,status,user_id,assignment_id,created_at
        FROM private.test_account_fixtures ORDER BY created_at DESC LIMIT 50`);
      return res.json({ enabled: true, specialistStates: SPECIALIST_TEST_STATES, parentStates: PARENT_TEST_STATES, accounts: result.rows.map(publicFixtureReceipt) });
    } catch (error) {
      return res.status(503).json({ message: "Test Account Controller is unavailable. Check that its database migration has been applied." });
    }
  });
  app.post("/api/coo/test-accounts", isAuthenticated, requireCoo, async (req, res) => {
    if (!testAccountControllerEnabled()) return res.status(404).json({ message: "Not found" });
    const parsed = requestSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ message: "Provide a valid role, state, label, email address, and password of 12–128 characters." });
    try {
      const result = await provisionTestAccount(pool, supabase.auth.admin, (req as any).dbUser.id, parsed.data);
      res.status(201).json(result);
    } catch (error) {
      res.status(Number((error as any)?.status || 503)).json({ message: (error as Error).message || "Test setup unavailable" });
    }
  });
  app.get("/api/test-account-context", isAuthenticated, async (req, res) => {
    try {
      const fixture = await loadTestAccountFixture(pool, (req as any).dbUser.id);
      return res.json(fixture ? { syntheticTestSetup: true, state: fixture.state, fixtureId: fixture.id, acceptanceEvidence: false } : null);
    } catch { return res.status(503).json({ message: "Test account context unavailable" }); }
  });
}
