-- Action-required session notifications represent the current pending state.
-- Remove them when the session is confirmed, completed, moved, or reassigned.
CREATE OR REPLACE FUNCTION public.notify_scheduled_session_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
DECLARE
  lesson_label text;
  parent_link text := '/client/parent/updates';
  tutor_link text := '/tutor/updates';
  student_link text := '/client/student/updates';
  session_state_changed boolean := false;
BEGIN
  lesson_label := upper(coalesce(NEW.type, 'session')) || ' lesson on ' ||
    to_char(
      NEW.scheduled_time AT TIME ZONE COALESCE(NULLIF(NEW.timezone, ''), 'Africa/Johannesburg'),
      'Mon DD at HH24:MI'
    );

  IF TG_OP = 'UPDATE' THEN
    session_state_changed := NEW.status IS DISTINCT FROM OLD.status
      OR NEW.scheduled_time IS DISTINCT FROM OLD.scheduled_time
      OR NEW.timezone IS DISTINCT FROM OLD.timezone
      OR NEW.tutor_id IS DISTINCT FROM OLD.tutor_id
      OR NEW.parent_id IS DISTINCT FROM OLD.parent_id
      OR NEW.type IS DISTINCT FROM OLD.type;

    IF session_state_changed THEN
      DELETE FROM public.notifications
      WHERE entity_type = 'scheduled_session'
        AND entity_id = NEW.id::text
        AND channel = 'action_required'
        AND title IN ('New lesson awaiting confirmation', 'Lesson awaiting your confirmation');

      IF NEW.status = 'pending_tutor_confirmation' THEN
        PERFORM create_notification_row(
          NEW.tutor_id, 'action_required', 'New lesson awaiting confirmation',
          'You have a new ' || lower(coalesce(NEW.type, 'session')) || ' lesson to confirm: ' || lesson_label,
          tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
        );
      ELSIF NEW.status = 'pending_parent_confirmation' THEN
        PERFORM create_notification_row(
          NEW.parent_id, 'action_required', 'Lesson awaiting your confirmation',
          'A ' || lower(coalesce(NEW.type, 'session')) || ' lesson is waiting for your confirmation: ' || lesson_label,
          parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
        );
      END IF;
    END IF;
  ELSIF TG_OP = 'INSERT' THEN
    IF NEW.status = 'pending_tutor_confirmation' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'action_required', 'New lesson awaiting confirmation',
        'You have a new ' || lower(coalesce(NEW.type, 'session')) || ' lesson to confirm: ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
    ELSIF NEW.status = 'pending_parent_confirmation' THEN
      PERFORM create_notification_row(
        NEW.parent_id, 'action_required', 'Lesson awaiting your confirmation',
        'A ' || lower(coalesce(NEW.type, 'session')) || ' lesson is waiting for your confirmation: ' || lesson_label,
        parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
      );
    ELSIF NEW.status = 'confirmed' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'informational', 'Lesson confirmed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson has been confirmed: ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
      PERFORM create_notification_row(
        NEW.parent_id, 'informational', 'Lesson confirmed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson has been confirmed: ' || lesson_label,
        parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
      );
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'confirmed' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'informational', 'Lesson confirmed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson has been confirmed: ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
      PERFORM create_notification_row(
        NEW.parent_id, 'informational', 'Lesson confirmed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson has been confirmed: ' || lesson_label,
        parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
      );
    ELSIF NEW.status = 'completed' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'informational', 'Lesson completed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson is now marked completed: ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
      PERFORM create_notification_row(
        NEW.parent_id, 'informational', 'Lesson completed',
        'Your ' || lower(coalesce(NEW.type, 'session')) || ' lesson is now marked completed: ' || lesson_label,
        parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
      );
    END IF;
  END IF;

  IF TG_OP = 'UPDATE' AND NEW.recording_status IS DISTINCT FROM OLD.recording_status THEN
    IF NEW.recording_status = 'recording_required' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'action_required', 'Recording required',
        'Upload the recording for ' || lower(coalesce(NEW.type, 'session')) || ': ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
    ELSIF NEW.recording_status = 'recording_uploaded' THEN
      PERFORM create_notification_row(
        NEW.tutor_id, 'informational', 'Recording uploaded',
        'Recording received for ' || lower(coalesce(NEW.type, 'session')) || ': ' || lesson_label,
        tutor_link, 'scheduled_session', NEW.id, NEW.parent_id
      );
      PERFORM create_notification_row(
        NEW.parent_id, 'informational', 'Recording uploaded',
        'Recording received for ' || lower(coalesce(NEW.type, 'session')) || ': ' || lesson_label,
        parent_link, 'scheduled_session', NEW.id, NEW.tutor_id
      );
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

-- Repair existing inboxes. Keep alerts only when the matching recipient still
-- owns the pending action represented by that alert.
DELETE FROM public.notifications n
USING public.scheduled_sessions s
WHERE n.entity_type = 'scheduled_session'
  AND n.entity_id = s.id::text
  AND n.channel = 'action_required'
  AND (
    (n.title = 'New lesson awaiting confirmation'
      AND (s.status <> 'pending_tutor_confirmation' OR n.recipient_user_id <> s.tutor_id::text))
    OR
    (n.title = 'Lesson awaiting your confirmation'
      AND (s.status <> 'pending_parent_confirmation' OR n.recipient_user_id <> s.parent_id::text))
  );
