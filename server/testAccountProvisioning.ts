import { randomUUID } from "crypto";
import type { Pool } from "pg";
import { PARENT_TEST_STATES, SPECIALIST_TEST_STATES, specialistTestStateIndex, testPreset, type TestAccountRole } from "../shared/testAccountPresets";
import { getCapabilityTrainingAssessmentPlan } from "../shared/capabilityTrainingSequencing";
import { getCapabilityDeepDiveBlueprint } from "../shared/capabilityBlueprint";
import { CAPABILITY_PRACTICAL_PROOFS } from "../shared/capabilityPracticalEvidence";
import { evaluateSandboxQualification } from "../shared/sandboxQualificationPolicy";
import { sandboxQualificationEvidenceFingerprint } from "./sandboxQualificationFingerprint";
import { fixtureQualificationEvents, testAccountControllerEnabled, type FixtureDb, type TestAccountFixture } from "./testAccountFixtures";
import { loadTutorOnboardingDocument, TUTOR_ONBOARDING_DOCUMENTS } from "./tutorOnboardingDocuments";

export type TestAccountRequest = { requestId: string; role: TestAccountRole; state: string; label: string; email: string; password: string };
const synthetic = "Synthetic test setup — not observed performance or acceptance evidence";
const json = (v: unknown) => JSON.stringify(v);
const past = (days: number, now: Date) => new Date(now.getTime() - days * 86400000).toISOString();

// Table and column names come exclusively from the literals below. Values stay parameterized.
export async function insertFixtureRow(db: FixtureDb, table: string, row: Record<string, unknown>) {
  if (!/^(public\.)?[a-z_]+$/.test(table) || Object.keys(row).some(k => !/^[a-z_0-9]+$/.test(k))) throw new Error("Invalid fixture insert target");
  const columns = Object.keys(row);
  await db.query(`INSERT INTO ${table} (${columns.join(",")}) VALUES (${columns.map((_, i) => `$${i + 1}`).join(",")})`, Object.values(row));
}

async function seedUser(db: FixtureDb, id: string, email: string, role: string, label: string) {
  await db.query(`INSERT INTO public.users(id,email,role,name,first_name,last_name,verified)
    VALUES ($1,$2,$3,$4,'Test',$5,true)
    ON CONFLICT (id) DO UPDATE SET name=EXCLUDED.name,first_name=EXCLUDED.first_name,last_name=EXCLUDED.last_name,role=EXCLUDED.role,verified=true
    WHERE users.email=EXCLUDED.email`, [id, email, role, `Test ${label}`, label]);
}

async function seedDocumentation(db: FixtureDb, userId: string, email: string, label: string, actorId: string, now: Date) {
  const applicationId = randomUUID();
  const application: Record<string, unknown> = {
    id: applicationId, user_id: userId, full_name: `Test ${label}`, age: 25, phone: "0000000000", email,
    city: "Proof", completed_matric: "yes", math_level: "core", current_situation: "other", interest_reason: synthetic,
    helped_before: "yes", student_dont_get: synthetic, pressure_story: synthetic, pressure_response: ["calm"], panic_cause: synthetic,
    discipline_reason: synthetic, repeat_mistake_response: synthetic, tt_meaning: synthetic, structure_preference: "structure",
    hours_per_week: "10", available_afternoon: "yes", final_reason: synthetic, commitment: "yes", status: "approved",
    reviewed_by: actorId, reviewed_at: now.toISOString(), onboarding_completed_at: now.toISOString(), document_submission_step: 6,
    documents_status: json(Object.fromEntries([1,2,3,4,5,6].map(n => [n, "approved"]))),
  };
  for (let n = 1; n <= 6; n++) {
    application[`doc_${n}_submission_verified`] = true;
    application[`doc_${n}_submission_verified_by`] = actorId;
    application[`doc_${n}_submission_verified_at`] = now.toISOString();
  }
  await insertFixtureRow(db, "public.tutor_applications", application);
  for (const definition of TUTOR_ONBOARDING_DOCUMENTS.filter(d => d.requiresAcceptance)) {
    const doc = await loadTutorOnboardingDocument(definition.step);
    await insertFixtureRow(db, "public.tutor_onboarding_acceptances", {
      id: randomUUID(), application_id: applicationId, user_id: userId, document_step: doc.step, document_code: doc.code,
      document_title: doc.title, document_version: doc.version, document_snapshot: doc.content, document_checksum: doc.contentHash,
      typed_full_name: `Test ${label}`, account_email: email, source_flow: "synthetic_test_setup_v1",
      form_snapshot_json: json({ syntheticTestSetup: true, acceptanceEvidence: false }),
    });
  }
  return applicationId;
}

