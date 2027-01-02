# Sandbox Development Coverage: Bounded Operating Design

Status: design baseline for Proof acceptance; population reliability and runtime enforcement remain open gates.
Date: 2026-12-19

## Purpose

Make Specialist development coverage predictable enough to plan, guide, and diagnose while retaining genuine student trajectories and earned evidence. This design governs the 27-slot V2 development-coverage gate. The separate graduation gate still requires eight consecutive clean sessions, with two in each phase.

## Fixed coverage contract

V2 requires 27 distinct valid evidence slots:

| Requirement family | Slots |
| --- | ---: |
| Modes: preparation, training, session closure, continuity, targeted re-diagnosis | 5 |
| Preparation contexts: Training and targeted re-diagnosis | 2 |
| Diagnosis preparation: one for each of four phases | 4 |
| Situations: two each for independent execution, conditional, breakdown, recovery, prerequisite, routing, state change, and timed pressure | 16 |
| **Total** | **27** |

Only complete, technically valid, exact, condition-preserved evidence aligned to the canonical record counts. Duplicate opportunity identities do not fill another slot. A profile assignment, booking, session count, or successful phase progression alone earns no slot.

## Planning target

- **Target:** complete all 27 slots within 14 completed booked Sandbox sessions.
- **Planning checkpoint:** 16 completed booked Sandbox sessions. Count every completed session, including sessions that add no slot. This is an operating target for acceptance, never an entitlement limit, runtime stop, or human handoff.
- **Planning window:** six weeks when at least three sessions can be completed each week. Report availability and booking delays separately from system performance.
- **Re-diagnosis:** current runtime allows up to 12 probes per confirmed lesson. Follow the system's continuation or blocked state; do not repeat probes to seek a preferred response. Re-diagnosis remains evidence-led and can expose an incorrect Specialist decision.
- **At session 16 with coverage incomplete:** preserve the Specialist's Sandbox state and all evidence. Session 16 is a planning checkpoint, not a stop or human handoff. The system continues routing eligible authored lessons for unmet slots and surfaces the precise slot, route availability, and evidence blocker. Never reset counters, force an outcome, or grant a slot to meet the target.

The 14-session aim reflects the dedicated Proof account that reached 27/27 after 14 completed sessions and a system-directed targeted re-diagnosis. It is a single observed journey, not proof that every Specialist or roster will meet the target. The target becomes a service commitment only after the acceptance matrix below passes.

## Planning and targeting logic

1. Read the persisted V2 ledger and present exact unmet slots and distinctness rules to the Specialist.
2. Rank owned, booked trajectories by current native eligibility, phase compatibility, route distance, and missing authored opportunity capacity. Keep this ranking aggregate; never reveal private seeds or future responses. Reserve already allocated eligible plans separately from currently booked routes. The default three-student roster reserves the authored fast-recovery, reassurance-seeking, and clarity-fragile profiles at first allocation; existing identities are never reseeded. This leaves an early-phase learner available after development coverage for the separate phase-balanced final run. The ordinary multi-topic parent-report Diagnosis route supplies genuinely distinct topic lanes without needing extra students. Pressure-phase routes require the established timer contract. New eligible V4 independent-execution practice exposes a versioned synthetic passive elapsed time with the response. A Timer Contract is derived from the last complete clean three-rep Independent Execution set using the actual immutable event IDs and displayed durations, not hidden calibration, previous missing durations, or a changed Specialist score. If timing is absent the native timing-baseline Diagnosis is the governed next route. Existing V4 plans adopt the versioned continuation only when no current rep is issued/submitted and no current preparation receipt exists; prior trajectory identity, lesson counts and all evidence remain unchanged.
3. Continue regular condition-preserved Training when it can progress naturally. Prefer an unseen authored prerequisite check only within the compatible developmental response class.
4. Use Recovery on the authored fast-recovery challenge arc at phase entry or scheduled maintenance. If Recovery remains unmet after a challenge, the versioned continuation schedule authors the same arc on that trajectory’s next lesson. Preserve breakdown → intermediate → supported. If prerequisite and Recovery are both unmet, preserve the authored Recovery arc and prefer unseen applicable prerequisite evidence only within the planned response class. Never induce a breakdown or grant a slot; only exact native evidence counts.
5. When observation/evidence errors occur, preserve them and follow the native correction or re-diagnosis route. Do not edit history or count a duplicate as new coverage.
6. After each completed session, recalculate the exact remaining slots and route availability. If no valid route exists, surface a route-availability blocker rather than scheduling a generic loop.

## Specialist-facing session plan

