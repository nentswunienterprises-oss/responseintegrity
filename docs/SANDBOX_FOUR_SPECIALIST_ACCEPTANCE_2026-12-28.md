# Sandbox Coverage: Four-Specialist Acceptance Protocol

Status: approved design; native Proof execution pending
Date: 2026-12-28
Branch: feature/per-specialist-sandbox-coverage-targeting

## Objective

Demonstrate that the native Sandbox workflow can establish all 27 distinct V2 development-coverage evidence slots for four fresh Specialist assignments in a row, each by the Specialist's 16th completed booked Sandbox session, using three synthetic students per Specialist.

The 14-session mark is the efficiency aim. Session 16 is the acceptance checkpoint. It is never a system stop, eligibility cutoff, handoff, counter reset, or justification to manufacture evidence. If coverage is incomplete at 16, preserve the state and continue valid native routing; the run misses the target but must not be abandoned.

This is a bounded acceptance claim for the specified Proof configuration and profile matrix. Four passing runs do not establish a universal mathematical guarantee for every future Specialist, student, environment, or schedule. The system's continuation and evidence-integrity invariants remain required beyond this sample.

The separate eight-session final Sandbox graduation gate is out of scope.

## Scope boundary: product acceptance, not a Specialist stage

This protocol is a release acceptance test for the Sandbox coverage design and its implementation. It is not a stage, qualification, graduation condition, or extra workload for an individual Specialist. No production Specialist must complete four journeys, use three students, or meet this matrix as part of their own development pathway.

The four Specialist accounts are isolated synthetic test subjects. Their four-run streak answers whether this implementation is ready to merge and deploy. The 27-slot coverage requirement remains the Specialist's existing Sandbox development gate.

**Release rule:** keep the change unmerged from the production branch and do not deploy it to production until four consecutive valid Proof runs pass the criteria below. If a run fails or is inconclusive, preserve it, correct the cause, and restart the four-run streak. Passing this release gate does not change the Specialist-facing stage model.

## Fixed 27-slot contract

| Requirement family | Slots |
| --- | ---: |
| Modes: preparation, training, session closure, continuity, targeted re-diagnosis | 5 |
| Preparation contexts: Training and targeted re-diagnosis | 2 |
| Diagnosis preparation: one for each of four phases | 4 |
| Situations: two each for independent execution, conditional, breakdown, recovery, prerequisite, routing, state change, and timed pressure | 16 |
| **Total** | **27** |

Credit requires complete, technically valid, exact, condition-preserved evidence aligned to the canonical record. Opportunity identities must be distinct. Profile assignment, a booking, a session count, or phase progression alone earns no slot.

## Roster and profile matrix

Assign exactly three synthetic students to each fresh Specialist. All six authored response profiles appear twice across the four runs:

| Consecutive run | Student 1 | Student 2 | Student 3 |
| --- | --- | --- | --- |
| 1 | Clarity-fragile | Reassurance-seeking | Pressure-fragile |
| 2 | Fast-recovery | Uneven-performance | Quietly-strong |
| 3 | Clarity-fragile | Fast-recovery | Uneven-performance |
| 4 | Reassurance-seeking | Pressure-fragile | Quietly-strong |

Record the mapping before session 1. Do not change a student's profile after seeing outcomes. If setup evidence shows a profile was not actually applied, preserve and mark the run as invalid setup; repair setup and begin a new streak.

Each Specialist must have a fresh assignment-scoped 0/27 ledger. Prior sessions or evidence cannot contribute. A run is valid only after the Specialist UI shows the intended three owned Sandbox students, the correct profile mapping is independently verified, and the ledger shows zero slots and zero completed sessions.

## Setup boundary

Direct DB fixtures may create isolated test identities, Sandbox mode, synthetic parent/student setup records, profile setup, ownership, and ordinary booking prerequisites.

Fixtures must not write or alter ledgers, counters, diagnosis, simulated responses, trajectory state, evaluation, scores, session outcomes, canonical mirrors, opportunity records, completion timestamps, or any data that could be read as earned performance. All scored evidence must be produced through the native Specialist UI and ordinary booking, Diagnosis, Training, and evidence paths.

The Sandbox provisioning/readiness target is three practice accounts per Specialist. Both ordinary reconciliation and the COO fresh-account action stop at three; neither increases a roster above the target. Existing legacy Specialists who already have more than three are not automatically pruned or have historical assignments rewritten. Use fresh test Specialists created under the three-account target for the acceptance matrix, and verify exactly three students in the native UI before session 1.

The Preview deployment must have `RI_SANDBOX_CROSSMODE_CAPTURE_V1=true` on the exact acceptance branch. Keep it Preview-only and branch-scoped. Never fixture or backfill a missing protected response mirror; rerun native Diagnosis after the correctly configured deployment is live.

