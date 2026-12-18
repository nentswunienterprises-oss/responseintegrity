import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";

export type SandboxRepDb = Pick<PoolClient, "query">;

export async function withSandboxRepTransaction<T>(
  pool: Pick<Pool, "connect">,
  run: (client: PoolClient) => Promise<T>,
): Promise<T> {
  const client = await pool.connect();
  let discardClient = false;
  try {
    await client.query("BEGIN");
    const result = await run(client);
    await client.query("COMMIT");
    return result;
  } catch (error) {
    try {
      await client.query("ROLLBACK");
    } catch {
      discardClient = true;
    }
    throw error;
  } finally {
    client.release(discardClient);
  }
}

export function sandboxRepFingerprint(value: unknown): string {
  const json = JSON.stringify(value, (_key, entry) => {
    if (entry && typeof entry === "object" && !Array.isArray(entry)) {
      return Object.fromEntries(Object.keys(entry).sort().map((key) => [key, entry[key]]));
    }
    return entry;
  });
  return createHash("sha256").update(json).digest("hex");
}

export function sandboxRepConflict(code: string, message: string) {
  return Object.assign(new Error(message), { status: 409, code });
}

export type SandboxRepPrescription = {
  form_id: string;
  outcome_ref: string;
  outcome_fingerprint: string;
};

type PrescriptionBinding = {
  trajectoryId: string;
  scheduledSessionId: string;
  topicKey: string;
  sessionNumber: number;
  eventSequence: number;
  fingerprint: string;
};

/** Call under the trajectory row lock shared by presentation and submission. */
export async function resolveSandboxRepPrescription<T extends { publicRef: string }>(input: {
  db: SandboxRepDb;
  binding: PrescriptionBinding;
  outcomes: T[];
  choose?: () => Promise<T>;
}) {
  const { db, binding, outcomes, choose } = input;
  const existing = await db.query<SandboxRepPrescription>(
    `SELECT form_id, outcome_ref, outcome_fingerprint
       FROM private.specialist_sandbox_rep_prescriptions
      WHERE trajectory_id = $1 AND binding_fingerprint = $2`,
    [binding.trajectoryId, binding.fingerprint],
  );
  const issued = existing.rows[0];
  const pinnedOutcome = issued && outcomes.find((outcome) => outcome.publicRef === issued.outcome_ref);
  if (pinnedOutcome && sandboxRepFingerprint(pinnedOutcome) === issued.outcome_fingerprint) {
    return { formId: issued.form_id, outcome: pinnedOutcome };
  }

  if (!choose) {
    throw sandboxRepConflict("SANDBOX_REP_STALE", "The Sandbox rep changed. Review the current rep before recording evidence.");
  }

  const outcome = await choose();
  const formId = randomUUID();
  const saved = await db.query(
    `INSERT INTO private.specialist_sandbox_rep_prescriptions
       (form_id, trajectory_id, scheduled_session_id, topic_key, session_number,
        event_sequence, binding_fingerprint, outcome_ref, outcome_fingerprint)
     VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
     ON CONFLICT (trajectory_id, binding_fingerprint) DO UPDATE
       SET form_id = EXCLUDED.form_id, outcome_ref = EXCLUDED.outcome_ref,
           outcome_fingerprint = EXCLUDED.outcome_fingerprint
       WHERE specialist_sandbox_rep_prescriptions.receipt IS NULL`,
    [formId, binding.trajectoryId, binding.scheduledSessionId, binding.topicKey,
      binding.sessionNumber, binding.eventSequence, binding.fingerprint,
      outcome.publicRef, sandboxRepFingerprint(outcome)],
  );
  if (saved.rowCount !== 1) throw new Error("Sandbox rep prescription could not be stored.");
  return { formId, outcome };
}
