import bcrypt from "bcryptjs";
import { createHash, createCipheriv, createDecipheriv, randomBytes, randomUUID } from "crypto";
import type { Pool } from "pg";
import { isEmergencyDbMode, isProofDbAuthMode } from "./emergencyMode";

const WINDOW_MS = 10 * 60 * 1000;
const MAX_FAILURES = 5;

type LoginAttempt = { failures: number; windowStartedAt: number; blockedUntil: number };

const attempts = new Map<string, LoginAttempt>();

function getAttemptKey(email: string, ip: string) {
  return `${email}\u0000${ip}`;
}

function getAttempt(email: string, ip: string, now: number) {
  const key = getAttemptKey(email, ip);
  const current = attempts.get(key);
  if (!current || now - current.windowStartedAt >= WINDOW_MS) {
    const fresh = { failures: 0, windowStartedAt: now, blockedUntil: 0 };
    attempts.set(key, fresh);
    return { key, attempt: fresh };
  }
  return { key, attempt: current };
}

export function resetEmergencyLoginAttempts() {
  attempts.clear();
}

export function isEmergencyLoginRateLimited(email: string, ip: string, now = Date.now()) {
  return getAttempt(email, ip, now).attempt.blockedUntil > now;
}

function recordFailure(key: string, attempt: LoginAttempt, now: number) {
  attempt.failures += 1;
  if (attempt.failures >= MAX_FAILURES) {
    attempt.blockedUntil = now + WINDOW_MS;
  }
  attempts.set(key, attempt);
}

export type EmergencyAuthUser = {
  id: string;
  email: string;
  email_confirmed_at: string | null;
  raw_app_meta_data: Record<string, unknown> | null;
  raw_user_meta_data: Record<string, unknown> | null;
};

export type EmergencyAuthFailureReason =
  | "account_not_found"
  | "credential_not_provisioned"
  | "password_mismatch"
  | "account_unavailable"
  | "throttled";

export type EmergencyAuthFailure = {
  error: "invalid" | "throttled";
  reason: EmergencyAuthFailureReason;
};

const EMERGENCY_BCRYPT_WORK_FACTOR = 10;
const PREVIEW_SANDBOX_SHARED_PASSWORD = "SandboxPass123!";

export function emergencyExpectedRoleMatches(userRole: string, expectedRole?: string | null) {
  return !expectedRole || userRole === expectedRole;
}

export function isPreviewProofPersonaEmail(email: string) {
  return email.trim().toLowerCase().endsWith("@proof.responseintegrity.co.za");
}

export function isPreviewSyntheticSandboxPersonaEmail(email: string) {
  const normalized = email.trim().toLowerCase();
  return (
    isPreviewProofPersonaEmail(normalized) ||
    normalized.startsWith("ri.proof.") ||
    normalized.startsWith("proof-shadow-") ||
    normalized.startsWith("smoke-") ||
    normalized.startsWith("sandbox-")
  );
}

export type EmergencyTutorSignupInput = {
  email: string;
  password: string;
  firstName: string;
  lastName: string;
  productionLinkCode?: string | null;
  trackingSource?: string | null;
  trackingCampaign?: string | null;
};

