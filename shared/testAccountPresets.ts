export const SPECIALIST_TEST_STATES = [
  { key: "transformation", label: "Transformation qualification", mode: "training", next: "Complete Transformation qualification", prerequisites: ["Approved onboarding and documentation", "Assigned test Pod and TD"] },
  { key: "sandbox_coverage", label: "Sandbox: unmet Development Coverage", mode: "sandbox", next: "Earn Development Coverage", prerequisites: ["Transformation qualification"] },
  { key: "remaining_deep_dives", label: "Complete Development Coverage: remaining Deep Dives unfinished", mode: "sandbox", next: "Complete remaining Deep Dives", prerequisites: ["Transformation qualification", "Development Coverage"] },
  { key: "sandbox_graduation", label: "Complete Deep Dives: final Sandbox graduation unfinished", mode: "sandbox", next: "Complete the eight-session final graduation run", prerequisites: ["Transformation qualification", "Development Coverage", "All remaining Deep Dives"] },
  { key: "practicals_ready", label: "Sandbox graduated: Practicals-ready", mode: "sandbox", next: "Complete Practicals", prerequisites: ["All Deep Dives", "Development Coverage", "Eight clean phase-balanced sessions", "Test TD readiness approval"] },
  { key: "trial_ready", label: "Trial-ready", mode: "trial", next: "Receive qualified Trial family assignments", prerequisites: ["Sandbox graduation", "Three approved Practicals", "Test TD Practicals completion approval", "No Sandbox students assigned"] },
  { key: "certification", label: "Certification", mode: "trial", next: "Review the certification decision", prerequisites: ["Practicals complete", "Two test Trial families", "Nine sessions per family", "Required reports, feedback and positive reviews"] },
  { key: "certified_live", label: "Certified Live", mode: "certified_live", next: "Inspect the Certified Live experience", prerequisites: ["All preceding stages", "Test certification decision"] },
] as const;

export const PARENT_TEST_STATES = [
  { key: "registered", label: "Registered: enrollment unfinished", next: "Complete enrollment", prerequisites: ["Verified Parent account"] },
  { key: "enrollment", label: "Enrollment: awaiting assignment", next: "Assign a Specialist", prerequisites: ["Completed enrollment"] },
  { key: "diagnosis", label: "Diagnosis-ready", next: "Complete Diagnosis", prerequisites: ["Enrollment", "Accepted test Specialist assignment", "Confirmed Diagnosis booking"] },
  { key: "payment", label: "Proposal accepted: payment pending", next: "Complete test payment", prerequisites: ["Enrollment", "Diagnosis", "Proposal"] },
  { key: "handover", label: "Handover-ready", next: "Complete Handover", prerequisites: ["Enrollment", "Diagnosis", "Accepted proposal", "Synthetic payment", "Confirmed Handover booking"] },
  { key: "active_training", label: "Active Training", next: "Inspect Training and scheduling", prerequisites: ["Enrollment", "Diagnosis", "Accepted proposal", "Synthetic payment", "Handover", "Confirmed Training booking"] },
] as const;

export type SpecialistTestState = typeof SPECIALIST_TEST_STATES[number]["key"];
export type ParentTestState = typeof PARENT_TEST_STATES[number]["key"];
export type TestAccountRole = "tutor" | "parent";
export function testPreset(role: TestAccountRole, key: string) {
  return (role === "tutor" ? SPECIALIST_TEST_STATES : PARENT_TEST_STATES).find(p => p.key === key);
}
export function specialistTestStateIndex(key: string) {
  return SPECIALIST_TEST_STATES.findIndex(p => p.key === key);
}