export async function seedSpecialist(db: FixtureDb, f: TestAccountFixture, actorId: string, email: string, label: string, now: Date) {
  const index = specialistTestStateIndex(f.state);
  if (index < 0) throw new Error("Unknown Specialist test state");
  const preset = SPECIALIST_TEST_STATES[index];
  const podId = randomUUID(), tdId = randomUUID();
  const assignmentId = f.assignment_id!;
  await seedUser(db, tdId, `test-td-${f.id}@proof.responseintegrity.co.za`, "td", `${label} TD`);
  await insertFixtureRow(db, "public.pods", { id: podId, pod_name: `Test ${label}`, td_id: tdId, pod_type: "training", status: "active" });
  await insertFixtureRow(db, "public.tutor_assignments", {
    id: assignmentId, tutor_id: f.user_id, pod_id: podId, student_count: 0,
    operational_mode: preset.mode, certification_status: "passed",
  });
  const applicationId = await seedDocumentation(db, f.user_id, email, label, actorId, now);
  await insertFixtureRow(db, "public.specialist_development_pathways", {
    id: randomUUID(), tutor_id: f.user_id, application_id: applicationId, tutor_assignment_id: assignmentId,
    status: index === 7 ? "completed" : "active", started_at: past(1, now),
    standard_ends_at: new Date(now.getTime() + 74 * 86400000).toISOString(),
    maximum_ends_at: new Date(now.getTime() + 89 * 86400000).toISOString(),
    completed_at: index === 7 ? now.toISOString() : null,
  });
  const plan = getCapabilityTrainingAssessmentPlan({ curriculumVersion: "v2" });
  const completed = index === 0 ? [] : index >= 3 ? plan : plan.filter(p => p.coveredDeepDiveKeys.every(k =>
    ["topic_conditioning", "clarity", "structured_execution", "controlled_discomfort", "time_pressure_stability"].includes(k)));
  const banks = await db.query(`SELECT * FROM private.specialist_capability_assessment_configs WHERE active=true`);
  const bankPins: Record<string, number> = {};
  for (const [i, entry] of completed.entries()) {
    const config = banks.rows.find(b => b.assessment_key === entry.assessmentKey && !b.review_mode);
    if (!config) throw Object.assign(new Error(`Required active assessment bank unavailable: ${entry.assessmentKey}`), { code: "TEST_BANK_UNAVAILABLE" });
    bankPins[entry.assessmentKey] = Number(config.bank_version);
    const results = entry.coveredDeepDiveKeys.flatMap(key => getCapabilityDeepDiveBlueprint(key).competencyKeys.map(competencyKey => ({
      questionKey: `test-fixture:${key}:${competencyKey}`, competencyKey, deepDiveKey: key, correct: true, criticalFail: false,
      selectedOptionKeys: [], correctOptionKeys: [], explanation: synthetic,
    })));
    await insertFixtureRow(db, "public.specialist_capability_assessment_attempts", {
      id: randomUUID(), tutor_assignment_id: assignmentId, tutor_id: f.user_id, assessment_key: entry.assessmentKey,
      bank_version: config.bank_version, attempt_number: 1, form_id: `test-fixture:${f.id}:${entry.assessmentKey}`,
      form_item_keys: json(results.map(r => r.questionKey)), assessment_deep_dive_key: config.assessment_deep_dive_key,
      evidence_kind: entry.evidenceKind, covered_deep_dive_keys: json(entry.coveredDeepDiveKeys),
      pass_threshold_percent: config.pass_threshold_percent, total_questions: results.length, correct_questions: results.length,
      percent: 100, passed: true, responses: json({ syntheticTestSetup: true, fixtureId: f.id }), question_results: json(results),
      completed_at: new Date(now.getTime() - (30 - i * 0.1) * 86400000).toISOString(),
    });
  }
  const completedKeys = new Set(completed.flatMap(p => p.coveredDeepDiveKeys));
  const modules = new Map<string, any>();
  const allKeys = [...new Set(plan.flatMap(p => p.coveredDeepDiveKeys))];
  for (const key of allKeys) {
    const bp = getCapabilityDeepDiveBlueprint(key);
    const done = completedKeys.has(key);
    await insertFixtureRow(db, "public.tutor_battle_test_deep_dive_progress", {
      id: randomUUID(), tutor_assignment_id: assignmentId, tutor_id: f.user_id, phase_key: key, title: bp.title,
      module_key: bp.moduleKey, module_title: bp.moduleKey.replaceAll("_", " "),
      historical_state: done ? "completed" : "in_progress", current_health_state: done ? "locked" : "drift",
      current_streak: done ? 3 : 0, latest_score: done ? 100 : null, completed_at: done ? now.toISOString() : null,
      last_tested_at: done ? now.toISOString() : null, attempts_count: done ? 3 : 0,
    });
    const module = modules.get(bp.moduleKey) || { moduleKey: bp.moduleKey, title: bp.moduleKey.replaceAll("_", " "), completedCount: 0, totalCount: 0 };
    module.totalCount++; if (done) module.completedCount++; modules.set(bp.moduleKey, module);
  }
  await insertFixtureRow(db, "public.tutor_battle_test_statuses", {
    id: randomUUID(), tutor_assignment_id: assignmentId, tutor_id: f.user_id, mode: preset.mode,
    module_progress: json([...modules.values()].map(m => ({ ...m, completed: m.completedCount === m.totalCount }))), next_battle_tests: "[]",
  });
  const bank = (await db.query(`SELECT bank_key,bank_version,capability_policy FROM private.specialist_sandbox_environment_banks
    WHERE active=true AND COALESCE((capability_policy->>'runtimeEligible')::boolean,true)=true ORDER BY bank_version DESC LIMIT 1`)).rows[0];
  if (index >= 1 && !bank?.capability_policy) throw Object.assign(new Error("Active Sandbox bank unavailable"), { code: "TEST_BANK_UNAVAILABLE" });
  Object.assign(f.baseline, { podId, tdId, bankKey: bank?.bank_key, bankVersion: Number(bank?.bank_version), assessmentBanks: bankPins,
    practicalProofVersions: Object.fromEntries(CAPABILITY_PRACTICAL_PROOFS.map(p => [p.key, p.version])) });
  if (index >= 4) {
    const events = fixtureQualificationEvents(f);
    const qualification = evaluateSandboxQualification(events, { activated: true, policyVersion: 2 });
    if (!qualification.qualificationReady) throw new Error("Synthetic graduation prerequisites failed validation");
    const snapshot = { practicalsReady: true, policyStatus: bank.capability_policy.status, policyVersion: bank.capability_policy.policyVersion,
      bankKey: bank.bank_key, bankVersion: Number(bank.bank_version), qualification: {
        ...qualification, evidenceFingerprint: sandboxQualificationEvidenceFingerprint(qualification.policyId, qualification.policyVersion, events),
      }, syntheticTestSetup: true };
    if (snapshot.policyStatus !== "approved") throw Object.assign(new Error("Approved Sandbox capability policy required"), { code: "TEST_BANK_UNAVAILABLE" });
    await insertFixtureRow(db, "public.tutor_sandbox_mock_assessments", {
      id: randomUUID(), tutor_id: f.user_id, tutor_assignment_id: assignmentId, decision: "passed", assessed_by_user_id: tdId,
      evidence_note: synthetic, checklist: json({ assessment_version: 2, assessment_owner: "td", next_stage: "practicals", capability_snapshot: snapshot }),
    });
  }
  return { index, tdId };
}

