/** Synthetic setup baselines. These are never scored observations or acceptance proof. */
import { specialistTestStateIndex, type TestAccountRole } from "../shared/testAccountPresets";
import { SANDBOX_QUALIFICATION_V2 as policy, type SandboxQualificationEvidence } from "../shared/sandboxQualificationPolicy";
import { SANDBOX_CAPABILITY_LAYERS, type SandboxCapabilityReadinessPolicy, type SandboxCapabilityOccurrence } from "../shared/sandboxEnvironment";
import { CAPABILITY_PRACTICAL_PROOFS } from "../shared/capabilityPracticalEvidence";

export type FixtureDb = { query(sql: string, values?: any[]): Promise<{ rows: any[] }> };
export type TestAccountFixture = {
  id: string; user_id: string; role: TestAccountRole; state: string;
  assignment_id: string | null; created_at: string | Date; baseline: Record<string, any>;
};
const proofRefs = new Set(["jftlxeacphvbnhbsbpxc", "tzgkiaiwnhmnzznvmbfg"]);
export function testAccountControllerEnabled(env: Record<string, string | undefined> = process.env) {
  if (env.VERCEL_ENV === "production" || !(env.VERCEL_ENV === "preview" || env.NODE_ENV === "development")) return false;
  try {
    const api = new URL(env.SUPABASE_URL || "");
    const db = new URL(env.DATABASE_URL || "");
    const ref = api.hostname.match(/^([a-z0-9]+)\.supabase\.co$/)?.[1];
    const dbRef = decodeURIComponent(db.username).match(/^postgres\.([a-z0-9]+)$/)?.[1]
      || db.hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/)?.[1];
    return api.protocol === "https:" && !!ref && proofRefs.has(ref) && dbRef === ref;
  } catch { return false; }
}

export async function loadTestAccountFixture(db: FixtureDb, userId: string, assignmentId?: string) {
  if (!testAccountControllerEnabled()) return null;
  try {
    const result = await db.query(
      `SELECT f.* FROM private.test_account_fixtures f JOIN public.users u ON u.id=f.user_id
       WHERE f.user_id=$1 AND f.status='ready' AND f.preset_version=1
         AND u.email = f.email AND u.role::text=f.role
         AND u.email LIKE 'test-%@proof.responseintegrity.co.za'
         AND ($2::text IS NULL OR f.assignment_id=$2)
       LIMIT 1`, [userId, assignmentId || null]);
    return (result.rows[0] || null) as TestAccountFixture | null;
  } catch (error) {
    // Deploying code before the additive migration must leave ordinary accounts usable.
    if ((error as any)?.code === "42P01") return null;
    throw error;
  }
}

export function fixtureQualificationEvents(f: TestAccountFixture): SandboxQualificationEvidence[] {
  const index = f.role === "tutor" ? specialistTestStateIndex(f.state) : -1;
  if (index < 2) return [];
  const events: SandboxQualificationEvidence[] = [];
  const baseTime = new Date(f.created_at).getTime() - 60_000;
  const add = (patch: Partial<SandboxQualificationEvidence>) => {
    const n = events.length;
    const id = `test-fixture:${f.id}:${n}`;
    events.push({ id, occurredAt: new Date(baseTime + n * 100).toISOString(), kind: "opportunity", mode: "training",
      studentId: f.baseline.studentIds?.[n % f.baseline.studentIds.length] || `test-fixture:${f.id}:student`,
      trajectoryId: `test-fixture:${f.id}:trajectory`, phase: "Clarity", profile: null,
      situationTags: [], opportunityKey: id, observed: true, complete: true,
      canonicalPresent: true, conditionKept: true, observationExact: true, evidenceExact: true,
      authorityAligned: true, stateAligned: true, materialError: false, technicallyValid: true,
      sourceId: f.id, sourceType: "synthetic_test_setup_v1", bankVersion: f.baseline.bankVersion, outcomeVersion: 1, ...patch });
  };
  for (const mode of policy.modes) add({ mode });
  for (const preparationContext of policy.preparationContexts) add({ mode: "preparation", preparationContext });
  for (const phase of policy.diagnosisPhases) add({ mode: "preparation", preparationContext: `diagnosis:${phase}`, phase });
  for (const [tag, count] of Object.entries(policy.situationMinimums)) for (let i = 0; i < count; i++) add({ situationTags: [tag] });
  if (index >= 4) for (const [phase, count] of Object.entries(policy.phaseMinimums)) for (let i = 0; i < count; i++) add({ kind: "session", phase });
  return events;
}

export function fixtureCapabilityBaseline(f: TestAccountFixture, p: SandboxCapabilityReadinessPolicy) {
  if (f.role !== "tutor" || specialistTestStateIndex(f.state) < 2) return null;
  const evidence: SandboxCapabilityOccurrence[] = [];
  for (const layer of SANDBOX_CAPABILITY_LAYERS) for (let i = 0; i < p.minimumValidOpportunitiesByCapability[layer]; i++) {
    evidence.push({ layer, evidenceClass: "supported", sequenceNumber: evidence.length, sessionNumber: 0,
      phase: "Clarity", setId: `test-fixture:${f.id}:${layer}`, repNumber: i + 1, reason: "Synthetic test setup; not observed evidence" });
  }
  return { evidence, exposure: { distinctPhases: p.breadth.minimumDistinctPhases, distinctSets: p.breadth.minimumDistinctSets,
    distinctRepPositions: p.breadth.minimumDistinctRepPositions, completedSessions: p.breadth.minimumCompletedSessions,
    stateChangeObserved: true, breakdownRecoveryObserved: true } };
}

export function fixturePracticalProofs(f: TestAccountFixture | null) {
  if (!f || f.role !== "tutor" || specialistTestStateIndex(f.state) < 5 ||
      CAPABILITY_PRACTICAL_PROOFS.some(p => f.baseline.practicalProofVersions?.[p.key] !== p.version)) return [];
  return CAPABILITY_PRACTICAL_PROOFS.map(p => ({ key: p.key, version: p.version,
    evidenceId: `test-fixture:${f.id}:${p.key}`, status: "approved", syntheticTestSetup: true }));
}

