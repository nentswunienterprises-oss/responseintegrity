import assert from "node:assert/strict";
import test from "node:test";
import { canParentBookIntroSession } from "./parentIntroBookingEligibility.ts";

test("parent may book while an assigned tutor is awaiting acceptance", () => {
  assert.equal(canParentBookIntroSession({
    hasAssignedTutor: true,
    enrollmentStatus: "awaiting_tutor_acceptance",
    isHandoverFlow: false,
  }), true);
});

test("parent may book after assignment is accepted", () => {
  assert.equal(canParentBookIntroSession({
    hasAssignedTutor: true,
    enrollmentStatus: "assigned",
    isHandoverFlow: false,
  }), true);
});

test("parent cannot reopen intro booking after a proposal is sent", () => {
  assert.equal(canParentBookIntroSession({
    hasAssignedTutor: true,
    enrollmentStatus: "proposal_sent",
    isHandoverFlow: false,
  }), false);
});

test("handover booking remains available with an assigned tutor", () => {
  assert.equal(canParentBookIntroSession({
    hasAssignedTutor: true,
    enrollmentStatus: "proposal_sent",
    isHandoverFlow: true,
  }), true);
});

test("booking requires an assigned tutor, including for handovers", () => {
  assert.equal(canParentBookIntroSession({
    hasAssignedTutor: false,
    enrollmentStatus: "assigned",
    isHandoverFlow: true,
  }), false);
});
