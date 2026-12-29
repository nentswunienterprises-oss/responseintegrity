const HUB_PROJECT_REF = "yzcnavucvwgmulcxgxvw";

const PROOF_PROJECT_REFS = new Set([
  "jftlxeacphvbnhbsbpxc",
  "tzgkiaiwnhmnzznvmbfg",
]);

function supabaseProjectRef(rawUrl?: string) {
  try {
    const hostname = new URL(String(rawUrl || "")).hostname.toLowerCase();
    const match = hostname.match(/^([a-z0-9]+)\.supabase\.co$/i);
    return match?.[1] || null;
  } catch {
    return null;
  }
}

function databaseProjectRef(rawUrl?: string) {
  try {
    const parsed = new URL(String(rawUrl || ""));
    const username = decodeURIComponent(parsed.username || "");
    const usernameMatch = username.match(/^postgres\.([a-z0-9]+)$/i);
    if (usernameMatch?.[1]) return usernameMatch[1];

    const hostname = parsed.hostname.toLowerCase();
    const hostMatch = hostname.match(/^db\.([a-z0-9]+)\.supabase\.co$/i);
    return hostMatch?.[1] || null;
  } catch {
    return null;
  }
}

export function isProofDbAuthMode(
  env: Record<string, string | undefined> = process.env,
) {
  const isNonProductionRuntime =
    env.NODE_ENV === "development" || env.VERCEL_ENV === "preview";
  if (!isNonProductionRuntime) return false;

  const databaseRef = databaseProjectRef(env.DATABASE_URL);
  if (databaseRef) {
    return PROOF_PROJECT_REFS.has(databaseRef);
  }

  const supabaseRef = supabaseProjectRef(env.SUPABASE_URL);
  return !!supabaseRef && PROOF_PROJECT_REFS.has(supabaseRef);
}

export function isEmergencyDbMode(
  env: Record<string, string | undefined> = process.env,
) {
  const explicitlyEnabled = env.EMERGENCY_DB_MODE === "true";

  // Permit direct-Postgres emergency reads in Preview only when the runtime is
  // explicitly enabled and its configured database is one of the isolated
  // Proof projects. Production behavior remains controlled by the same flag.
  if (env.VERCEL_ENV === "preview") {
    return explicitlyEnabled && isProofDbAuthMode(env);
  }

  return explicitlyEnabled;
}

export function isTheHubDatabaseRuntime(
  env: Record<string, string | undefined> = process.env,
) {
  const databaseRef = databaseProjectRef(env.DATABASE_URL);
  if (databaseRef) return databaseRef === HUB_PROJECT_REF;

  const supabaseRef = supabaseProjectRef(env.SUPABASE_URL);
  return supabaseRef === HUB_PROJECT_REF;
}

export function shouldUseEmergencyDbAuthForRole(role: string, emergencyDbMode: boolean) {
  return emergencyDbMode && (role === "tutor" || role === "parent" || role === "coo" || role === "td");
}
