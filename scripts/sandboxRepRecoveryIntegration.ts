import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import { SANDBOX_CAPABILITY_LAYERS } from "../shared/sandboxEnvironment";
import { SANDBOX_DEVELOPMENT_PLAN_V1, SANDBOX_RECOVERY_CONTINUATION_V1, SANDBOX_VISIBLE_TRAINING_TIMING_V1 } from "../shared/sandboxDevelopmentPlan";
import { selectSandboxBehaviorProfileSeed, resolveSandboxBehaviorProfile } from "../shared/sandboxBehaviorProfiles";
import {
  getDrillSchemaDefinitionByVersion,
  getFieldDefinitionsForRep,
  getRepPurposeId,
} from "../shared/responseIntegrityDrillRegistry";

const url = new URL(process.env.QUALIFICATION_TEST_DATABASE_URL || "");
assert.ok(["127.0.0.1", "localhost", "[::1]"].includes(url.hostname));
assert.equal(url.pathname, "/sandbox_qualification_ci");
url.searchParams.set("sslmode", "disable");
const admin = new pg.Client({ connectionString: url.href });
await admin.connect();
const database = "sandbox_rep_recovery_" + randomBytes(6).toString("hex");
await admin.query("CREATE DATABASE " + database);
url.pathname = "/" + database;
const fixture = new pg.Client({ connectionString: url.href });
await fixture.connect();

process.env.DATABASE_URL = url.href;
process.env.SUPABASE_URL = "http://127.0.0.1";
process.env.SUPABASE_ANON_KEY = "synthetic-local-only";
process.env.SANDBOX_FORM_SECRET = "synthetic-local-only";
process.env.RI_SANDBOX_PREPARATION_CAPTURE_V1 = "true";
const { pool, sessionPool } = await import("../server/db");
const {
  prepareSandboxEnvironment, recordSandboxPreparation, getSandboxSessionPreparationPreview,
  submitSandboxEnvironmentRep, getSandboxCapabilityReadiness, initializeSandboxNativeEvidenceTrajectory,
} = await import("../server/sandboxEnvironment");

const fixtures = {
  incident: { studentId: "incident", scheduledSessionId: "incident-lesson", phase: "Clarity" },
  open: { studentId: "open", scheduledSessionId: "open-lesson", phase: "Structured Execution" },
  other: { studentId: "other", scheduledSessionId: "other-lesson", phase: "Structured Execution" },
} as const;
const bankKey = "sandbox_stateful_environment";
type Runner = typeof fixtures[keyof typeof fixtures];
const runnerInput = (runner: Runner) => ({
  tutorAssignmentId: "assignment", tutorId: "specialist",
  studentId: runner.studentId, scheduledSessionId: runner.scheduledSessionId, topic: "Fractions",
});

async function formFor(runner: Runner) {
  const form = await prepareSandboxEnvironment(runnerInput(runner));
  assert.equal(form.status, "rep_ready");
  return form;
}

async function prepare(runner: Runner) {
  const input = runnerInput(runner);
  const preview = await getSandboxSessionPreparationPreview(input);
  assert.ok("planFingerprint" in preview && preview.planFingerprint);
  return recordSandboxPreparation({
    ...input,
    attestedPhase: preview.prescribedPhase,
    planFingerprint: preview.planFingerprint,
    problemPrepared: true, conditionsReviewed: true, evidencePlanReviewed: true,
  });
}

async function submissionFor(runner: Runner, form: Awaited<ReturnType<typeof formFor>>) {
  // Fixture-only read. The Specialist endpoint never receives canonical truth.
  const selected = await fixture.query(
    `SELECT o.definition
       FROM private.specialist_sandbox_rep_prescriptions p
       JOIN private.specialist_sandbox_rep_outcomes o ON o.public_ref=p.outcome_ref
      WHERE p.form_id=$1`, [form.eventFormId]);
  const { projectSandboxOutcomeToCurrentTrainingContract } = await import("../shared/sandboxEnvironment");
  const outcome = projectSandboxOutcomeToCurrentTrainingContract(selected.rows[0].definition, 1, 2);
  return {
    ...runnerInput(runner),
    bankVersion: form.bankVersion, trajectoryId: form.trajectoryId,
    eventSequence: form.eventSequence, eventFormId: form.eventFormId,
    submission: {
      interventionEvent: "none" as const,
      observations: outcome.canonicalObservations,
      prerequisiteSentinel: outcome.canonicalPrerequisiteSentinel,
    },
  };
}

