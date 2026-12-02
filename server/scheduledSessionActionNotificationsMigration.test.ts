import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PGlite } from "@electric-sql/pglite";

const migration = readFileSync(new URL("../migrations/20261202_resolve_scheduled_session_action_notifications.sql", import.meta.url), "utf8");

test("scheduled session action notifications track the current confirmation state", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TYPE notification_channel AS ENUM ('action_required', 'informational');
      CREATE TABLE notifications (
        id serial PRIMARY KEY,
        recipient_user_id varchar NOT NULL,
        actor_user_id varchar,
        channel notification_channel NOT NULL,
        title varchar NOT NULL,
        message text NOT NULL,
        link varchar,
        entity_type varchar,
        entity_id varchar,
        is_read boolean NOT NULL DEFAULT false,
        read_at timestamp,
        created_at timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE scheduled_sessions (
        id uuid PRIMARY KEY,
        type varchar,
        status varchar NOT NULL,
        scheduled_time timestamptz NOT NULL,
        timezone varchar,
        tutor_id varchar NOT NULL,
        parent_id varchar NOT NULL,
        recording_status varchar
      );
      CREATE FUNCTION create_notification_row(
        p_recipient_user_id varchar, p_channel notification_channel,
        p_title varchar, p_message text, p_link varchar,
        p_entity_type varchar, p_entity_id uuid, p_actor_user_id varchar
      ) RETURNS void LANGUAGE sql AS $$
        INSERT INTO notifications(recipient_user_id, channel, title, message, link, entity_type, entity_id, actor_user_id)
        VALUES (p_recipient_user_id, p_channel, p_title, p_message, p_link, p_entity_type, p_entity_id::text, p_actor_user_id)
      $$;
      CREATE FUNCTION notify_scheduled_session_changes() RETURNS trigger
        LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
      CREATE TRIGGER trg_notify_scheduled_session_changes
        AFTER INSERT OR UPDATE ON scheduled_sessions
        FOR EACH ROW EXECUTE FUNCTION notify_scheduled_session_changes();
    `);
    await db.exec(migration);
    await db.exec(`
      INSERT INTO scheduled_sessions(id, type, status, scheduled_time, timezone, tutor_id, parent_id)
      VALUES ('00000000-0000-4000-8000-000000000001', 'intro', 'pending_tutor_confirmation', now(), 'Africa/Johannesburg', 'tutor-1', 'parent-1');
      UPDATE scheduled_sessions SET status = 'confirmed' WHERE id = '00000000-0000-4000-8000-000000000001';
    `);
    const rows = await db.query<{ channel: string; title: string; recipient_user_id: string }>(
      "SELECT channel, title, recipient_user_id FROM notifications ORDER BY id",
    );
    assert.equal(rows.rows.filter((row) => row.channel === "action_required").length, 0);
    assert.equal(rows.rows.filter((row) => row.title === "Lesson confirmed").length, 2);
  } finally {
    await db.close();
  }
});

test("migration backfill removes obsolete confirmation alerts while retaining current ones", async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      CREATE TYPE notification_channel AS ENUM ('action_required', 'informational');
      CREATE TABLE notifications (
        id serial PRIMARY KEY, recipient_user_id varchar NOT NULL, actor_user_id varchar,
        channel notification_channel NOT NULL, title varchar NOT NULL, message text NOT NULL,
        link varchar, entity_type varchar, entity_id varchar, is_read boolean NOT NULL DEFAULT false,
        read_at timestamp, created_at timestamp NOT NULL DEFAULT now()
      );
      CREATE TABLE scheduled_sessions (
        id uuid PRIMARY KEY, type varchar, status varchar NOT NULL, scheduled_time timestamptz NOT NULL,
        timezone varchar, tutor_id varchar NOT NULL, parent_id varchar NOT NULL, recording_status varchar
      );
      CREATE FUNCTION create_notification_row(p_recipient_user_id varchar, p_channel notification_channel,
        p_title varchar, p_message text, p_link varchar, p_entity_type varchar, p_entity_id uuid,
        p_actor_user_id varchar) RETURNS void LANGUAGE plpgsql AS $$ BEGIN RETURN; END $$;
      CREATE FUNCTION notify_scheduled_session_changes() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RETURN NEW; END $$;
      CREATE TRIGGER trg_notify_scheduled_session_changes AFTER INSERT OR UPDATE ON scheduled_sessions
        FOR EACH ROW EXECUTE FUNCTION notify_scheduled_session_changes();
      INSERT INTO scheduled_sessions(id, status, scheduled_time, tutor_id, parent_id) VALUES
        ('00000000-0000-4000-8000-000000000001', 'confirmed', now(), 'tutor-1', 'parent-1'),
        ('00000000-0000-4000-8000-000000000002', 'pending_tutor_confirmation', now(), 'tutor-2', 'parent-2');
      INSERT INTO notifications(recipient_user_id, channel, title, message, entity_type, entity_id) VALUES
        ('tutor-1', 'action_required', 'New lesson awaiting confirmation', 'old', 'scheduled_session', '00000000-0000-4000-8000-000000000001'),
        ('tutor-2', 'action_required', 'New lesson awaiting confirmation', 'current', 'scheduled_session', '00000000-0000-4000-8000-000000000002');
    `);
    await db.exec(migration);
    const rows = await db.query<{ recipient_user_id: string }>("SELECT recipient_user_id FROM notifications");
    assert.deepEqual(rows.rows, [{ recipient_user_id: "tutor-2" }]);
  } finally {
    await db.close();
  }
});
