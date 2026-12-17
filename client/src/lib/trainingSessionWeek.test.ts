import assert from "node:assert/strict";
import test from "node:test";
import { getLaunchableSandboxTrainingSessions, getPendingTutorConfirmationSessions, getTrainingSessionWeekKey, isScheduledTrainingSessionUpcoming } from "./trainingSessionWeek";

test("uses the saved IANA timezone when assigning a session to its Monday week", () => {
  assert.equal(getTrainingSessionWeekKey("2026-11-08T22:30:00.000Z", "Africa/Johannesburg"), "2026-11-09");
  assert.equal(getTrainingSessionWeekKey("2026-11-08T22:30:00.000Z", "UTC"), "2026-11-02");
});

test("invalid session dates return no week key and invalid zones fall back safely", () => {
  assert.equal(getTrainingSessionWeekKey("not-a-date", "Africa/Johannesburg"), null);
  assert.equal(getTrainingSessionWeekKey("2026-11-08T22:30:00.000Z", "Not/A_Zone"), "2026-11-09");
});

test("past confirmed bookings are not treated as upcoming lessons", () => {
  const now = Date.parse("2026-11-12T09:00:00.000Z");
  assert.equal(isScheduledTrainingSessionUpcoming("2026-10-02T13:00:00.000Z", now), false);
  assert.equal(isScheduledTrainingSessionUpcoming("2026-10-28T13:00:00.000Z", now), false);
  assert.equal(isScheduledTrainingSessionUpcoming("2026-11-13T13:00:00.000Z", now), true);
});

test("missing and invalid scheduled timestamps cannot launch as upcoming lessons", () => {
  const now = Date.parse("2026-11-12T09:00:00.000Z");
  assert.equal(isScheduledTrainingSessionUpcoming(null, now), false);
  assert.equal(isScheduledTrainingSessionUpcoming("not-a-date", now), false);
});

test("Sandbox launch eligibility follows dual confirmation and remaining quota, not scheduled timestamps", () => {
  const sessions = [
    { id: "superseded-confirmed", status: "confirmed", scheduled_time: "2026-10-02T13:00:00.000Z", parent_confirmed: true, tutor_confirmed: true },
    { id: "completed", status: "completed", scheduled_time: "2026-10-29T13:00:00.000Z", parent_confirmed: true, tutor_confirmed: true },
    { id: "past-confirmed-after-completion", status: "confirmed", scheduled_time: "2026-11-16T13:00:00.000Z", parent_confirmed: true, tutor_confirmed: true },
    { id: "future-parent-only", status: "pending_tutor_confirmation", scheduled_time: "2027-01-02T13:00:00.000Z", parent_confirmed: true, tutor_confirmed: false },
    { id: "cancelled", status: "cancelled", parent_confirmed: true, tutor_confirmed: true },
    { id: "future-confirmed", status: "ready", scheduled_time: "2027-01-02T13:00:00.000Z", parent_confirmed: true, tutor_confirmed: true },
  ];

  assert.deepEqual(
    getLaunchableSandboxTrainingSessions(sessions).map((session) => session.id),
    ["superseded-confirmed", "past-confirmed-after-completion", "future-confirmed"],
  );
  assert.deepEqual(
    getLaunchableSandboxTrainingSessions(sessions, 1).map((session) => session.id),
    ["superseded-confirmed"],
  );
  assert.deepEqual(getLaunchableSandboxTrainingSessions(sessions, 0), []);
  // The ordinary Training eligibility predicate remains time-bound.
  assert.equal(isScheduledTrainingSessionUpcoming(sessions[2].scheduled_time, Date.parse("2026-12-03T00:00:00.000Z")), false);
});

test("pending Specialist confirmations include bookings outside the active training week", () => {
  const sessions = [
    { id: "this-week", status: "pending_tutor_confirmation", scheduled_time: "2026-11-12T13:00:00.000Z" },
    { id: "next-week", status: "pending_tutor_confirmation", scheduled_time: "2026-11-16T13:00:00.000Z" },
    { id: "later", status: "pending_tutor_confirmation", scheduled_time: "2026-11-23T13:00:00.000Z" },
    { id: "confirmed-next-week", status: "confirmed", scheduled_time: "2026-11-16T15:00:00.000Z" },
    { id: "cancelled-next-week", status: "cancelled", scheduled_time: "2026-11-16T17:00:00.000Z" },
  ];

  assert.deepEqual(
    getPendingTutorConfirmationSessions(sessions).map((session) => session.id),
    ["this-week", "next-week", "later"],
  );
  assert.deepEqual(getPendingTutorConfirmationSessions(null), []);
});