For Specialist-only runs, the guarded synthetic-parent intro-booking action from an owned Sandbox student card may establish only the pending intro appointment and onboarding booking step. Appointment confirmation and intro Diagnosis must occur in the ordinary UI. This setup creates no package, response, trajectory, evaluation, or coverage evidence. Later parent acceptance gates are separate.

## Session and scheduling rules

Count every completed booked Sandbox session for that Specialist, including a completed session that earns no new slot. Repetitions within a session are not separate sessions. Cancelled, declined, and uncompleted bookings do not count as completed sessions and earn no coverage; record them as scheduling/availability delays.

Aim for 27/27 by session 14. Pass the session-bound criterion only when 27/27 is achieved by session 16. If availability prevents the limit from being observed, report the run as inconclusive, keep its evidence, and restart the four-run streak when scheduling is available. Do not mislabel a scheduling-only delay as an engine pass or failure.

If any valid run fails the 16-session target, or any required integrity criterion, the four-run streak fails. Preserve the run. Diagnose the specific setup, technical, scheduling, routing, behavior, or evaluator cause, make a versioned correction where needed, then restart a new four-run consecutive streak. Never average failures away or silently substitute another Specialist.

## Native targeting behavior

1. Read the persisted V2 ledger and show exact unmet slots and distinctness rules.
2. Rank owned booked trajectories by current native eligibility, phase compatibility, route distance, and missing authored-opportunity capacity. Keep ranking aggregate; do not reveal private seeds or future responses.
3. Continue condition-preserved Training when it can progress naturally. Prefer an unseen authored prerequisite check only within the compatible response class.
4. Use Recovery on the authored fast-recovery challenge arc at phase entry or scheduled maintenance. If Recovery remains unmet after a challenge, the versioned continuation schedule authors the same arc on that trajectory's next lesson. Preserve breakdown → intermediate → supported. Never induce breakdown or grant coverage.
5. Preserve observation/evidence errors and use native correction or re-diagnosis routes. A duplicate opportunity cannot count again.
6. After every completed session, recalculate exact unmet slots and route availability. If no valid route exists, show a route-availability blocker instead of a generic loop.
7. The 14/16 targets must not alter evaluator behavior, route eligibility, or the student's response.

Before booking, show student, phase/topic, session purpose, preparation context, conditions, and unmet slots the route may satisfy. Label opportunities eligible, not guaranteed. Afterward, show slots earned, remaining slots, source evidence for each credit, next eligible route, and session count. Never expose hidden student truth or canonical answers.

## Evidence capture

For each run, retain the run sequence; Specialist and assignment IDs; profile mapping; Preview URL, deployment ID, commit, branch, and flag state; native UI proof of the three-student clean start; every completed session number and student/trajectory ID; exact requirement key, unique opportunity key, and source evidence ID for each credit; phase and route availability before/after; re-diagnosis lesson/probe count and result; duplicate-opportunity count; material Specialist decisions/errors; technical and scheduling blockers; and final 27/27 reconciliation to native records.

Keep evidence by run. An independent reviewer must be able to decide each run's pass/fail from the retained data.

## Four-run pass criteria

This is the product release decision. It is evaluated by the product team against isolated Proof test accounts, not by placing a four-run requirement on any Specialist.

The acceptance streak passes only if all four consecutive fresh journeys satisfy every condition:

1. Correct three-student roster and predeclared profiles, verified before performance sessions.
2. Clean assignment-scoped 0/27 ledger and zero completed sessions at start.
3. Scored work uses native UI and ordinary governed workflows.
4. All 27 slots established by completed booked session 16.
5. Every slot reconciles to distinct, valid, condition-preserved native evidence.
6. Responses occur only through authored compatible routes; no forced breakdowns or favorable outcomes.
7. Specialist decisions match observed synthetic behavior; errors remain visible and use governed correction.
8. No identity, history, profiles, counters, or scored evidence is rewritten.
9. The session-16 checkpoint does not stop or hand off work; valid routing continues if needed.
10. Run evidence is complete enough for independent review.

## Merge and production release decision

- Before four consecutive valid runs pass: the implementation remains a Proof/Preview candidate. Do not merge this design change to the production branch or deploy it to production.
- After four consecutive valid runs pass: the acceptance evidence supports the release decision. Merge and production deployment are then a separate release action under the team's normal workflow.
- The acceptance matrix is not copied into the Specialist Development Pathway and does not change the 27-slot individual gate or the later eight-session graduation gate.

## Current state

One earlier dedicated Proof journey reached 27/27 after 14 sessions. That is one observed journey, not multi-Specialist reliability. Existing focused checks and longitudinal profile checks do not prove 27/27 within 16 sessions across four consecutive Specialists.

The currently signed-in Proof Specialist account is in Sandbox mode with a clean 0/27 ledger, but only one student appears active in its native Specialist UI. It is not an eligible matrix run until the three-student roster and profiles are correctly established and verified. No multi-Specialist acceptance pass is claimed yet.
