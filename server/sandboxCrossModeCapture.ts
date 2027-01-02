/**
 * Cross-mode Sandbox evidence capture is disabled by default.
 * Preview retains its existing branch-scoped acceptance behavior.
 * Production and local deployments preserve the explicit tutor-ID allowlist
 * until a separately authorized population rollout flag is enabled. Only the
 * owned synthetic Sandbox runner can persist mirror evidence; this flag does
 * not bypass lifecycle, identity, evidence, or qualification authority.
 */
export function isSandboxCrossModeCaptureEnabled(
  tutorId: string,
  env: Record<string, string | undefined> = process.env,
): boolean {
  if (env.RI_SANDBOX_CROSSMODE_CAPTURE_V1 !== "true") return false;
  if (env.VERCEL_ENV === "preview") return true;

  const id = String(tutorId || "").trim();
  if (!id) return false;
  if (env.RI_SANDBOX_CROSSMODE_CAPTURE_ALL_V1 === "true") return true;

  const allowed = new Set(
    String(env.RI_SANDBOX_CROSSMODE_CAPTURE_TUTOR_IDS || "")
      .split(",")
      .map((value) => value.trim())
      .filter(Boolean),
  );
  return allowed.has(id);
}
