# Sandbox multi-Specialist acceptance run

Date: 2026-12-27
Environment: Proof Preview only
Branch: `feature/per-specialist-sandbox-coverage-targeting`

## Acceptance scope

Run fresh, ordinary Specialist UI journeys across multiple test Specialists using simulated students. Direct database fixtures may create isolated test accounts, assignments, or student setup only. They must not write scored evidence, coverage counters, session outcomes, or cross-mode mirrors.

A journey passes only when all 27 unique valid development-coverage slots are established by native execution within 16 completed booked Sandbox sessions. Fourteen sessions is the target; 16 is a checkpoint, not a stop. Capture the exact slot keys, opportunity and source evidence IDs, student and trajectory identity, authored profile and phase, available route, re-diagnosis results, duplicate evidence, errors, and blockers. Sample all six authored profiles: clarity-fragile, reassurance-seeking, pressure-fragile, fast-recovery, uneven-performance, and quietly-strong.

## Preview setup

The exact acceptance Preview branch must have `RI_SANDBOX_CROSSMODE_CAPTURE_V1=true` for fresh native Diagnosis runs. This value is branch-scoped to Preview and has no Production target. After adding it, the branch needs a fresh deployment before new Diagnosis submissions; prior runs without the setting remain historical only and must not be backfilled.

## Initial browser baseline

The signed-in Proof Specialist view for the current test account showed 2/27 required slots and 0 completed Sandbox sessions. Six sandbox practice students were visible; one had a confirmed intro booking and five were pending assignment acceptance. This is a starting observation, not an acceptance result.

## Result

Pending. No multi-Specialist or 27/27-by-16 acceptance claim is established by this setup record.
