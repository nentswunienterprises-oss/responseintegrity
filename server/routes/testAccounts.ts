import type { Express, RequestHandler } from "express";
import { z } from "zod";
import { pool } from "../db";
import { supabase } from "../storage";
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
