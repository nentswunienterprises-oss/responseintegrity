# COO Test Account Controller

Implementation status: draft; database provisioning and browser acceptance remain required before deployment.

The COO dashboard can prepare a fresh synthetic Specialist or Parent at a selected checkpoint. It preserves earlier test accounts rather than resetting evidence. Specialist presets span Transformation through Certified Live. Parent presets span registration, enrollment, Diagnosis, payment, Handover and active Training.

The server requires a non-production runtime and matching database/API identities on an allowlisted Proof project. The private fixture registry records the actor, request ID, account, preset version and setup status. Repeating a successful request ID returns the same account. Credentials are passed to Supabase Auth and never stored in the fixture registry. Failed setup rolls back transactional database changes and attempts Auth cleanup.

Synthetic prerequisites are setup baselines, not observed qualification or acceptance proof. Sandbox readiness merges explicitly identified synthetic baseline events with later native observations; new errors continue to invalidate readiness. Practicals completion baselines require pinned proof versions. Production cannot load these baselines. Test accounts display a synthetic-account banner.

Apply migrations/20261216090840_coo_test_account_controller.sql to the isolated Proof database before testing. No production migration or deployment has been performed.

Validation completed: 18 focused tests across test-account fixtures, Practical entry and Practical completion. Outstanding: provisioning against the current Proof schema, every Parent continuation, all eight Specialist native pages, authentication cleanup under partial failure, full TypeScript/build and browser acceptance. Do not use this draft as evidence that those journeys pass.

Proof provisioning update: applied `proof_controller_prerequisite_columns` and `coo_test_account_controller` to project `jftlxeacphvbnhbsbpxc`. The additive prerequisite migration adds four parent enrollment fields and six Trial window/extension fields. Readback confirmed the six immediate enrollment/window prerequisite columns. Native provisioning and browser acceptance remain outstanding; these migrations alone do not establish a working release.
