import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const source = readFileSync(new URL("./sandboxRediagnosis.ts",import.meta.url),"utf8");

test("cross-mode submissions only capture after explicit protected feature activation",()=>{
 assert.match(source,/isSandboxCrossModeCaptureEnabled/);
 assert.match(source,/isSandboxCrossModeCaptureEnabled\(input\.tutorId\)/);
});
test("refresh retries acknowledge an existing immutable turn without replacing its original submission",()=>{
 assert.match(source,/ON CONFLICT \(tutor_assignment_id,form_id\) DO NOTHING/);
 assert.match(source,/JOIN private\.specialist_sandbox_live_evidence_truth/);
 assert.match(source,/t\.canonical_observations=\$18::jsonb/);
 assert.match(source,/t\.outcome_version=\$17/);
 assert.match(source,/alreadyRecorded: true as const/);
 assert.match(source,/The immutable turn already committed/);
 assert.doesNotMatch(source,/e\.specialist_submission=\$14::jsonb/);
 assert.doesNotMatch(source,/ON CONFLICT \(tutor_assignment_id,form_id\) DO UPDATE/);
});

test("conflicting immutable cross-mode replay cannot grant new capability evidence",()=>{
 const capture=source.indexOf('if (isSandboxCrossModeCaptureEnabled(input.tutorId))');
 const reject=source.indexOf('The previous Sandbox evidence record conflicts with this submission');
 const grant=source.indexOf('await insertCapabilityEvidence({',capture);
 assert.ok(capture>=0&&reject>capture&&grant>reject,
   "Captured truth must be verified before scoring the submitted capability.");
});

test("population capture remains restricted to owned synthetic Sandbox learners", () => {
 const access=source.slice(source.indexOf("async function assertSandboxAccess"),source.indexOf("const asArray"));
 assert.match(access,/s\.tutor_id = ta\.tutor_id/);
 assert.match(access,/modeAuthority\.mode !== "sandbox"/);
 assert.match(access,/!row\.is_sandbox_account/);
 const prepare=source.slice(source.indexOf("export async function prepareSandboxLiveEvidenceSimulation"),source.indexOf("export async function submitSandboxLiveEvidenceSimulation"));
 assert.match(prepare,/await assertSandboxAccess\(input\)/);
 const submit=source.slice(source.indexOf("export async function submitSandboxLiveEvidenceSimulation"));
 assert.ok(submit.indexOf("await prepareSandboxLiveEvidenceSimulation(input)")<submit.indexOf("if (isSandboxCrossModeCaptureEnabled(input.tutorId))"));
});