export async function seedParent(db: FixtureDb, parentId: string, email: string, label: string, state: string, tutorId: string | null, f: TestAccountFixture, now: Date) {
  const index = PARENT_TEST_STATES.findIndex(p => p.key === state);
  if (index < 0) throw new Error("Unknown Parent test state");
  await insertFixtureRow(db, "public.parents", { user_id: parentId, onboarding_type: "commercial" });
  if (index === 0) return { parentId, enrollmentId: null, studentId: null };
  const enrollmentId = randomUUID(), studentId = index >= 2 ? randomUUID() : null;
  const at = now.toISOString();
  const step = ["", "awaiting_assignment", "intro_session_booked", "proposal_sent", "handover_session_booked", "active_training"][index];
  await insertFixtureRow(db, "public.parent_enrollments", {
    id: enrollmentId, user_id: parentId, parent_full_name: `Sandbox Test ${label}`, parent_phone: "0000000000", parent_email: email,
    parent_city: "Proof", student_full_name: `Sandbox Test ${label} Student`, student_grade: "6", school_name: "Synthetic Test School",
    previous_tutoring: "no", internet_access: "yes", parent_motivation: synthetic, is_sandbox_account: true,
    demand_flow_version: 0, status: index === 1 ? "awaiting_assignment" : index === 2 ? "assigned" : index === 3 ? "proposal_sent" : "session_booked",
    current_step: step, assigned_tutor_id: index >= 2 ? tutorId : null, assigned_student_id: studentId,
    package_key: "monthly_8", package_sessions: 8, planned_sessions_per_week: 2,
  });
  if (!studentId) return { parentId, enrollmentId, studentId };
  const handoverComplete = index >= 5;
  const profile = { syntheticTestSetup: { fixtureId: f.id }, workflow: {
    diagnosisCompletedAt: index >= 3 ? at : null, handoverRequiredAt: index >= 4 ? at : null,
    handoverCompletedAt: handoverComplete ? at : null,
  } };
  const concept = index >= 3 ? { Fractions: { phase: "Clarity", stability: "Low", history: [{ date: at, phase: "Clarity", stability: "Low", source: "synthetic_test_setup_v1" }] } } : {};
  await insertFixtureRow(db, "public.students", { id: studentId, name: `Sandbox Test ${label} Student`, grade: "6", tutor_id: tutorId,
    parent_contact: email, parent_enrollment_id: enrollmentId, personal_profile: json(profile), concept_mastery: json(concept), session_progress: 0 });
  f.baseline.studentIds = [...(f.baseline.studentIds || []), studentId];
  if (index >= 3) {
    const proposalId = randomUUID();
    await insertFixtureRow(db, "public.onboarding_proposals", { id: proposalId, enrollment_id: enrollmentId, tutor_id: tutorId, student_id: studentId,
      current_topics: "Fractions", topic_conditioning_topic: "Fractions", topic_conditioning_entry_phase: "Clarity", topic_conditioning_stability: "Low",
      recommended_plan: "Premium", justification: synthetic, tutor_notes: synthetic, sent_at: at,
      accepted_at: index >= 4 ? at : null, parent_code: randomUUID().replaceAll("-", "").slice(0,8).toUpperCase(),
    });
    await db.query(`UPDATE public.parent_enrollments SET proposal_id=$2,proposal_sent_at=$3 WHERE id=$1`, [enrollmentId, proposalId, at]);
    await insertFixtureRow(db, "public.payment_transactions", {
      id: randomUUID(), parent_id: parentId, enrollment_id: enrollmentId, proposal_id: proposalId, student_id: studentId, tutor_id: tutorId,
      provider: "payfast", merchant_reference: `test-fixture-${f.id}-${parentId}`, plan: "Premium", amount: 1600, currency: "ZAR",
      payment_status: index >= 4 ? "paid" : "pending", payment_date: index >= 4 ? at : null, paid_at: index >= 4 ? at : null,
      tutor_share: 1040, platform_share: 560, package_key: "monthly_8", package_sessions: 8, planned_sessions_per_week: 2, session_price: 200,
      item_name: "Synthetic test package", item_description: synthetic,
      raw_payload: json({ payfast_mode: "sandbox", sandbox_checkout: true, proof_fixture: true, processor_charge_occurred: false, fixtureId: f.id }),
    });
  }
  if (index >= 4) {
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString().slice(0,10);
    await insertFixtureRow(db, "public.membership_months", { id: randomUUID(), parent_id: parentId, student_id: studentId,
      enrollment_id: enrollmentId, month_start: month, month_key: month, session_quota: 8, sessions_used: 0, sessions_remaining: 8, is_sandbox: true, status: "active" });
  }
  const sessionType = index === 2 ? "intro" : index === 4 ? "handover" : index === 5 ? "training" : null;
  if (sessionType) await insertFixtureRow(db, "public.scheduled_sessions", {
    id: randomUUID(), parent_id: parentId, tutor_id: tutorId, student_id: studentId,
    scheduled_time: new Date(now.getTime() + 30 * 60000).toISOString(), scheduled_end: new Date(now.getTime() + 90 * 60000).toISOString(),
    timezone: "Africa/Johannesburg", type: sessionType, status: "confirmed", parent_confirmed: true, tutor_confirmed: true,
  });
  return { parentId, enrollmentId, studentId };
}

