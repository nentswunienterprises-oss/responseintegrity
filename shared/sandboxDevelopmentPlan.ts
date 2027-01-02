import { resolveSandboxBehaviorProfile, sandboxBehaviorObservableSignatureMultiplier, type SandboxBehaviorProfileId } from "./sandboxBehaviorProfiles";
import type { SandboxOutcomeDefinition, SandboxTrajectoryClass } from "./sandboxEnvironment";
import type { TopicPhase } from "./topicConditioningEngine";

// Server-owned opt-in, persisted at trajectory creation. An absent marker is
// historical selection, not permission to upgrade an existing learner.
export const SANDBOX_DEVELOPMENT_PLAN_V1 = "sandbox-development-plan:v1";
// Additive schedule extension. Existing V1 trajectory/evidence lineage remains
// intact; migration opts future lessons into the unmet-Recovery contingency.
export const SANDBOX_RECOVERY_CONTINUATION_V1 = "sandbox-recovery-continuation:v1";
export const SANDBOX_VISIBLE_TRAINING_TIMING_V1 = "sandbox-visible-training-timing:v1";
export const SANDBOX_DEVELOPMENT_PLAN_V1_BANK = {
  bankKey: "sandbox_stateful_environment",
  bankVersion: 4,
  behaviorModelVersion: 2,
} as const;
const prefix = "sandbox-development-plan:";

/**
 * V1 is authored and accepted against the active V4 stateful environment bank.
 * Keep earlier pinned trajectories on their historical selection stream; a
 * later bank must opt in only after its own development-plan acceptance.
 */
export function isSandboxDevelopmentPlanEligible(input: {
  bankKey: string;
  bankVersion: number;
  behaviorModelVersion: number;
}): boolean {
  return input.bankKey === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankKey &&
    input.bankVersion === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.bankVersion &&
    input.behaviorModelVersion === SANDBOX_DEVELOPMENT_PLAN_V1_BANK.behaviorModelVersion;
}

export function hasSandboxDevelopmentPlan(tags: readonly string[] = []): boolean {
  const versions = tags.filter(tag => tag.startsWith(prefix));
  if (versions.some(tag => tag !== SANDBOX_DEVELOPMENT_PLAN_V1)) {
    throw new Error("Unsupported Sandbox development plan; preserve the trajectory for review.");
  }
  return versions.includes(SANDBOX_DEVELOPMENT_PLAN_V1);
}

export function hasSandboxRecoveryContinuation(tags: readonly string[] = []): boolean {
  return tags.includes(SANDBOX_RECOVERY_CONTINUATION_V1);
}

/** Eligible V4 plans receive the same additive continuation schedule in every
 * runtime. The server must still defer activation while work is in flight. */
export function shouldMigrateSandboxDevelopmentTags(
  tags: readonly string[] = [],
): boolean {
  return !hasSandboxDevelopmentPlan(tags) || !hasSandboxRecoveryContinuation(tags) || !tags.includes(SANDBOX_VISIBLE_TRAINING_TIMING_V1);
}

export function sandboxProfileDifficultyPhase(profile: SandboxBehaviorProfileId): TopicPhase | null {
  if (profile === "clarity_fragile") return "Clarity";
  if (profile === "reassurance_seeker") return "Structured Execution";
  if (profile === "pressure_fragile") return "Time Pressure Stability";
  return null;
}

const isChallengeLesson = (completedLessons: number) => completedLessons === 0 ||
  (completedLessons >= 6 && completedLessons % 6 === 0);

/**
 * The V2 fast-recovery profile already has a versioned, natural challenge arc
 * at the start of a phase and every sixth completed lesson: breakdown, an
 * intermediate response, then supported execution. Coverage may route a
 * Specialist to this existing arc, but may not create or force one elsewhere.
 */
export function sandboxDevelopmentRecoveryLesson(input: {
  seed: string;
  completedLessons: number;
  recoveryCoverageUnmet?: boolean;
}): boolean {
  return resolveSandboxBehaviorProfile(input.seed) === "fast_recovery" &&
    Number.isSafeInteger(input.completedLessons) && input.completedLessons >= 0 &&
    (input.recoveryCoverageUnmet === true || isChallengeLesson(input.completedLessons));
}

const lessonPrefix = (topic: string, phase: TopicPhase) =>
  `sandbox-development-lessons:${encodeURIComponent(topic.trim().toLowerCase())}:${phase}:`;

