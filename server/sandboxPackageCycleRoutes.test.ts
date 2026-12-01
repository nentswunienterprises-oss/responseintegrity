import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { normalizeSandboxCycleKey, selectAuthoritativeSandboxCycle } from "./sandboxPackageCycle";

const routes = readFileSync("server/routes.ts", "utf8");
const source = (begin: string, end: string) => {
  const start = routes.indexOf(begin);
  const stop = routes.indexOf(end, start + begin.length);
  assert.ok(start >= 0 && stop > start, "expected route boundary missing");
  return routes.slice(start, stop);
};

test("Sandbox package read chooses stored cycle, not current UTC month", () => {
  const src = source("async function getMonthlySessionQuotaSnapshot(", "type TrainingPackageQuotaAuthority =");
  assert.match(src, /isSandbox[\s\S]*SELECT \*[\s\S]*WHERE parent_id::text = \$1::text AND student_id::text = \$2::text[\s\S]*is_sandbox = TRUE[\s\S]*ORDER BY month_key DESC, created_at DESC[\s\S]*LIMIT 2/);
  assert.match(src, /selectAuthoritativeSandboxCycle\(result\.rows, options\.parentId, options\.studentId\)/);
  assert.match(src, /selectAuthoritativeSandboxCycle\(data, options\.parentId, options\.studentId\)/);
  assert.ok(src.includes("if (isSandbox && actualConsumed > sessionQuota) return null;"));
  assert.ok(src.includes("if (isSandbox && !verifySandboxCycleConsumption(row, actualConsumed)) {"));
  assert.ok(src.includes("if (actualConsumed < storedUsed) return null;"));
  assert.match(src, /UPDATE public\.membership_months[\s\S]*AND parent_id::text = \$4::text[\s\S]*AND student_id::text = \$5::text[\s\S]*AND is_sandbox = TRUE[\s\S]*AND status = 'active'[\s\S]*AND sessions_used <= \$1[\s\S]*AND session_quota = \$6[\s\S]*RETURNING \*/);
  assert.ok(src.includes("persistedRow = reconciled.rows[0] || null;"));
  assert.ok(src.includes("if (!persistedRow) return null;"));
  assert.ok(src.includes("if (!isSandbox && ("));
  assert.ok(src.includes("if (isSandboxContext === true) {"));
  const proofRead = source("  if (isSandboxContext === true) {", "  let { data: row } = await supabase");
  assert.doesNotMatch(proofRead, /\.insert\(|\.update\(|upsertMembershipMonth|recalculateMembershipMonthUsage/);
});

test("Preview Sandbox package authority uses the direct Proof DB session path", () => {
  const src = source("async function getMonthlySessionQuotaSnapshot(", "type TrainingPackageQuotaAuthority =");
  assert.match(
    src,
    /if \(isEmergencyDbMode\(\) \|\| \(options\.isSandboxContext === true && usesDirectProofSessionDatabase\(\)\)\)/,
  );
  assert.match(src, /if \(isSandboxContext === true\) \{/);
  assert.match(src, /selectAuthoritativeSandboxCycle\(result\.rows, options\.parentId, options\.studentId\)/);
  assert.ok(src.includes("if (isSandbox && actualConsumed > sessionQuota) return null;"));
  assert.match(src, /AND parent_id::text = \$4::text[\s\S]*AND student_id::text = \$5::text[\s\S]*AND is_sandbox = TRUE[\s\S]*AND status = 'active'[\s\S]*AND sessions_used <= \$1/);
});

test("real family retains calendar-month quota, payment logic, and reconciler", () => {
  const src = source("async function getMonthlySessionQuotaSnapshot(", "type TrainingPackageQuotaAuthority =");
  assert.ok(src.includes("AND month_key = $3 AND is_sandbox = FALSE"));
  assert.ok(src.includes('.eq("month_key", monthKey)'));
  assert.ok(src.includes("if (!isSandbox && ("));
  assert.match(src, /!isSandbox[\s\S]*UPDATE public\.membership_months/);
});

test("Specialist quota and launch authority resolve through shared package getter", () => {
  const getter = source("async function getTrainingPackageQuotaAuthority(", "function trainingPackageQuotaMessage(");
  assert.match(getter, /getMonthlySessionQuotaSnapshot\(/);
  assert.match(getter, /String\(options\.operationalMode \|\| ""\)\.trim\(\)\.toLowerCase\(\) === "sandbox"/);
  const tutor = source('"/api/tutor/students/:studentId/training-sessions"', '"/api/tutor/students/:studentId/training-sessions",');
  assert.match(tutor, /requireRole\(\["tutor"\]\)/);
  assert.match(tutor, /Student does not belong to this tutor/);
  assert.match(tutor, /getTrainingPackageQuotaAuthority\(/);
  assert.match(tutor, /applyTrainingPackageQuotaToLaunch/);
});

test("Sandbox cycle identifiers are canonicalized without using them as expiry dates", () => {
  const upsert = source("async function upsertMembershipMonth(", "async function recalculateMembershipMonthUsage(");
  assert.match(upsert, /getMonthStartIso\(options\.monthStartIso\)/);
  assert.match(upsert, /const monthKey = toMonthKey\(normalizedMonthStartIso\)/);
  assert.match(upsert, /sequence key, not an expiry boundary tied to the real calendar/);
});

test("Commercial and Sandbox booking both enforce the active package cadence", () => {
  const booking = source(
    'app.post("/api/parent/training-sessions/schedule-week"',
    'app.post("/api/parent/training-sessions/respond"',
  );
  assert.ok(booking.includes("const packageWeeklyTarget = packageSessionQuota === 16"));
  assert.ok(booking.includes("packageSessionQuota === 12"));
  assert.ok(booking.includes("packageSessionQuota === 8"));
  assert.ok(booking.includes("planned_sessions_per_week"));
  assert.ok(booking.includes("parsedSlots.length !== expectedWeeklySessions"));
  assert.ok(!booking.includes("if (rawSlots.length !== 2)"));
  assert.ok(!booking.includes("const packageWeeklyTarget = isSandboxContext"));
  // Sandbox simulation remains isolated from Commercial live-calendar rules.
  assert.ok(booking.includes("if (!isSandboxContext)"));
  assert.ok(booking.includes("const nowMs = Date.now()"));
  assert.ok(booking.includes("AND ($5::boolean = TRUE OR scheduled_time >= $6::timestamptz)"));
  assert.ok(booking.includes("existingQuery = existingQuery.gte(\"scheduled_time\""));
  assert.ok(booking.includes("Simulated package exhausted"));
});

test("parent renewal is explicit, not triggered by calendar rollover", () => {
  const snippet = source('app.post("/api/parent/payments/renew"', "let existingRenewalPaymentQuery");
  assert.match(snippet, /if \(useSandbox\)/);
  assert.match(snippet, /if \(!monthlyQuota\)/);
  assert.match(snippet, /nextSandboxCycleKey\(monthlyQuota\.month_key\)/);
  assert.match(snippet, /monthKey = nextCycleKey/);
});

test("Sandbox usage evidence and reconciliation remain student-scoped and guarded", () => {
  const src = source("async function getMonthlySessionQuotaSnapshot(", "type TrainingPackageQuotaAuthority =");
  assert.match(src, /AND student_id::text = \$2::text/);
  assert.match(src, /AND is_sandbox = TRUE/);
  assert.match(src, /COALESCE\(ARRAY_AGG\(usage_key\), ARRAY\[\]::text\[\]\)/);
  assert.match(src, /completedKeys\.has/);
  const reconciliation = src.slice(src.indexOf("const reconciled = await pool.query("), src.indexOf("if (!isSandbox && (", src.indexOf("const reconciled = await pool.query(")));
  assert.match(reconciliation, /WHERE id::text = \$3::text/);
  assert.match(reconciliation, /AND parent_id::text = \$4::text/);
  assert.match(reconciliation, /AND student_id::text = \$5::text/);
  assert.match(reconciliation, /AND is_sandbox = TRUE/);
  assert.match(reconciliation, /AND status = 'active'/);
  assert.match(reconciliation, /AND sessions_used <= \$1/);
  assert.match(reconciliation, /AND session_quota = \$6/);
  assert.match(reconciliation, /if \(!persistedRow\) return null;/);
});

test("Sandbox simulated completion and renewal windows are not capped by the actual clock", () => {
  const src = source("async function getMonthlySessionQuotaSnapshot(", "type TrainingPackageQuotaAuthority =");
  assert.ok(src.includes('const evidenceUpperBoundIso = isSandbox ? "9999-12-31T23:59:59.999Z" : nowIso'));
  assert.ok(src.includes('const nextMonthIso = isSandbox ? evidenceUpperBoundIso : nextMonth.toISOString()'));
  assert.ok(src.includes('activatedAt && activatedAt < cycleStartIso'));
  assert.ok(src.includes('usageWindowStart, evidenceUpperBoundIso'));
});

test("Sandbox billing reconciler includes completed future-dated simulated events", () => {
  const src = source("async function recalculateMembershipMonthUsage(", "async function recordSessionBillingEvent(");
  assert.ok(src.includes('const evidenceUpperBoundIso = options.isSandbox'));
  assert.match(src, /\.lt\("scheduled_time", evidenceUpperBoundIso\)/);
  assert.match(src, /\.lt\("submitted_at", evidenceUpperBoundIso\)/);
  assert.match(src, /\.lt\("effective_at", evidenceUpperBoundIso\)/);
});

test("Sandbox Specialist feed includes simulated past sessions and completed lessons in the active week", () => {
  const tutor = source(
    '"/api/tutor/students/:studentId/training-sessions"',
    '"/api/tutor/students/:studentId/training-sessions",',
  );
  assert.match(tutor, /const isSandboxTraining = String\(operationalMode \|\| ""\)\.trim\(\)\.toLowerCase\(\) === "sandbox"/);
  assert.match(tutor, /\(\$3::boolean = TRUE OR scheduled_time >= NOW\(\) - INTERVAL '2 hours'\)/);
  assert.match(tutor, /LIMIT \$3/);
  assert.match(tutor, /if \(!isSandboxTraining\) \{[\s\S]*?currentSessionsQuery = currentSessionsQuery\.gte\("scheduled_time"/);
  assert.match(tutor, /\.limit\(isSandboxTraining \? 100 : 1\)/);
});

test("Sandbox parent feed exposes simulated past bookings and preserves credit when cancelling them", () => {
  const parentFeed = source(
    'app.get("/api/parent/training-sessions"',
    'app.post("/api/parent/training-sessions/schedule-week"',
  );
  assert.match(parentFeed, /const isSandboxContext = isSandboxPaymentEnrollment\(enrollment\)/);
  assert.match(parentFeed, /AND \(\$\$\{sandboxTimeFilterParameter\}::boolean = TRUE OR scheduled_time >= NOW\(\) - INTERVAL '2 hours'\)/);
  assert.match(parentFeed, /if \(!isSandboxContext\) \{[\s\S]*currentQuery = currentQuery\.gte\("scheduled_time", currentTrainingSessionFloor\)/);
  assert.match(parentFeed, /Sandbox timestamps are simulated and may be older than the wall/);

  const parentRespond = source(
    'app.post("/api/parent/training-sessions/respond"',
    'const PHASE_ORDER: TopicPhase[]',
  );
  assert.match(parentRespond, /isSandboxContext: operationalMode === "sandbox"/);
  assert.match(routes, /options\.isSandboxContext && responsibleActorRole === "parent"[\s\S]*getSandboxParentCancellationBilling\(\)/);
});

test("Preview fixture retains the simulated cycle and does not grant another month", () => {
  const preview = readFileSync("server/proofSandboxCommercialState.ts", "utf8");
  const lookup = preview.slice(
    preview.indexOf("const now = new Date();"),
    preview.indexOf("const usageEvents = await loadUsageEvents("),
  );
  assert.ok(lookup.includes("selectAuthoritativeSandboxCycle(existingCycles, parentId, studentId)"));
  assert.ok(lookup.includes('.eq("is_sandbox", true)'));
  assert.ok(lookup.includes('.order("month_key", { ascending: false })'));
  assert.ok(lookup.includes("if (!membership)"));
  assert.ok(lookup.includes('reason: "membership_unavailable"'));
  assert.ok(lookup.includes('String(membership.month_key) + "T00:00:00.000Z"'));
  assert.doesNotMatch(lookup, /\.eq\("month_key",\s*monthKey\)/);
  assert.doesNotMatch(lookup, /\.insert\(|\.update\(/);
  assert.ok(preview.includes('normalize(process.env.VERCEL_ENV) !== "preview"'));
  assert.ok(preview.includes('const evidenceUpperBoundIso = "9999-12-31T23:59:59.999Z"'));
  assert.ok(preview.includes("loadUsageEvents(parentId, studentId, cycleStartIso, evidenceUpperBoundIso)"));
  assert.ok(preview.includes("deriveSyntheticRenewalBoundary(usageEvents, intendedUsed, nowIso)"));
  assert.ok(preview.includes("currentCycleRenewal"));
  assert.ok(preview.includes('.eq("enrollment_id", enrollmentId)'));
  assert.ok(preview.includes('.eq("student_id", studentId)'));
  const usageLoader = preview.slice(
    preview.indexOf("async function loadUsageEvents("),
    preview.indexOf("async function upsertSyntheticPaidPayment("),
  );
  assert.match(usageLoader, /\.eq\("student_id", studentId\)/);
  assert.match(usageLoader, /\.eq\("parent_id", parentId\)/);
  assert.ok(preview.includes('normalize(process.env.VERCEL_ENV) !== "preview"'));

});


test("targeted re-diagnosis consumes a package session only after scoped completed evidence", () => {
  const source = readFileSync("server/evidenceCompleteDiagnosisRoutes.ts", "utf8");
  const begin = source.indexOf("async function completeScheduledTrainingSessionAfterDiagnosis(");
  const finish = source.indexOf("const canonicalJson = canonicalizeEvidenceJson;", begin);
  assert.ok(begin >= 0 && finish > begin);
  const completion = source.slice(begin, finish);
  assert.match(completion, /await client\.query\("BEGIN"\)/);
  assert.match(completion, /FOR UPDATE OF session/);
  assert.match(completion, /enrollment\.is_sandbox_account/);
  assert.match(completion, /status === "scheduled"/);
  assert.match(completion, /Sandbox targeted re-diagnosis requires a confirmed package lesson/);
  assert.match(completion, /enrollment_parent_id/);
  assert.match(completion, /enrollment_tutor_id/);
  assert.match(completion, /run\.status = 'completed'/);
  assert.match(completion, /run\.activity_kind = 'targeted_rediagnosis'/);
  assert.match(completion, /public\.intro_session_drills/);
  assert.match(completion, /public\.response_integrity_evidence_ledger/);
  assert.match(completion, /selectAuthoritativeSandboxCycle/);
  assert.match(completion, /existingConsumption\.rows\.length === 0/);
  assert.match(completion, /sandbox_targeted_rediagnosis_completed/);
  assert.match(completion, /'consume', 1/);
  assert.match(completion, /WHERE NOT EXISTS/);
  assert.match(completion, /sessions_used = sessions_used \+ 1/);
  assert.match(completion, /sessions_remaining = sessions_remaining - 1/);
  assert.match(completion, /'training_progression_earned', FALSE/);
  assert.match(completion, /'specialist_accrual_eligible', FALSE/);
  assert.match(completion, /await client\.query\("COMMIT"\)/);
  assert.match(completion, /await client\.query\("ROLLBACK"\)/);
  assert.doesNotMatch(completion, /INSERT INTO public\.membership_months|UPDATE public\.specialist_package_payouts|specialist_earned_amount/);
  const callback = source.slice(source.indexOf("sessionResult.activityKind ==="));
  assert.match(callback, /completeScheduledTrainingSessionAfterDiagnosis\(/);
  assert.match(callback, /runId,/);
  const retry = source.slice(source.indexOf('if (existingRun.status === "completed")'));
  assert.match(retry, /completeScheduledTrainingSessionAfterDiagnosis\(\{/);
  assert.match(retry, /completedAt: existingRun.completed_at \|\| null,[\s\S]*?runId,/);
});


test("legacy activation-date cycle key retains the existing active package quota", () => {
  assert.equal(normalizeSandboxCycleKey("2026-11-09"), "2026-11-01");
  assert.equal(normalizeSandboxCycleKey("2026-02-30"), null);
  const selected = selectAuthoritativeSandboxCycle([{
    id: "student-6-cycle",
    parent_id: "parent-6",
    student_id: "student-6",
    is_sandbox: true,
    month_key: "2026-11-09",
    status: "active",
    session_quota: 12,
    sessions_used: 0,
    sessions_remaining: 12,
  }], "parent-6", "student-6");
  assert.ok(selected);
  assert.equal(selected.month_key, "2026-11-01");
  assert.equal(selected.session_quota, 12);
  assert.equal(selected.sessions_remaining, 12);
});

test("legacy and canonical keys for the same month are treated as duplicate cycles", () => {
  const selected = selectAuthoritativeSandboxCycle([
    { parent_id: "p", student_id: "s", is_sandbox: true, month_key: "2026-11-09", status: "active", session_quota: 12, sessions_used: 0, sessions_remaining: 12 },
    { parent_id: "p", student_id: "s", is_sandbox: true, month_key: "2026-11-01", status: "active", session_quota: 12, sessions_used: 0, sessions_remaining: 12 },
  ], "p", "s");
  assert.equal(selected, null);
});


test("Sandbox renewal allocation prefers billing-event time when an event exists", () => {
  const src = source("async function recalculateMembershipMonthUsage(", "async function getMonthlySessionQuotaSnapshot(");
  assert.match(src, /\.gte\("scheduled_time", usageWindowStart\)[\s\S]*\.lt\("scheduled_time", evidenceUpperBoundIso\)/);
  assert.match(src, /sandboxBillingEventTimesBySession/);
  assert.match(src, /billingTimes\.some\(\(effectiveAt\) => effectiveAt >= usageWindowStart && effectiveAt < evidenceUpperBoundIso\)/);
  const direct = source("const usageResult = await pool.query(", "const eventResult = isSandbox");
  assert.match(direct, /s\.scheduled_time >= \$3::timestamptz[\s\S]*in_window\.effective_at >= \$3::timestamptz/);
  assert.match(direct, /NOT EXISTS \([\s\S]*any_cycle\.is_sandbox = TRUE/);
  assert.match(direct, /usageWindowStart, evidenceUpperBoundIso, isSandbox/);
});