export async function ensureEmergencyAuthUserIdentity(pool: Pool, userId: string) {
  if (!isEmergencyDbMode()) {
    return { status: "not_applicable" as const, created: false };
  }

  const userResult = await pool.query<{
    id: string;
    email: string;
    role: string;
    name: string | null;
    first_name: string | null;
    last_name: string | null;
  }>(
    `SELECT id, email, role, name, first_name, last_name
       FROM public.users
      WHERE id::text = $1::text
        AND role = 'tutor'
      LIMIT 1`,
    [userId],
  );
  const user = userResult.rows[0];
  if (!user) {
    throw new Error("Cannot create an emergency Auth identity mirror: Specialist profile was not found.");
  }

  const existingAuthResult = await pool.query<{ id: string; email: string | null }>(
    `SELECT id, email
       FROM auth.users
      WHERE id::text = $1::text
      LIMIT 1`,
    [user.id],
  );
  const existingAuthUser = existingAuthResult.rows[0];
  if (existingAuthUser) {
    if (String(existingAuthUser.email || "").trim().toLowerCase() !== String(user.email || "").trim().toLowerCase()) {
      throw new Error("Emergency Specialist identity conflicts with an existing Auth identity.");
    }
    return { status: "existing" as const, created: false };
  }

  const emailOwnerResult = await pool.query<{ id: string }>(
    `SELECT id
       FROM auth.users
      WHERE lower(email) = lower($1)
        AND id::text <> $2::text
      LIMIT 1`,
    [user.email, user.id],
  );
  if (emailOwnerResult.rows[0]) {
    throw new Error("Emergency Specialist email is already attached to a different Auth identity.");
  }

  const fullName = String(
    user.name || [user.first_name, user.last_name].filter(Boolean).join(" "),
  ).trim();
  const insertResult = await pool.query<{ id: string }>(
    `INSERT INTO auth.users (
       id, aud, role, email, email_confirmed_at,
       raw_app_meta_data, raw_user_meta_data, created_at, updated_at
     ) VALUES (
       $1::uuid, 'authenticated', 'authenticated', $2, NULL,
       jsonb_build_object('provider', 'emergency-db-session', 'providers', jsonb_build_array('emergency-db-session')),
       jsonb_build_object('role', 'tutor', 'name', $3::text),
       now(), now()
     )
     ON CONFLICT (id) DO NOTHING
     RETURNING id`,
    [user.id, user.email, fullName],
  );

  if (!insertResult.rows[0]) {
    const retryResult = await pool.query<{ id: string; email: string | null }>(
      `SELECT id, email
         FROM auth.users
        WHERE id::text = $1::text
        LIMIT 1`,
      [user.id],
    );
    if (
      !retryResult.rows[0] ||
      String(retryResult.rows[0].email || "").trim().toLowerCase() !== String(user.email || "").trim().toLowerCase()
    ) {
      throw new Error("Emergency Specialist Auth identity mirror could not be established.");
    }
    return { status: "existing" as const, created: false };
  }

  return { status: "created" as const, created: true };
}

