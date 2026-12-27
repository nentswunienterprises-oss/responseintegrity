import test from "node:test";
import assert from "node:assert/strict";
import { proofSandboxIntroBookingHandler } from "./proofSandboxIntroBooking";

const tutor = "b8448bbf-e01b-4f7b-bf6a-baf3ddb5d0bc";
const student = "b093523e-6227-4ebb-9894-b3be775dfcf3";
const env = {
  VERCEL_ENV: "preview",
  SUPABASE_URL: "https://jftlxeacphvbnhbsbpxc.supabase.co",
  DATABASE_URL: "postgres://postgres.jftlxeacphvbnhbsbpxc:proof@aws-1-eu-central-2.pooler.supabase.com:6543/postgres",
};

async function invoke(options: {
  environment?: Record<string, string>;
  actor?: string;
  studentId?: string;
  owned?: boolean;
  eligible?: boolean;
  existing?: boolean;
  fail?: boolean;
} = {}) {
  const queries: string[] = [];
  let connected = false;
  let released = false;
  const pool = {
    connect: async () => {
      connected = true;
      return {
        release() { released = true; },
        async query(sql: string) {
          queries.push(sql);
          if (sql.includes("SELECT s.parent_id")) {
            if (options.owned === false) return { rows: [] };
            return { rows: [{
              parent_id: "synthetic-parent",
              enrollment_id: "enrollment",
              status: options.eligible === false ? "session_booked" : "assigned",
              current_step: options.eligible === false ? "active_training" : "assigned",
              proposal_id: null,
              is_sandbox_account: true,
            }] };
          }
          if (sql.includes("SELECT id, scheduled_time, timezone, status")) {
            return { rows: options.existing ? [{ id: "existing", status: "pending_tutor_confirmation" }] : [] };
          }
          if (sql.includes("INSERT INTO public.scheduled_sessions")) {
            if (options.fail) throw new Error("insert failed");
            return { rows: [{ id: "new-intro", status: "pending_tutor_confirmation", type: "intro" }] };
          }
          return { rows: [] };
        },
      };
    },
  };
  let status = 200;
  let body: any;
  const response = {
    status(code: number) { status = code; return this; },
    json(value: any) { body = value; return this; },
  };
  await proofSandboxIntroBookingHandler(pool as any, options.environment || env as any)(
    { dbUser: { id: options.actor || tutor }, body: { studentId: options.studentId || student } } as any,
    response as any,
  );
  return { status, body, queries, connected, released };
}

test("synthetic intro setup is restricted to the Capability Proof Preview", async () => {
  for (const environment of [
    { ...env, VERCEL_ENV: "production" },
    { ...env, SUPABASE_URL: "https://other.supabase.co" },
    { ...env, DATABASE_URL: "postgres://postgres.other:proof@aws-1-eu-central-2.pooler.supabase.com:6543/postgres" },
  ]) {
    const result = await invoke({ environment });
    assert.equal(result.status, 404);
    assert.equal(result.connected, false);
  }
});

test("synthetic intro setup validates the student and owned Sandbox assignment", async () => {
  const invalidId = await invoke({ studentId: "bad-id" });
  assert.equal(invalidId.status, 400);
  assert.equal(invalidId.connected, false);
  const unowned = await invoke({ owned: false });
  assert.equal(unowned.status, 404);
  assert.ok(unowned.queries.includes("ROLLBACK"));
  assert.equal(unowned.released, true);
});

test("synthetic intro setup only opens the assigned-to-intro booking gate", async () => {
  const ineligible = await invoke({ eligible: false });
  assert.equal(ineligible.status, 409);
  assert.ok(!ineligible.queries.some((query) => query.includes("INSERT INTO public.scheduled_sessions")));
  const result = await invoke();
  assert.equal(result.status, 200);
  assert.equal(result.body.session.id, "new-intro");
  assert.equal(result.body.syntheticParentAction, true);
  assert.ok(result.queries.some((query) => query.includes("'intro'")));
  assert.ok(result.queries.some((query) => query.includes("pending_tutor_confirmation")));
  assert.ok(result.queries.some((query) => query.includes("intro_session_booked")));
  assert.ok(!result.queries.some((query) => /trajectory|evaluation|coverage|concept_mastery|intro_session_drills/i.test(query)));
  assert.equal(result.released, true);
});

test("synthetic intro setup is idempotent and preserves the existing booking", async () => {
  const result = await invoke({ existing: true });
  assert.equal(result.status, 200);
  assert.equal(result.body.reused, true);
  assert.equal(result.body.session.id, "existing");
  assert.ok(!result.queries.some((query) => query.includes("INSERT INTO public.scheduled_sessions")));
});

test("failed synthetic intro setup rolls back and releases its transaction", async () => {
  const result = await invoke({ fail: true });
  assert.equal(result.status, 500);
  assert.ok(result.queries.includes("ROLLBACK"));
  assert.equal(result.released, true);
});