export function sandboxDevelopmentLessons(tags: readonly string[], topic: string, phase: TopicPhase): number {
  const values = tags.filter(tag => tag.startsWith(lessonPrefix(topic, phase)) && !tag.endsWith(":disrupted"));
  if (values.length > 1 || (values.length && !/^\d+$/.test(values[0].slice(lessonPrefix(topic, phase).length)))) {
    throw new Error("Invalid Sandbox development history; do not reset learner experience.");
  }
  const count = values.length ? Number(values[0].slice(lessonPrefix(topic, phase).length)) : 0;
  if (!Number.isSafeInteger(count)) throw new Error("Invalid Sandbox development lesson count.");
  return count;
}

/**
 * Attach the adaptive development curriculum to an already-created Preview
 * trajectory without rewriting its observed state or evidence. Older proof
 * trajectories were created before the curriculum marker existed; leaving
 * them on the legacy random stream makes progression unreachable even though
 * the native training route is otherwise correct.
 */
export function migrateSandboxDevelopmentTags(input: {
  tags: readonly string[];
  topic: string;
  phase: TopicPhase;
  completedLessons: number;
}): string[] {
  if (!hasSandboxDevelopmentPlan(input.tags)) {
    const topicKey = input.topic.trim().toLowerCase();
    if (!topicKey) throw new Error("Sandbox development requires an owned topic.");
    if (!Number.isSafeInteger(input.completedLessons) || input.completedLessons < 0) {
      throw new Error("Sandbox development lesson count must be a non-negative integer.");
    }
    return [...new Set([
      ...input.tags,
      SANDBOX_DEVELOPMENT_PLAN_V1,
      SANDBOX_RECOVERY_CONTINUATION_V1,
      `${lessonPrefix(topicKey, input.phase)}${input.completedLessons}`,
    ])].sort();
  }
  return [...new Set([...input.tags, SANDBOX_RECOVERY_CONTINUATION_V1])].sort();
}

/** Add the Recovery continuation version to an already migrated V2 plan.
 * This is a metadata-only schedule migration; it never changes lesson counts
 * or existing evidence. */
export function migrateSandboxRecoveryContinuationTags(tags: readonly string[] = []): string[] {
  if (!hasSandboxDevelopmentPlan(tags)) return [...new Set(tags)].sort();
  return [...new Set([...tags, SANDBOX_RECOVERY_CONTINUATION_V1])].sort();
}

/** Experience advances only after a complete lesson with preserved conditions.
 * Observation accuracy is graded separately; it cannot rewrite learner conduct.
 */
export function advanceSandboxDevelopment(input: {
  tags: string[]; topic: string; phase: TopicPhase;
  conditionKept: boolean; lessonCompleted: boolean;
}): string[] {
  if (!hasSandboxDevelopmentPlan(input.tags)) return input.tags;
  if (!input.topic.trim()) throw new Error("Sandbox development requires an owned topic.");
  const count = sandboxDevelopmentLessons(input.tags, input.topic, input.phase);
  const key = lessonPrefix(input.topic, input.phase);
  const disrupted = `${key}disrupted`;
  const tags = new Set(input.tags);
  if (!input.conditionKept) tags.add(disrupted);
  if (input.lessonCompleted) {
    if (!tags.has(disrupted)) {
      for (const tag of tags) if (tag.startsWith(key) && tag !== disrupted) tags.delete(tag);
      tags.add(`${key}${count + 1}`);
    }
    tags.delete(disrupted);
  }
  return [...tags].sort();
}

/** A curriculum for synthetic conduct, never a placement or grading override.
 * Initial difficulty is followed by consolidation and retained strength. Later
 * maintenance checks revisit the weakness without making every rep a relapse.
 */
export function sandboxDevelopmentClass(input: {
  seed: string; phase: TopicPhase; completedLessons: number; repIndex: number;
  recoveryCoverageUnmet?: boolean;
  previous?: SandboxTrajectoryClass | null;
}): SandboxTrajectoryClass {
  const profile = resolveSandboxBehaviorProfile(input.seed);
  const challengeLesson = isChallengeLesson(input.completedLessons) ||
    (profile === "fast_recovery" && input.recoveryCoverageUnmet === true);
  let desired: SandboxTrajectoryClass = "supported";
  if (challengeLesson) {
    if (sandboxProfileDifficultyPhase(profile) === input.phase && input.repIndex < 2) desired = "conditional";
    if (profile === "fast_recovery" && input.repIndex % 3 === 0) desired = "breakdown";
    if (profile === "uneven_performer" && input.repIndex % 3 === 1) desired = "conditional";
  }
  // A visible intermediate must precede support after a breakdown, including
  // one carried over from a previous lesson or an evidence-integrity incident.
  if (desired === "supported" && input.previous === "breakdown") return "near_stable";
  return desired;
}