export async function createEmergencyTutorAccount(
  pool: Pool,
  input: EmergencyTutorSignupInput,
) {
  const client = await pool.connect();
  const userId = randomUUID();
  const fullName = `${input.firstName} ${input.lastName}`.trim();

  try {
    await client.query("BEGIN");
    const duplicateResult = await client.query<{ source: string }>(
      `SELECT source
         FROM (
           SELECT 'auth' AS source FROM auth.users WHERE lower(email) = $1
           UNION ALL
           SELECT 'public' AS source FROM public.users WHERE lower(email) = $1
         ) duplicates
        LIMIT 1`,
      [input.email],
    );
    if (duplicateResult.rows.length > 0) {
      const error = new Error("An account with this email already exists.");
      (error as Error & { code?: string }).code = "DUPLICATE_EMAIL";
      throw error;
    }

    const passwordHash = await bcrypt.hash(input.password, EMERGENCY_BCRYPT_WORK_FACTOR);
    const userResult = await client.query(
      `INSERT INTO public.users (
         id, email, role, first_name, last_name, name,
         production_link_code, tracking_source, tracking_campaign
       )
       VALUES ($1, $2, 'tutor', $3, $4, $5, $6, $7, $8)
       RETURNING id, email, role, first_name, last_name, name`,
      [
        userId,
        input.email,
        input.firstName,
        input.lastName,
        fullName,
        input.productionLinkCode || null,
        input.trackingSource || null,
        input.trackingCampaign || null,
      ],
    );

    await client.query(
      `INSERT INTO private.emergency_auth_credentials (user_id, password_hash)
       VALUES ($1, $2)`,
      [userId, passwordHash],
    );
    await client.query(
      `INSERT INTO auth.users (
         id, aud, role, email, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at
       ) VALUES (
         $1::uuid, 'authenticated', 'authenticated', $2, NULL,
         jsonb_build_object('provider', 'emergency-db-session', 'providers', jsonb_build_array('emergency-db-session')),
         jsonb_build_object('role', 'tutor', 'name', $3::text),
         now(), now()
       )`,
      [userId, input.email, fullName],
    );
    await client.query("COMMIT");
    return userResult.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function createEmergencyParentAccount(
  pool: Pool,
  input: { email: string; password: string; firstName: string; lastName: string; trackingSource?: string | null; trackingCampaign?: string | null },
) {
  const client = await pool.connect();
  const userId = randomUUID();
  const fullName = `${input.firstName} ${input.lastName}`.trim();
  try {
    await client.query("BEGIN");
    const duplicate = await client.query(
      `SELECT 1 FROM auth.users WHERE lower(email) = $1
       UNION ALL SELECT 1 FROM public.users WHERE lower(email) = $1 LIMIT 1`,
      [input.email],
    );
    if (duplicate.rows.length) {
      const error = new Error("An account with this email already exists.");
      (error as Error & { code?: string }).code = "DUPLICATE_EMAIL";
      throw error;
    }
    const passwordHash = await bcrypt.hash(input.password, EMERGENCY_BCRYPT_WORK_FACTOR);
    const userResult = await client.query(
      `INSERT INTO public.users (id, email, role, first_name, last_name, name, tracking_source, tracking_campaign)
       VALUES ($1, $2, 'parent', $3, $4, $5, $6, $7)
       RETURNING id, email, role, first_name, last_name, name`,
      [userId, input.email, input.firstName, input.lastName, fullName, input.trackingSource || "organic", input.trackingCampaign || null],
    );
    await client.query(
      `INSERT INTO private.emergency_auth_credentials (user_id, password_hash) VALUES ($1, $2)`,
      [userId, passwordHash],
    );
    await client.query(
      `INSERT INTO auth.users (id, aud, role, email, email_confirmed_at, raw_app_meta_data, raw_user_meta_data, created_at, updated_at)
       VALUES ($1::uuid, 'authenticated', 'authenticated', $2, NULL,
         jsonb_build_object('provider', 'emergency-db-session', 'providers', jsonb_build_array('emergency-db-session')),
         jsonb_build_object('role', 'parent', 'name', $3::text), now(), now())`,
      [userId, input.email, fullName],
    );
    await client.query(
      `INSERT INTO public.parents (user_id, full_name, onboarding_type)
       VALUES ($1, $2, 'pending')
       ON CONFLICT (user_id) DO NOTHING`,
      [userId, fullName],
    );
    await client.query("COMMIT");
    return userResult.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function createEmergencyTdAccount(
  pool: Pool,
  input: { email: string; password: string; firstName: string; lastName: string },
) {
  const client = await pool.connect();
  const userId = randomUUID();
  const fullName = `${input.firstName} ${input.lastName}`.trim();
  try {
    await client.query("BEGIN");
    const duplicate = await client.query(
      `SELECT 1 FROM auth.users WHERE lower(email) = $1
       UNION ALL SELECT 1 FROM public.users WHERE lower(email) = $1 LIMIT 1`,
      [input.email],
    );
    if (duplicate.rows.length) {
      const error = new Error("An account with this email already exists.");
      (error as Error & { code?: string }).code = "DUPLICATE_EMAIL";
      throw error;
    }
    const userResult = await client.query(
      `INSERT INTO public.users (id, email, role, first_name, last_name, name)
       VALUES ($1, $2, 'td', $3, $4, $5)
       RETURNING id, email, role, first_name, last_name, name`,
      [userId, input.email, input.firstName, input.lastName, fullName],
    );
    const passwordHash = await bcrypt.hash(input.password, EMERGENCY_BCRYPT_WORK_FACTOR);
    await client.query(
      `INSERT INTO private.emergency_auth_credentials (user_id, password_hash)
       VALUES ($1, $2)`,
      [userId, passwordHash],
    );
    await client.query(
      `INSERT INTO auth.users (
         id, aud, role, email, email_confirmed_at,
         raw_app_meta_data, raw_user_meta_data, created_at, updated_at
       ) VALUES (
         $1::uuid, 'authenticated', 'authenticated', $2, NULL,
         jsonb_build_object('provider', 'emergency-db-session', 'providers', jsonb_build_array('emergency-db-session')),
         jsonb_build_object('role', 'td', 'name', $3::text),
         now(), now()
       )`,
      [userId, input.email, fullName],
    );
    await client.query("COMMIT");
    return userResult.rows[0];
  } catch (error) {
    await client.query("ROLLBACK").catch(() => undefined);
    throw error;
  } finally {
    client.release();
  }
}

export async function verifyEmergencyCredential(passwordHash: string, password: string) {
  return bcrypt.compare(password, passwordHash);
}

export async function verifyEmergencyPasswordForUser(passwordHash: string, password: string) {
  return bcrypt.compare(password, passwordHash);
}

export async function provisionEmergencyCredentialForExistingUser(
  pool: Pool,
  userId: string,
  password: string,
) {
  const passwordHash = await bcrypt.hash(password, EMERGENCY_BCRYPT_WORK_FACTOR);
  await pool.query(
    `INSERT INTO private.emergency_auth_credentials (user_id, password_hash)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO NOTHING`,
    [userId, passwordHash],
  );
}

export async function setEmergencyCredentialForExistingUser(
  pool: Pool,
  userId: string,
  password: string,
) {
  const passwordHash = await bcrypt.hash(password, EMERGENCY_BCRYPT_WORK_FACTOR);
  await pool.query(
    `INSERT INTO private.emergency_auth_credentials (user_id, password_hash)
     VALUES ($1, $2)
     ON CONFLICT (user_id) DO UPDATE
       SET password_hash = EXCLUDED.password_hash`,
    [userId, passwordHash],
  );
}

export function parseEmergencyDocumentEncryptionKey(rawKey?: string): Buffer {
  if (!rawKey || !rawKey.trim()) {
    throw new Error("EMERGENCY_DOCUMENT_ENCRYPTION_KEY is required for emergency onboarding file encryption.");
  }

  const trimmed = rawKey.trim();
  const candidates = [
    Buffer.from(trimmed, "utf8"),
    (() => {
      try {
        return Buffer.from(trimmed, "base64");
      } catch {
        return null;
      }
    })(),
  ].filter((candidate): candidate is Buffer => Boolean(candidate));

  const key = candidates.find((candidate) => candidate.length === 32) ?? null;
  if (!key) {
    throw new Error("EMERGENCY_DOCUMENT_ENCRYPTION_KEY must resolve to exactly 32 bytes of key material.");
  }

  return key;
}

export function createEmergencyFileBundle(plaintext: Buffer, rawKey: string): {
  ciphertext: Buffer;
  iv: Buffer;
  authTag: Buffer;
  sha256: string;
} {
  const key = parseEmergencyDocumentEncryptionKey(rawKey);
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key, iv);
  const ciphertext = Buffer.concat([cipher.update(plaintext), cipher.final()]);
  const authTag = cipher.getAuthTag();
  return {
    ciphertext,
    iv,
    authTag,
    sha256: createHash("sha256").update(plaintext).digest("hex"),
  };
}

export function decryptEmergencyFileBundle(
  bundle: { ciphertext: Buffer; iv: Buffer; authTag: Buffer },
  rawKey: string,
): Buffer {
  const key = parseEmergencyDocumentEncryptionKey(rawKey);
  const decipher = createDecipheriv("aes-256-gcm", key, bundle.iv);
  decipher.setAuthTag(bundle.authTag);
  return Buffer.concat([decipher.update(bundle.ciphertext), decipher.final()]);
}

export async function authenticateEmergencyUser(
  pool: Pool,
  email: string,
  password: string,
  ip: string,
): Promise<{ authUser: EmergencyAuthUser } | EmergencyAuthFailure> {
  const normalizedEmail = email.trim().toLowerCase();
  const now = Date.now();
  const { key, attempt } = getAttempt(normalizedEmail, ip, now);

  if (attempt.blockedUntil > now) {
    return { error: "throttled", reason: "throttled" };
  }

  const result = await pool.query<EmergencyAuthUser & {
    encrypted_password: string | null;
    banned_until: string | null;
    deleted_at: string | null;
    is_anonymous: boolean | null;
  }>(
    `SELECT id, email, encrypted_password, email_confirmed_at, banned_until,
            deleted_at, is_anonymous, raw_app_meta_data, raw_user_meta_data
       FROM auth.users
      WHERE lower(email) = $1
      LIMIT 1`,
    [normalizedEmail],
  );

  const authUser = result.rows[0];
  const isBanned = authUser?.banned_until && new Date(authUser.banned_until).getTime() > now;
  const proofDbAuthMode = isProofDbAuthMode();
  const confirmationSatisfied =
    Boolean(authUser?.email_confirmed_at) || proofDbAuthMode;
  const authUserUnavailable = Boolean(
    authUser &&
      (!authUser.encrypted_password ||
        authUser.deleted_at ||
        authUser.is_anonymous ||
        isBanned ||
        !confirmationSatisfied),
  );
  const authUserMatches = Boolean(
    authUser &&
      authUser.encrypted_password &&
      !authUser.deleted_at &&
      !authUser.is_anonymous &&
      !isBanned &&
      confirmationSatisfied &&
      await verifyEmergencyCredential(authUser.encrypted_password, password),
  );
  const proofDbSessionMirrorWithoutPassword = Boolean(
    proofDbAuthMode &&
      authUser &&
      !authUser.encrypted_password &&
      !authUser.deleted_at &&
      !authUser.is_anonymous &&
      !isBanned &&
      Boolean(authUser.email_confirmed_at) &&
      authUser.raw_app_meta_data?.provider === "proof-db-session",
  );
  const emergencyDbSessionMirrorWithoutPassword = Boolean(
    isEmergencyDbMode() &&
      authUser &&
      !authUser.encrypted_password &&
      !authUser.deleted_at &&
      !authUser.is_anonymous &&
      !isBanned &&
      authUser.raw_app_meta_data?.provider === "emergency-db-session",
  );
  const databaseSessionMirrorWithoutPassword =
    proofDbSessionMirrorWithoutPassword || emergencyDbSessionMirrorWithoutPassword;

  if (authUser && !databaseSessionMirrorWithoutPassword) {
    if (!authUserMatches) {
      const previewSyntheticSharedPasswordAccepted =
        (process.env.VERCEL_ENV === "preview" || proofDbAuthMode) &&
        isPreviewSyntheticSandboxPersonaEmail(normalizedEmail) &&
        password === PREVIEW_SANDBOX_SHARED_PASSWORD &&
        !authUser.deleted_at &&
        !authUser.is_anonymous &&
        !isBanned;

      if (previewSyntheticSharedPasswordAccepted) {
        const publicUserResult = await pool.query<{ id: string }>(
          `SELECT id
             FROM public.users
            WHERE lower(email) = $1
            LIMIT 1`,
          [normalizedEmail],
        );
        const publicUser = publicUserResult.rows[0];
        if (publicUser) {
          await setEmergencyCredentialForExistingUser(
            pool,
            publicUser.id,
            PREVIEW_SANDBOX_SHARED_PASSWORD,
          );
        }

        attempts.delete(key);
        return {
          authUser: {
            id: authUser.id,
            email: authUser.email,
            email_confirmed_at: authUser.email_confirmed_at,
            raw_app_meta_data: authUser.raw_app_meta_data,
            raw_user_meta_data: authUser.raw_user_meta_data,
          },
        };
      }

      recordFailure(key, attempt, now);
      if (attempt.blockedUntil > now) {
        return { error: "throttled", reason: "throttled" };
      }
      return {
        error: "invalid",
        reason: authUserUnavailable ? "account_unavailable" : "password_mismatch",
      };
    }

    attempts.delete(key);
    return {
      authUser: {
        id: authUser.id,
        email: authUser.email,
        email_confirmed_at: authUser.email_confirmed_at,
        raw_app_meta_data: authUser.raw_app_meta_data,
        raw_user_meta_data: authUser.raw_user_meta_data,
      },
    };
  }

  const publicUserResult = await pool.query<{ id: string; email: string; role: string }>(
    `SELECT id, email, role
       FROM public.users
      WHERE lower(email) = $1
      LIMIT 1`,
    [normalizedEmail],
  );

  const publicUser = publicUserResult.rows[0];
  if (!publicUser) {
    recordFailure(key, attempt, now);
    return attempt.blockedUntil > now
      ? { error: "throttled", reason: "throttled" }
      : { error: "invalid", reason: "account_not_found" };
  }

  if (databaseSessionMirrorWithoutPassword && publicUser.id !== authUser?.id) {
    recordFailure(key, attempt, now);
    return attempt.blockedUntil > now
      ? { error: "throttled", reason: "throttled" }
      : { error: "invalid", reason: "account_unavailable" };
  }

  const credentialResult = await pool.query<{ user_id: string; password_hash: string }>(
    `SELECT user_id, password_hash
       FROM private.emergency_auth_credentials
      WHERE user_id = $1
      LIMIT 1`,
    [publicUser.id],
  );

  let credential = credentialResult.rows[0];

  if (process.env.VERCEL_ENV === "preview" || proofDbAuthMode) {
    const sandboxEnrollmentResult = publicUser.role === "parent"
      ? await pool.query<{ id: string }>(
          `SELECT id
             FROM public.parent_enrollments
            WHERE user_id = $1
              AND lower(parent_email) = $2
              AND (
                is_sandbox_account = true
                OR assignment_lane = 'sandbox'
              )
            LIMIT 1`,
          [publicUser.id, normalizedEmail],
        )
      : { rows: [] as Array<{ id: string }> };

    const recognizedSyntheticPersona =
      isPreviewSyntheticSandboxPersonaEmail(normalizedEmail) ||
      Boolean(sandboxEnrollmentResult.rows[0]);

    if (recognizedSyntheticPersona) {
      if (password !== PREVIEW_SANDBOX_SHARED_PASSWORD && !credential?.password_hash) {
        recordFailure(key, attempt, now);
        if (attempt.blockedUntil > now) {
          return { error: "throttled", reason: "throttled" };
        }
        return { error: "invalid", reason: "password_mismatch" };
      }

      const sharedPasswordAlreadyProvisioned = Boolean(
        credential?.password_hash &&
          await verifyEmergencyPasswordForUser(
            credential.password_hash,
            PREVIEW_SANDBOX_SHARED_PASSWORD,
          ),
      );

      if (
        password === PREVIEW_SANDBOX_SHARED_PASSWORD &&
        !sharedPasswordAlreadyProvisioned
      ) {
        await provisionEmergencyCredentialForExistingUser(
          pool,
          publicUser.id,
          PREVIEW_SANDBOX_SHARED_PASSWORD,
        );

        const repairedCredentialResult = await pool.query<{
          user_id: string;
          password_hash: string;
        }>(
          `SELECT user_id, password_hash
             FROM private.emergency_auth_credentials
            WHERE user_id = $1
            LIMIT 1`,
          [publicUser.id],
        );
        credential = repairedCredentialResult.rows[0];
      }
    }
  }

  const fallbackValid = Boolean(
    credential &&
      credential.password_hash &&
      await verifyEmergencyPasswordForUser(credential.password_hash, password),
  );

  if (!fallbackValid) {
    recordFailure(key, attempt, now);
    if (attempt.blockedUntil > now) {
      return { error: "throttled", reason: "throttled" };
    }
    return {
      error: "invalid",
      reason: credential?.password_hash ? "password_mismatch" : "credential_not_provisioned",
    };
  }

  attempts.delete(key);
  return {
    authUser: {
      id: publicUser.id,
      email: publicUser.email,
      email_confirmed_at: null,
      raw_app_meta_data: null,
      raw_user_meta_data: null,
    },
  };
}