async function seedTrial(db: FixtureDb, f: TestAccountFixture, actorId: string, label: string, now: Date) {
  const caseId = randomUUID(), certified = f.state === "certified_live", started = past(30, now);
  await insertFixtureRow(db, "public.tutor_trial_cases", {
    id: caseId, tutor_id: f.user_id, tutor_assignment_id: f.assignment_id, status: certified ? "certified" : "reviewable", risk_state: "clear",
    started_at: started, window_started_at: past(29, now), window_ends_at: new Date(now.getTime() + 6 * 86400000).toISOString(),
    reviewable_at: now.toISOString(), closed_at: certified ? now.toISOString() : null, created_by_user_id: actorId,
  });
  for (let family = 0; family < 2; family++) {
    const parentId = randomUUID(), email = `test-trial-${family}-${f.id}@proof.responseintegrity.co.za`;
    await seedUser(db, parentId, email, "parent", `${label} Trial ${family + 1}`);
    const p = await seedParent(db, parentId, email, `${label} Trial ${family + 1}`, "active_training", f.user_id, f, now);
    const placementId = randomUUID();
    await insertFixtureRow(db, "public.tutor_trial_placements", { id: placementId, case_id: caseId, enrollment_id: p.enrollmentId, parent_id: parentId,
      student_id: p.studentId, family_key: `test-fixture:${f.id}:family-${family}`, status: "completed", required_session_count: 9,
      feedback_state: "received", feedback_note: synthetic, testimonial_permission: "declined", started_at: started, created_by_user_id: actorId });
    const sessionIds: string[] = [];
    for (let i = 0; i < 9; i++) {
      const sessionId = randomUUID(), at = past(29 - i * 3, now);
      sessionIds.push(sessionId);
      await insertFixtureRow(db, "public.scheduled_sessions", { id: sessionId, parent_id: parentId, tutor_id: f.user_id, student_id: p.studentId,
        scheduled_time: at, type: "training", status: "completed", parent_confirmed: true, tutor_confirmed: true, updated_at: at });
      await insertFixtureRow(db, "public.intro_session_drills", { id: randomUUID(), student_id: p.studentId, tutor_id: f.user_id, scheduled_session_id: sessionId,
        drill: json({ syntheticTestSetup: true, fixtureId: f.id, drillType: "training", note: synthetic }), submitted_at: at });
    }
    for (let i = 0; i < 5; i++) await insertFixtureRow(db, "public.parent_reports", { id: randomUUID(), tutor_id: f.user_id, student_id: p.studentId, parent_id: parentId,
      report_type: i === 4 ? "monthly" : "weekly", report_window_key: `test-fixture:${f.id}:${family}:${i}`, summary: json({ syntheticTestSetup: true, sourceSessionIds: sessionIds, note: synthetic }), sent_at: now.toISOString() });
    await insertFixtureRow(db, "public.tutor_trial_reviews", { id: randomUUID(), placement_id: placementId, outcome_classification: "positive", decision: "positive", evidence_note: synthetic, reviewed_by_user_id: actorId });
  }
  if (certified) await insertFixtureRow(db, "public.tutor_certification_decisions", { id: randomUUID(), case_id: caseId, decision: "certified", rationale: synthetic, idempotency_key: `test-fixture:${f.id}`, decided_by_user_id: actorId });
  f.baseline.trialCaseId = caseId;
}