async function assertStoredCount(studentId: string, expected: number) {
  const result = await fixture.query(
    `SELECT tr.completed_rep_count, COUNT(r.id)::int AS events, COUNT(t.event_id)::int AS truth
       FROM public.specialist_sandbox_trajectories tr
       LEFT JOIN public.specialist_sandbox_rep_events r ON r.trajectory_id=tr.id
       LEFT JOIN private.specialist_sandbox_rep_event_truth t ON t.event_id=r.id
      WHERE tr.student_id=$1 GROUP BY tr.id`, [studentId]);
  assert.deepEqual(result.rows[0], { completed_rep_count: expected, events: expected, truth: expected });
}

try {
  await fixture.query(`
    DO $$ BEGIN CREATE ROLE anon NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE authenticated NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    DO $$ BEGIN CREATE ROLE service_role NOLOGIN; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
    CREATE TABLE users (id varchar PRIMARY KEY);
    CREATE TABLE tutor_assignments (id varchar PRIMARY KEY, tutor_id varchar, operational_mode varchar);
    CREATE TABLE tutor_battle_test_statuses (tutor_assignment_id varchar, mode varchar);
    CREATE TABLE parent_enrollments (id varchar PRIMARY KEY, is_sandbox_account boolean, assigned_tutor_id varchar, status varchar);
    CREATE TABLE students (id varchar PRIMARY KEY, tutor_id varchar, name varchar, grade varchar,
      parent_enrollment_id varchar, concept_mastery jsonb, updated_at timestamptz);
    CREATE TABLE scheduled_sessions (id varchar PRIMARY KEY, parent_id varchar, tutor_id varchar,
      student_id varchar, type varchar, status varchar, attendance_status varchar,
      recording_status varchar, transcript_status varchar, updated_at timestamptz);
    CREATE TABLE session_billing_events (id varchar PRIMARY KEY DEFAULT gen_random_uuid()::text,
      session_id varchar, parent_id varchar, student_id varchar, enrollment_id varchar, event_type varchar,
      actor_role varchar, actor_id varchar, billing_impact varchar, credits_delta int, reason_codes jsonb,
      reason_note varchar, metadata jsonb, is_sandbox boolean, effective_at timestamptz, created_at timestamptz);
    CREATE TABLE membership_months (id varchar PRIMARY KEY, parent_id varchar, student_id varchar,
      is_sandbox boolean, status varchar, month_start date, updated_at timestamptz,
      session_quota int, sessions_used int, sessions_remaining int);
    CREATE TABLE response_integrity_diagnosis_runs (id varchar PRIMARY KEY, tutor_id varchar,
      student_id varchar, status varchar, session_context varchar, probe_history jsonb, decision jsonb,
      topic varchar, completed_at timestamptz);
    CREATE TABLE intro_session_drills (id varchar PRIMARY KEY, tutor_id varchar, student_id varchar,
      scheduled_session_id varchar, drill jsonb, submitted_at timestamptz);
  `);
  for (const filename of [
    "migrations/20260925_sandbox_v1r3_stateful_environment.sql",
    "migrations/20260925_sandbox_v1r4_per_student_trajectories.sql",
    "migrations/20261014013817_sandbox_topic_state_lanes.sql",
    "migrations/20261014013826_sandbox_progression_authority.sql",
    "migrations/20261014013834_sandbox_behavior_model_v2.sql",
    "docs/migration-proposals/20261015_sandbox_coverage_crossmode_evidence.sql",
    "docs/migration-proposals/20261026_sandbox_context_preparation_evidence.sql",
    "supabase/migrations/20261018194835_sandbox_preparation_plan_revisions.sql",
    "migrations/2026-09-23_response_integrity_tps_timer_authority.sql",
  ]) {
    await fixture.query(readFileSync(new URL("../" + filename, import.meta.url), "utf8"));
  }
  await fixture.query("BEGIN");
  await fixture.query(readFileSync(new URL("../migrations/20261209083000_sandbox_rep_prescriptions.sql", import.meta.url), "utf8"));
  await fixture.query("COMMIT");
  for (const role of ["anon", "authenticated"]) {
    const result = await fixture.query(
      "SELECT has_table_privilege($1, 'private.specialist_sandbox_rep_prescriptions', 'SELECT') AS can_read",
      [role]);
    assert.equal(result.rows[0].can_read, false);
  }

  const policy = {
    policyVersion: 1, status: "approved", nextStage: "practicals",
    minimumValidOpportunitiesByCapability: Object.fromEntries(SANDBOX_CAPABILITY_LAYERS.map(layer => [layer, 1])),
    breadth: {
      minimumDistinctPhases: 1, minimumDistinctSets: 1,
      minimumDistinctRepPositions: 1, minimumCompletedSessions: 1,
    },
  };
  await fixture.query(
    `INSERT INTO private.specialist_sandbox_environment_banks
      (bank_key,bank_version,title,target_outcomes_per_rep,minimum_outcomes_per_rep,
        maximum_outcomes_per_rep,capability_policy,active)
      VALUES ($1,4,'Synthetic test bank',6,6,6,$2,true)`, [bankKey, policy]);
  await fixture.query(`
    INSERT INTO users VALUES ('specialist');
    INSERT INTO tutor_assignments VALUES ('assignment','specialist','sandbox');
    INSERT INTO tutor_battle_test_statuses VALUES ('assignment','sandbox');
    INSERT INTO parent_enrollments VALUES ('synthetic',true,'specialist','assigned');
  `);
  for (const runner of Object.values(fixtures)) {
    const id = runner.studentId;
    await fixture.query(
      "INSERT INTO students VALUES ($1,'specialist',$1,'8','synthetic','{}',now())", [id]);
    await fixture.query(
      "INSERT INTO scheduled_sessions (id,parent_id,tutor_id,student_id,type,status) VALUES ($1,'parent','specialist',$2,'training','confirmed')",
      [runner.scheduledSessionId, id]);
    await fixture.query(
      `INSERT INTO public.specialist_sandbox_trajectories
        (id,tutor_assignment_id,tutor_id,student_id,bank_key,bank_version,specialist_phase,
         specialist_stability,active_topic_key)
       VALUES ($1,'assignment','specialist',$1,$2,4,$3,'Low','fractions')`, [id, bankKey, runner.phase]);
    await fixture.query(
      `INSERT INTO private.specialist_sandbox_trajectory_truth
        (trajectory_id,canonical_phase,canonical_stability,canonical_route,trajectory_seed,behavior_model_version,continuity_tags)
       VALUES ($1,$2,'Low','normal_training',$4,2,$3::jsonb)`,
      [id, runner.phase, JSON.stringify([SANDBOX_DEVELOPMENT_PLAN_V1]),
        runner.phase === "Clarity" ? "shared-fixture-seed" : selectSandboxBehaviorProfileSeed({
          baseSeed: "shared-retry-fixture", existingSeeds: [], preferredProfiles: ["fast_recovery"],
        })]);
  }
  await fixture.query(
    "INSERT INTO scheduled_sessions (id,parent_id,tutor_id,student_id,type,status) VALUES ('other-booking','parent','specialist','incident','training','confirmed')");
  await fixture.query("INSERT INTO membership_months VALUES ('package','parent','incident',true,'active',CURRENT_DATE,now(),8,0,8)");
  for (const phase of ["Clarity", "Structured Execution"] as const) {
    const schema = getDrillSchemaDefinitionByVersion("training", phase, 1)!;
    for (const set of schema.sets.filter(set => !set.modelingOnly)) {
      for (let repIndex = 0; repIndex < set.reps; repIndex++) {
        for (const pattern of [1, 2, 3, 4, 5, 6]) {
          const key = set.setId + ".rep_" + (repIndex + 1) + ".pattern_" + pattern;
          const canonicalObservations = Object.fromEntries(getFieldDefinitionsForRep(set, repIndex).map(field => [
            field.fieldKey, { optionId: getRepPurposeId(set, repIndex) + "." + field.dimensionId + ".option_1" },
          ]));
          const outcome = {
            key, version: 1, phase, setId: set.setId, repNumber: repIndex + 1,
            studentBehavior: "A synthetic response for regression testing.", weight: 1,
            trajectoryClass: phase === "Structured Execution" && pattern === 6 ? "breakdown"
              : phase === "Structured Execution" && pattern === 2 ? "near_stable" : "supported", canonicalObservations,
            ...(phase === "Structured Execution" && pattern === 6 ? { canonicalPrerequisiteSentinel: "held" } : {}),
          };
          await fixture.query(
            `INSERT INTO private.specialist_sandbox_rep_outcomes
              (bank_key,bank_version,outcome_key,outcome_version,phase,set_id,rep_number,definition)
             VALUES ($1,4,$2,1,$3,$4,$5,$6)`,
            [bankKey, key, phase, set.setId, repIndex + 1, outcome]);
        }
      }
    }
  }

  const incident = fixtures.incident;
  const loadTags = async (id: string) => (await fixture.query(
    "SELECT continuity_tags FROM private.specialist_sandbox_trajectory_truth WHERE trajectory_id=$1", [id]
  )).rows[0].continuity_tags as string[];
  const oldTags = await loadTags(incident.studentId);
  assert.ok(!oldTags.includes(SANDBOX_RECOVERY_CONTINUATION_V1));
  const unprepared = await formFor(incident);
  assert.deepEqual((await loadTags(incident.studentId)).sort(), [...oldTags,SANDBOX_RECOVERY_CONTINUATION_V1,SANDBOX_VISIBLE_TRAINING_TIMING_V1].sort());
  await assertStoredCount(incident.studentId,0);
  assert.equal(unprepared.rep.studentBehavior, "");
  assert.equal((await prepare(incident)).recorded, true);
  const ready = await formFor(incident);
  assert.equal(ready.eventFormId, unprepared.eventFormId);
  await assert.rejects(prepareSandboxEnvironment({ ...runnerInput(incident), topic: "Algebra", resumeOnly: true }),
    { status: 409, code: "SANDBOX_REP_STALE" });
  assert.equal((await formFor(incident)).eventFormId, ready.eventFormId);
  assert.ok(ready.rep.studentBehavior);
  const first = await submissionFor(incident, ready);
  await assert.rejects(submitSandboxEnvironmentRep({ ...first, scheduledSessionId: "other-booking" }),
    { status: 409, code: "SANDBOX_REP_STALE" });
  await assert.rejects(submitSandboxEnvironmentRep({ ...first, submission: { interventionEvent: "none", observations: {} } }),
    { status: 400 });
  await assertStoredCount(incident.studentId, 0);

  // The first successful response is deliberately discarded. The same form can recover its receipt.
  const [one, two] = await Promise.all([submitSandboxEnvironmentRep(first), submitSandboxEnvironmentRep(first)]);
  assert.deepEqual([one.replayed, two.replayed].sort(), [false, true]);
  assert.equal(one.eventId, two.eventId);
  assert.equal(one.nextEnvironment?.eventSequence, 2);
  assert.equal(two.nextEnvironment?.eventFormId, one.nextEnvironment?.eventFormId);
  await assertStoredCount(incident.studentId, 1);
  const field = ready.rep.fields[0];
  const differentOption = field.options.find(option =>
    option.optionId !== first.submission.observations[field.fieldKey].optionId);
  assert.ok(differentOption);
  const changed = { ...first, submission: {
    ...first.submission,
    observations: {
      ...first.submission.observations,
      [field.fieldKey]: { optionId: differentOption.optionId },
    },
  } };
  await assert.rejects(submitSandboxEnvironmentRep(changed),
    { status: 409, code: "SANDBOX_REP_ALREADY_RECORDED" });
  await assert.rejects(submitSandboxEnvironmentRep({ ...first, eventFormId: "obsolete-form" }),
    { status: 409, code: "SANDBOX_REP_STALE" });

  // Genuine same-position contract revision invalidates the open form.
  const beforeRevision = await formFor(incident);
  const obsolete = await submissionFor(incident, beforeRevision);
  await fixture.query(
    `UPDATE private.specialist_sandbox_rep_outcomes
        SET definition = jsonb_set(definition, '{weight}', '2')
      WHERE public_ref = (SELECT outcome_ref FROM private.specialist_sandbox_rep_prescriptions WHERE form_id=$1)`,
    [beforeRevision.eventFormId]);
  await assert.rejects(submitSandboxEnvironmentRep(obsolete), { status: 409, code: "SANDBOX_REP_STALE" });
  await assertStoredCount(incident.studentId, 1);

  for (let sequence = 2; sequence <= 5; sequence++) {
    const form = await formFor(incident);
    assert.equal(form.eventSequence, sequence);
    assert.equal((await submitSandboxEnvironmentRep(await submissionFor(incident, form))).replayed, false);
  }
  const finalSubmission = await submissionFor(incident, await formFor(incident));
  await fixture.query(`
    CREATE FUNCTION fail_session_truth() RETURNS trigger LANGUAGE plpgsql AS $$
      BEGIN RAISE EXCEPTION 'synthetic finalization failure'; END $$;
    CREATE TRIGGER fail_session_truth BEFORE INSERT ON private.specialist_sandbox_session_truth
      FOR EACH ROW EXECUTE FUNCTION fail_session_truth();
  `);
  await assert.rejects(submitSandboxEnvironmentRep(finalSubmission), /synthetic finalization failure/);
  await assertStoredCount(incident.studentId, 5);
  assert.equal((await fixture.query("SELECT sessions_used FROM membership_months")).rows[0].sessions_used, 0);
  assert.equal((await fixture.query("SELECT status FROM scheduled_sessions WHERE id='incident-lesson'")).rows[0].status, "confirmed");
  await fixture.query("DROP TRIGGER fail_session_truth ON private.specialist_sandbox_session_truth");
  const final = await submitSandboxEnvironmentRep(finalSubmission);
  assert.equal(final.sessionCompleted, true);
  const finalRetry = await submitSandboxEnvironmentRep(finalSubmission);
  assert.equal(finalRetry.eventId, final.eventId);
  assert.equal(finalRetry.replayed, true);
  assert.equal(finalRetry.nextEnvironment?.status, "session_complete");
  await assertStoredCount(incident.studentId, 6);
  assert.equal((await fixture.query("SELECT COUNT(*)::int AS count FROM specialist_sandbox_session_evaluations")).rows[0].count, 1);
  assert.equal((await fixture.query("SELECT sessions_used FROM membership_months")).rows[0].sessions_used, 1);
  assert.equal((await fixture.query("SELECT COUNT(*)::int AS count FROM session_billing_events")).rows[0].count, 1);

  const open = fixtures.open;
  const other = fixtures.other;
  await prepare(open);
  await prepare(other);
  const openForm = await formFor(open);
  const pending = await submissionFor(open, openForm);
  const otherSubmission = await submissionFor(other, await formFor(other));
  assert.equal(pending.submission.prerequisiteSentinel, "held");
  assert.equal(otherSubmission.submission.prerequisiteSentinel, "held");
  assert.deepEqual(pending.submission.observations, otherSubmission.submission.observations);
  // Test fixture represents an issued form from before the rollout. The
  // application cannot attach the schedule until this session has closed.
  await fixture.query(`UPDATE private.specialist_sandbox_trajectory_truth
      SET continuity_tags=continuity_tags-$2::text WHERE trajectory_id=$1`,
    [open.studentId,SANDBOX_RECOVERY_CONTINUATION_V1]);
  const openTagsBeforeResume = await loadTags(open.studentId);
  assert.ok(!openTagsBeforeResume.includes(SANDBOX_RECOVERY_CONTINUATION_V1));
  const otherSaved = await submitSandboxEnvironmentRep(otherSubmission);
  assert.equal(otherSaved.evidenceExact, true);
  const refreshedOpen = await formFor(open);
  assert.deepEqual(await loadTags(open.studentId),openTagsBeforeResume);
  assert.equal(refreshedOpen.eventFormId, openForm.eventFormId);
  assert.equal(refreshedOpen.rep.studentBehavior, openForm.rep.studentBehavior);
  assert.ok("qualification" in refreshedOpen.readiness);
  const requirement = refreshedOpen.readiness.qualification.coverageRequirements
    .find(item => item.key === "situation:prerequisite");
  assert.equal(requirement?.distinctCorrect, 1);
  const savedOpen = await submitSandboxEnvironmentRep(pending);
  assert.equal(savedOpen.evidenceExact, true);
  await assertStoredCount(open.studentId, 1);
  const next = await formFor(open);
  assert.equal(next.eventSequence, 2);
  assert.ok("qualification" in next.readiness);
  assert.equal(next.readiness.qualification.coverageRequirements
    .find(item => item.key === "situation:prerequisite")?.distinctCorrect, 1);
  const availability = await getSandboxCapabilityReadiness({ tutorAssignmentId: "assignment", tutorId: "specialist" });
  assert.ok("qualification" in availability && availability.qualification);
  assert.ok("prerequisiteRouteAvailability" in availability.qualification);
  assert.equal(availability.qualification.prerequisiteRouteAvailability.status, "available");
  assert.equal(availability.qualification.prerequisiteRouteAvailability.eligiblePhaseStudents, 2);
  assert.equal(availability.qualification.prerequisiteRouteAvailability.rosterCapacity, "established");
  await fixture.query("UPDATE scheduled_sessions SET status='completed' WHERE student_id IN ('open','other')");
  const noRoute = await getSandboxCapabilityReadiness({ tutorAssignmentId: "assignment", tutorId: "specialist" });
  assert.ok("qualification" in noRoute && noRoute.qualification);
  assert.ok("prerequisiteRouteAvailability" in noRoute.qualification);
  assert.equal(noRoute.qualification.prerequisiteRouteAvailability.status, "available");
  assert.equal(noRoute.qualification.prerequisiteRouteAvailability.eligiblePhaseStudents, 0);
  // Fixture-only contrast: no active profile with the scheduled challenge.
  // Production/Preview learner seeds are never rewritten by the application.
  const noChallengeSeed = selectSandboxBehaviorProfileSeed({
    baseSeed: "no-capacity-test", existingSeeds: [], preferredProfiles: ["quietly_strong"],
  });
  await fixture.query("UPDATE private.specialist_sandbox_trajectory_truth SET trajectory_seed=$1", [noChallengeSeed]);
  const deficit = await getSandboxCapabilityReadiness({ tutorAssignmentId: "assignment", tutorId: "specialist" });
  assert.ok("qualification" in deficit && deficit.qualification);
  assert.ok("prerequisiteRouteAvailability" in deficit.qualification);
  assert.equal(deficit.qualification.prerequisiteRouteAvailability.rosterCapacity, "additional_student_required");
  // An already-assigned but not yet linked student is a pending slot, not a
  // reason to provision another account.
  await fixture.query("INSERT INTO parent_enrollments VALUES ('pending',true,'specialist','awaiting_tutor_acceptance')");
  const pendingCapacity = await getSandboxCapabilityReadiness({ tutorAssignmentId: "assignment", tutorId: "specialist" });
  assert.ok("qualification" in pendingCapacity && pendingCapacity.qualification);
  assert.ok("prerequisiteRouteAvailability" in pendingCapacity.qualification);
  assert.equal(pendingCapacity.qualification.prerequisiteRouteAvailability.rosterCapacity, "uninitialized_student");
  // Exercise the actual first-allocation server path against a fresh student.
  // The existing synthetic students and their evidence remain unchanged.
  const beforeAllocation = await fixture.query("SELECT trajectory_id,trajectory_seed FROM private.specialist_sandbox_trajectory_truth ORDER BY trajectory_id");
  await fixture.query("INSERT INTO students VALUES ('fresh','specialist','fresh','8','pending','{}',now())");
  await fixture.query("INSERT INTO scheduled_sessions (id,parent_id,tutor_id,student_id,type,status) VALUES ('fresh-lesson','parent','specialist','fresh','training','confirmed')");
  // A new learner has no observed placement. Allocation is allowed, but
  // the native Training gate must still deny a lesson before Diagnosis.
  await assert.rejects(prepareSandboxEnvironment({
    tutorAssignmentId: "assignment", tutorId: "specialist", studentId: "fresh",
    scheduledSessionId: "fresh-lesson", topic: "Fractions",
  }), { status: 409, message: /no trustworthy observed Training state/ });
  const allocated = await fixture.query(
    `SELECT t.id AS trajectory_id, truth.trajectory_seed FROM public.specialist_sandbox_trajectories t
      JOIN private.specialist_sandbox_trajectory_truth truth ON truth.trajectory_id=t.id
     WHERE t.student_id='fresh' AND t.status='active'`);
  assert.equal(allocated.rows.length, 1);
  assert.equal(resolveSandboxBehaviorProfile(allocated.rows[0].trajectory_seed), "fast_recovery");
  const preserved = await fixture.query("SELECT trajectory_id,trajectory_seed FROM private.specialist_sandbox_trajectory_truth WHERE trajectory_id <> $1 ORDER BY trajectory_id", [allocated.rows[0].trajectory_id]);
  assert.deepEqual(preserved.rows, beforeAllocation.rows);
  const recoveredCapacity = await getSandboxCapabilityReadiness({ tutorAssignmentId: "assignment", tutorId: "specialist" });
  assert.ok("qualification" in recoveredCapacity && recoveredCapacity.qualification);
  assert.ok("prerequisiteRouteAvailability" in recoveredCapacity.qualification);
  assert.equal(recoveredCapacity.qualification.prerequisiteRouteAvailability.rosterCapacity, "established");
  assert.equal(recoveredCapacity.qualification.coverageRequirements.find(item => item.key === "situation:prerequisite")?.distinctCorrect, 1);
  // Reproduce sequential native entry setup before any training bookings.
  // This uses six independent synthetic assignments and does not seed any
  // scored evidence, profile seeds, preparation or qualification state.
  for (let account = 0; account < 6; account++) {
    const tutorId = `allocation-specialist-${account}`;
    const tutorAssignmentId = `allocation-assignment-${account}`;
    await fixture.query("INSERT INTO users VALUES ($1)", [tutorId]);
    await fixture.query("INSERT INTO tutor_assignments VALUES ($1,$2,'sandbox')", [tutorAssignmentId,tutorId]);
    await fixture.query("INSERT INTO tutor_battle_test_statuses VALUES ($1,'sandbox')", [tutorAssignmentId]);
    const studentIds: string[] = [];
    for (let student = 0; student < 6; student++) {
      const studentId = `allocation-student-${account}-${student}`;
      const enrollment = `allocation-enrollment-${account}-${student}`;
      await fixture.query("INSERT INTO parent_enrollments VALUES ($1,true,$2,'assigned')", [enrollment,tutorId]);
      await fixture.query("INSERT INTO students VALUES ($1,$2,$1,'8',$3,'{}',now())", [studentId,tutorId,enrollment]);
      studentIds.push(studentId);
      await initializeSandboxNativeEvidenceTrajectory({ tutorId, tutorAssignmentId, studentId });
      if (account === 0 && student === 0) {
        // Synthetic local fixture represents an older V4 identity that has not
        // opened a development lesson yet. Its seed still reserves authentic
        // roster breadth; subsequent allocation must not duplicate that profile.
        await fixture.query(`UPDATE private.specialist_sandbox_trajectory_truth truth
          SET continuity_tags=truth.continuity_tags-$2::text-$3::text-$4::text
          FROM public.specialist_sandbox_trajectories t
          WHERE t.id=truth.trajectory_id AND t.student_id=$1`,
           [studentId,SANDBOX_DEVELOPMENT_PLAN_V1,SANDBOX_RECOVERY_CONTINUATION_V1,SANDBOX_VISIBLE_TRAINING_TIMING_V1]);
      }
    }
    const readback = await fixture.query(`SELECT t.student_id, truth.trajectory_seed
      FROM public.specialist_sandbox_trajectories t JOIN private.specialist_sandbox_trajectory_truth truth ON truth.trajectory_id=t.id
      WHERE t.tutor_assignment_id=$1 AND t.tutor_id=$2 ORDER BY t.student_id`, [tutorAssignmentId,tutorId]);
    assert.deepEqual(readback.rows.map(row=>row.student_id),studentIds);
    assert.equal(new Set(readback.rows.map(row=>resolveSandboxBehaviorProfile(row.trajectory_seed))).size,6);
    assert.equal(readback.rows.map(row=>resolveSandboxBehaviorProfile(row.trajectory_seed)).filter(profile=>profile==='fast_recovery').length,1);
    const evidence = await fixture.query(`SELECT (SELECT count(*) FROM public.specialist_sandbox_rep_events WHERE tutor_assignment_id=$1)::int AS reps,
      (SELECT count(*) FROM public.specialist_sandbox_session_evaluations WHERE tutor_assignment_id=$1)::int AS sessions`,[tutorAssignmentId]);
    assert.deepEqual(evidence.rows[0],{reps:0,sessions:0});
  }
  console.log("Six isolated native entry allocations preserve six-profile breadth without booked lessons or scored evidence.");
  console.log("Sandbox rep recovery, route availability and native first-allocation roster capacity verified against isolated PostgreSQL.");
} finally {
  await Promise.all([fixture.end(), pool.end(), sessionPool.end()]);
  await admin.query("DROP DATABASE " + database);
  await admin.end();
}
