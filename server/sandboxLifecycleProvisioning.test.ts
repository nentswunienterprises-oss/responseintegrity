import assert from "node:assert/strict";
import test from "node:test";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

test("Sandbox lifecycle promotion invokes the three-account provisioning reconciler", () => {
  const route = readFileSync(resolve(process.cwd(), "server/routes/capabilityEngine.ts"), "utf8");
  assert.match(route, /ensureVisibleSandboxStudentsForTutor/);
  assert.match(route, /progression\?\.mode === "sandbox"/);
  assert.match(route, /sandboxProvisioning/);
  assert.ok(route.includes('state.stageGate.mode === "sandbox"'));
  assert.match(route, /ensureEmergencyAuthUserIdentity/);
  assert.equal((route.match(/ensureEmergencyAuthUserIdentity\(pool, String\(dbUser\.id\)\)/g) || []).length, 2);
});

test("Sandbox account reconciliation is serialized per Specialist", () => {
  const source = readFileSync(resolve(process.cwd(), "server/routes.ts"), "utf8");
  assert.match(source, /withSandboxProvisionLock\s*\(/);
  assert.ok(source.includes("{ transactionScoped: true }"));
  assert.match(source, /autoProvisionSandboxAccountsForTutorUnlocked/);
  assert.match(source, /export async function ensureVisibleSandboxStudentsForTutor/);
});

test("COO Sandbox provisioning is capped at the three-student target without reusing detached identities", () => {
  const source = readFileSync(resolve(process.cwd(), "server/routes.ts"), "utf8");
  assert.match(source, /\/api\/coo\/tutors\/:tutorId\/provision-fresh-sandbox-account/);
  assert.match(source, /const targetCount = SANDBOX_REQUIRED_ACCOUNT_COUNT;/);
  assert.match(source, /\{ reuseDetached: false \}/);
  assert.match(source, /options\.reuseDetached === false/);
  assert.match(source, /awaiting Specialist acceptance/);
  assert.match(source, /three-student target/);
  assert.doesNotMatch(source, /rosterCount \+ 1/);
});