export async function provisionTestAccount(pool: Pool, auth: any, actorId: string, input: TestAccountRequest, now = new Date()) {
  if (!testAccountControllerEnabled()) throw Object.assign(new Error("Not found"), { status: 404 });
  const preset = testPreset(input.role, input.state);
  if (!preset) throw Object.assign(new Error("Unknown account state"), { status: 400 });
  const email = input.email.trim().toLowerCase();
  const existingFixture = (await pool.query(`SELECT id,role,state,label,email,status,user_id,assignment_id,created_by_user_id,baseline
    FROM private.test_account_fixtures WHERE id=$1`, [input.requestId])).rows[0];
  if (existingFixture) {
    if (existingFixture.created_by_user_id !== actorId || existingFixture.role !== input.role || existingFixture.state !== input.state ||
        existingFixture.label !== input.label || existingFixture.email !== email) throw Object.assign(new Error("Request ID already used"), { status: 409 });
    if (existingFixture.status !== "ready") throw Object.assign(new Error("This setup is pending or failed. Inspect its status before creating another account."), { status: 409 });
    return publicFixtureReceipt(existingFixture);
  }
  const existingUser = await pool.query(`SELECT id FROM public.users WHERE lower(email)=$1 LIMIT 1`, [email]);
  if (existingUser.rows.length) throw Object.assign(new Error("That email is already used by a Proof account. Choose a different email."), { status: 409 });
  let reserved: any;
  try {
    reserved = await pool.query(`INSERT INTO private.test_account_fixtures(id,created_by_user_id,role,state,label,email,status,created_at)
      VALUES($1,$2,$3,$4,$5,$6,'provisioning',$7) ON CONFLICT(id) DO NOTHING RETURNING *`,
      [input.requestId, actorId, input.role, input.state, input.label, email, now.toISOString()]);
  } catch (error) {
    if ((error as any)?.code === "23505" && (error as any)?.constraint === "test_account_fixtures_email_key") {
      throw Object.assign(new Error("That email is already reserved for a Proof test setup. Choose a different email."), { status: 409 });
    }
    throw error;
  }
  if (!reserved.rows[0]) {
    const previous = (await pool.query(`SELECT id,role,state,label,email,status,user_id,assignment_id,created_by_user_id,baseline FROM private.test_account_fixtures WHERE id=$1`, [input.requestId])).rows[0];
    if (!previous || previous.created_by_user_id !== actorId || previous.role !== input.role || previous.state !== input.state || previous.label !== input.label || previous.email !== email) throw Object.assign(new Error("Request ID already used"), { status: 409 });
    if (previous.status !== "ready") throw Object.assign(new Error("This setup is pending or failed. Inspect its status before creating another account."), { status: 409 });
    return publicFixtureReceipt(previous);
  }
  let authId: string | null = null;
  let client: any;
  try {
    const userId = randomUUID();
    const created = await auth.createUser({ id: userId, email, password: input.password, email_confirm: true,
      app_metadata: { proof_persona: true, synthetic_test_account: true, fixture_id: input.requestId },
      user_metadata: { first_name: "Test", last_name: input.label, name: `Test ${input.label}` } });
    if (created.error) {
      const authError = created.error as { code?: string; message?: string };
      if (authError.code === "email_exists" || /already registered/i.test(authError.message || "")) {
        throw Object.assign(new Error("That email is already registered in Proof. Choose a different email."), { status: 409, code: "TEST_EMAIL_IN_USE" });
      }
      throw Object.assign(new Error("Test authentication identity could not be created"), { code: "TEST_AUTH_FAILED" });
    }
    authId = created.data?.user?.id ?? null;
    if (authId !== userId || created.data?.user?.email?.toLowerCase() !== email) throw Object.assign(new Error("Test authentication identity could not be created"), { code: "TEST_AUTH_FAILED" });
    client = await pool.connect();
    await client.query("BEGIN");
    await seedUser(client, userId, email, input.role, input.label);
    const f: TestAccountFixture = { id: input.requestId, user_id: userId, role: input.role, state: input.state,
      assignment_id: input.role === "tutor" ? randomUUID() : null, created_at: now, baseline: { syntheticTestSetup: true, acceptanceEvidence: false } };
    if (input.role === "tutor") {
      await seedSpecialist(client, f, actorId, email, input.label, now);
      if (specialistTestStateIndex(input.state) >= 6) await seedTrial(client, f, actorId, input.label, now);
    } else {
      let tutorId: string | null = null;
      if (PARENT_TEST_STATES.findIndex(p => p.key === input.state) >= 2) {
        tutorId = randomUUID();
        const tutorEmail = `test-support-${input.requestId}@proof.responseintegrity.co.za`;
        await seedUser(client, tutorId, tutorEmail, "tutor", `${input.label} Specialist`);
        const support: TestAccountFixture = { ...f, user_id: tutorId, role: "tutor", state: "certified_live", assignment_id: randomUUID(), baseline: {} };
        await seedSpecialist(client, support, actorId, tutorEmail, `${input.label} Specialist`, now);
        f.baseline.supportTutorId = tutorId;
      }
      Object.assign(f.baseline, await seedParent(client, userId, email, input.label, input.state, tutorId, f, now));
    }
    await client.query(`UPDATE private.test_account_fixtures SET user_id=$2,assignment_id=$3,baseline=$4::jsonb,status='ready',updated_at=now() WHERE id=$1`, [f.id, userId, f.assignment_id, json(f.baseline)]);
    await client.query("COMMIT");
    return publicFixtureReceipt({ ...f, email, label: input.label, status: "ready" });
  } catch (error) {
    if (client) await client.query("ROLLBACK").catch(() => {});
    let cleanupFailed = false;
    if (authId) { try { const cleanup = await auth.deleteUser(authId); cleanupFailed = !!cleanup.error; } catch { cleanupFailed = true; } }
    if ((error as any)?.status === 409 && !authId) {
      await pool.query("DELETE FROM private.test_account_fixtures WHERE id=$1 AND status = 'provisioning' AND user_id IS NULL", [input.requestId]);
      throw error;
    }
    await pool.query(`UPDATE private.test_account_fixtures SET status='failed',user_id=$2,failure_code=$3,updated_at=now() WHERE id=$1`,
      [input.requestId, cleanupFailed ? authId : null, cleanupFailed ? "AUTH_CLEANUP_REQUIRED" : "SETUP_FAILED"]);
    if ((error as any)?.status === 409) throw error;
    throw Object.assign(new Error(cleanupFailed ? "Setup failed; test identity cleanup requires attention." : "Test account setup failed. No completed account was published."), { status: 503 });
  } finally { client?.release(); }
}

export function publicFixtureReceipt(row: any) {
  return { id: row.id, role: row.role, state: row.state, label: row.label, email: row.email, status: row.status,
    userId: row.user_id || null, assignmentId: row.assignment_id || null, createdAt: row.created_at,
    next: testPreset(row.role, row.state)?.next, prerequisites: testPreset(row.role, row.state)?.prerequisites,
    syntheticTestSetup: true, acceptanceEvidence: false,
    loginPath: "/login" };
}