export function sandboxDevelopmentCandidates(input: {
  seed: string; candidates: SandboxOutcomeDefinition[]; phase: TopicPhase;
  completedLessons: number; repIndex: number; recoveryCoverageUnmet?: boolean;
  previous?: SandboxTrajectoryClass | null;
}): SandboxOutcomeDefinition[] {
  const desired = sandboxDevelopmentClass(input);
  const candidates = input.candidates.filter(item => item.trajectoryClass === desired);
  if (!candidates.length) {
    throw new Error(`Sandbox development plan has no compatible ${desired} response in ${input.phase}; repair the scenario bank, never bypass evidence authority.`);
  }
  const signature = candidates.filter(item => sandboxBehaviorObservableSignatureMultiplier({
    seed: input.seed, phase: input.phase, trajectoryClass: item.trajectoryClass,
    previousTrajectoryClass: input.previous, outcomeKey: item.key,
  }) > 1);
  return signature.length ? signature : candidates;
}

// Avalanche mixing prevents correlated key prefixes from choosing the response
// class. In V1 of this plan, class is already curriculum-owned; this draw only
// varies eligible scenes within that class. Legacy random streams are untouched.
export function sandboxDevelopmentDraw(value: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < value.length; i++) hash = Math.imul(hash ^ value.charCodeAt(i), 0x01000193);
  hash ^= hash >>> 16; hash = Math.imul(hash, 0x85ebca6b);
  hash ^= hash >>> 13; hash = Math.imul(hash, 0xc2b2ae35);
  hash ^= hash >>> 16;
  return ((hash >>> 0) + 0.5) / 0x100000000;
}

/**
 * Roster capacity is not earned coverage and is never a forecast of the next
 * rep. The only V1 profile with an authored developmental breakdown schedule
 * outside Clarity is fast_recovery. Keep its identity private on the server.
 * Existing students are never reseeded to repair a roster deficit.
 */
export type SandboxPrerequisiteRosterCapacity =
  "established" | "uninitialized_student" | "additional_student_required" | "unavailable";

export function sandboxPrerequisiteRosterCapacity(input: {
  activeSeeds: readonly string[];
  uninitializedStudents: number;
}): Exclude<SandboxPrerequisiteRosterCapacity, "unavailable"> {
  if (input.activeSeeds.some(seed => resolveSandboxBehaviorProfile(seed) === "fast_recovery")) {
    return "established";
  }
  return input.uninitializedStudents > 0 ? "uninitialized_student" : "additional_student_required";
}

/** The three-student development roster reserves complementary, already
 * authored behaviour profiles before any generic diversity allocation. The
 * fast-recovery learner offers natural breakdown/recovery, the reassurance
 * learner supplies independent-execution and conditional responses, and the
 * clarity-fragile learner preserves authentic early-phase opportunities for
 * the separate final qualification run. This only influences new identities;
 * existing trajectories, topics, observed responses and evidence never change.
 * Additional students, if explicitly provisioned, retain normal diversity. */
export function sandboxCompactRosterAllocationPreference(input: {
  existingSeeds: readonly string[];
  otherwisePreferred?: readonly SandboxBehaviorProfileId[];
}): readonly SandboxBehaviorProfileId[] | undefined {
  const occupied = new Set(input.existingSeeds.map(resolveSandboxBehaviorProfile));
  const missing = (["fast_recovery", "reassurance_seeker", "clarity_fragile"] as const)
    .find(profile => !occupied.has(profile));
  return missing ? [missing] : input.otherwisePreferred;
}

/** First allocation reserves the missing authentic challenge profile. This is
 * independent of Specialist scoring and only applies before a seed is issued. */
export function sandboxPrerequisiteAllocationPreference(input: {
  activeSeeds: readonly string[];
  /** Already allocated, eligible development plans can be reserved before a booking.
   * This is not a claim that their next lesson is currently available. */
  reservedSeeds?: readonly string[];
  otherwisePreferred?: readonly SandboxBehaviorProfileId[];
}): readonly SandboxBehaviorProfileId[] | undefined {
  return sandboxPrerequisiteRosterCapacity({
    activeSeeds: [...input.activeSeeds, ...(input.reservedSeeds || [])], uninitializedStudents: 0,
  }) === "established"
    ? input.otherwisePreferred
    : ["fast_recovery"];
}
