export function getTrainingSessionWeekKey(
  value: string | null | undefined,
  timezone?: string | null,
): string | null {
  if (!value) return null;
  const instant = new Date(value);
  if (!Number.isFinite(instant.getTime())) return null;

  let safeTimezone = timezone || "Africa/Johannesburg";
  try {
    new Intl.DateTimeFormat("en-ZA", { timeZone: safeTimezone }).format(instant);
  } catch {
    safeTimezone = "Africa/Johannesburg";
  }

  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone: safeTimezone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(instant);
  const year = Number(parts.find((part) => part.type === "year")?.value || NaN);
  const month = Number(parts.find((part) => part.type === "month")?.value || NaN);
  const day = Number(parts.find((part) => part.type === "day")?.value || NaN);
  if (!Number.isFinite(year) || !Number.isFinite(month) || !Number.isFinite(day)) return null;

  const localDateUtc = Date.UTC(year, month - 1, day);
  const weekday = new Date(localDateUtc).getUTCDay();
  const mondayOffset = (weekday + 6) % 7;
  return new Date(localDateUtc - mondayOffset * 24 * 60 * 60 * 1000).toISOString().slice(0, 10);
}

/**
 * True only when a scheduled lesson is still in the future.
 * The stored timestamp is an absolute instant, so comparison is timezone-safe.
 */
export function isScheduledTrainingSessionUpcoming(
  value: string | null | undefined,
  now: number = Date.now(),
): boolean {
  if (!value) return false;
  const scheduledAt = new Date(value).getTime();
  return Number.isFinite(scheduledAt) && scheduledAt > now;
}

/**
 * Sandbox lessons are manually runnable once both parties have confirmed them.
 * Their stored calendar timestamps are for scheduling history, not launch windows.
 */
export function getLaunchableSandboxTrainingSessions<T extends {
  id?: string | null;
  status?: string | null;
  scheduled_time?: string | null;
  parent_confirmed?: boolean | null;
  tutor_confirmed?: boolean | null;
}>(sessions: T[] | null | undefined, availableSlots: number = Number.POSITIVE_INFINITY): T[] {
  const rows = Array.isArray(sessions) ? sessions : [];
  const latestCompletedAt = rows.reduce((latest, session) => {
    if (String(session?.status || "").trim().toLowerCase() !== "completed") return latest;
    const completedAt = Date.parse(String(session?.scheduled_time || ""));
    return Number.isFinite(completedAt) && completedAt > latest ? completedAt : latest;
  }, Number.NEGATIVE_INFINITY);

  const launchable = rows.filter((session) => {
    const status = String(session?.status || "").trim().toLowerCase();
    const scheduledAt = Date.parse(String(session?.scheduled_time || ""));
    const supersededByCompletedLesson = Number.isFinite(scheduledAt) && scheduledAt <= latestCompletedAt;
    return ["confirmed", "ready", "live"].includes(status) &&
      session?.parent_confirmed === true && session?.tutor_confirmed === true &&
      !supersededByCompletedLesson;
  });
  const safeLimit = Number.isFinite(availableSlots)
    ? Math.max(0, Math.floor(availableSlots))
    : launchable.length;
  return launchable.slice(0, safeLimit);
}

/**
 * Pending Specialist decisions are independent of the active training week.
 * Keep this queue separate from the week-scoped set of lessons eligible to launch.
 */
export function getPendingTutorConfirmationSessions<T extends { status?: string | null }>(
  sessions: T[] | null | undefined,
): T[] {
  return (Array.isArray(sessions) ? sessions : []).filter(
    (session) => String(session?.status || "").trim().toLowerCase() === "pending_tutor_confirmation",
  );
}
