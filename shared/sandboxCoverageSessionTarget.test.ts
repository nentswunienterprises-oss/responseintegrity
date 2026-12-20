import assert from "node:assert/strict";
import test from "node:test";
import {
  getSandboxCoverageSessionStatus,
  SANDBOX_COVERAGE_ESCALATION_SESSIONS,
  SANDBOX_COVERAGE_TARGET_SESSIONS,
} from "./sandboxQualificationPolicy";

test("Sandbox coverage session target preserves completion and escalation states", () => {
  assert.equal(SANDBOX_COVERAGE_TARGET_SESSIONS, 14);
  assert.equal(SANDBOX_COVERAGE_ESCALATION_SESSIONS, 16);
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: 13, coverageComplete: false }), "within_target");
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: 14, coverageComplete: false }), "target_passed");
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: 15, coverageComplete: false }), "target_passed");
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: 16, coverageComplete: false }), "escalation_due");
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: 16, coverageComplete: true }), "complete");
});

test("invalid completed-session values do not trigger a false escalation", () => {
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: Number.NaN, coverageComplete: false }), "within_target");
  assert.equal(getSandboxCoverageSessionStatus({ completedSessions: -3, coverageComplete: false }), "within_target");
});