Before each booking, show the assigned student, phase/topic, session purpose, preparation context, applicable conditions, and which unmet slot(s) the current route may satisfy. The dashboard recommends the named student and topic, distinguishes a confirmed session from a booking required, and prioritizes an already started lesson before a switch. If no verified assigned route addresses a remaining slot, surface the reason and request TD review rather than telling the Specialist to repeat unrelated lessons. Label route opportunities as eligible, not guaranteed: the student's actual response determines whether the event qualifies. After the session, show completed slots, unmet slots, the evidence source for each new credit, the next eligible route, and the session count against the 14/16 targets. Never show hidden student truth or canonical answers. After coverage is established, the separate final-run plan prioritizes a verified needed phase, otherwise a valid earlier phase that can develop toward the missing phase or native diagnosis for a missing timing baseline. Complete the remaining Training assessments before relying on final-run readiness. Neither routing nor the qualification policy may grant an unearned phase credit.

## Acceptance matrix and pass criteria

Run fresh Proof journeys through the actual Specialist UI and ordinary booking/evidence paths. Use six independent, fresh three-student Specialist rosters, naturally allocated through the compact roster policy and ordinary multi-topic Diagnosis. The broader six-profile regression matrix remains necessary for existing trajectories and explicitly provisioned extra students. Do not write counters or scored evidence through fixtures. Direct database fixtures may establish isolated setup only; the accepted trajectory and coverage evidence must come from native execution.

The Proof Preview must have `RI_SANDBOX_CROSSMODE_CAPTURE_V1=true` on the exact acceptance branch. When it is absent, native Diagnosis runs still complete, but their protected simulated-response mirror is not persisted; the qualification projection therefore cannot verify the matching run or establish its diagnosis preparation context. Keep Preview activation branch-scoped. Production existing capture is allowlisted; population-wide capture requires separate release authorization for `RI_SANDBOX_CROSSMODE_CAPTURE_ALL_V1=true` together with the existing master capture switch. Only owned synthetic Sandbox accounts can persist the mirror; leave the previous allowlist intact for rollback. This setting does not activate final qualification V2 or waive graduation requirements. Do not backfill missing mirrors from database fixtures; rerun the native Diagnosis after the branch deployment receives the setting.

For Specialist-only runs against synthetic families, the exact Capability Proof Preview exposes a guarded synthetic-parent intro-booking action from an owned Sandbox student card. It may establish only the pending intro appointment and onboarding booking step. The Specialist must confirm the appointment and complete intro diagnosis in the ordinary UI; all later proposal/parent-acceptance gates remain separate. This setup creates no package, response, trajectory, evaluation, or coverage evidence.

For every journey capture: completed booked session number; exact ledger requirement key; unique opportunity key and source evidence ID; student/trajectory identity; phase and profile; route availability before the session; re-diagnosis lesson/probe count and result; repeated-opportunity count; material Specialist errors; and technical or scheduling blockers.

Pass only if each fresh journey reaches 27/27 by session 16, no duplicate earns credit, all Specialist choices match the observed synthetic behavior, all required responses occur only through authored compatible routes, and no identity/history is rewritten. Session 16 remains a planning objective, not a system stop; any journey that exceeds it fails the service objective while the system continues the valid route. Report each profile and journey separately; do not average a failing profile away.

The focused engine checks currently pass for coverage distinctness, evaluator integrity, six-profile phase progression, and authored Recovery routing. Existing longitudinal profile checks cover progression across 12 fresh six-profile rosters. They do not measure completion of all 27 slots within 16 booked sessions. The dedicated Proof account's 14-session completion is the first end-to-end observation; the balanced multi-journey matrix remains required before declaring the target reliable.

## Current status

| Decision | Status |
| --- | --- |
| 27 distinct valid evidence slots | Existing approved runtime policy |
| Genuine, evidence-led trajectory and natural response behavior | Existing runtime design; verified by focused tests and one Proof journey |
| 14-session planning aim; system continuation beyond session 16 | Defined here; surfaced in the Specialist dashboard as an informational planning checkpoint |
| Six-week planning window at three sessions weekly | Planning assumption, dependent on availability |
| 27/27 across balanced profile journeys by session 16 | Not yet demonstrated |
| System-owned continuation after session 16 | Code path implemented, including the versioned next-lesson Recovery contingency; native Proof acceptance remains pending |

The system-owned continuation guidance and next-lesson Recovery contingency are implemented in source. Population reliability is not declared until native Proof acceptance and the end-to-end matrix pass; the session target remains an acceptance objective, not a guarantee or booking lock.
