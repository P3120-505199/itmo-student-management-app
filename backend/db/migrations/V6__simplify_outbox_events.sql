-- Simplify Transactional Outbox to a queue of undelivered events: outbox_events(history_id).
-- For databases that already ran the previous V4/V5 or the previous init.sql, where
-- outbox_events had created_at / processed_at / attempts / last_error. On a database created
-- by the current init.sql (or by the current V4 + V5) this migration changes nothing of substance.
BEGIN;

-- 1. Best-effort recovery: the previous V5 marked EVERY pre-V5 snapshot as processed, including
--    snapshots of legacy events that were never delivered. Re-queue those, matching the archive
--    outbox_events_legacy (processed_at IS NULL) to snapshots by student, event type and the
--    1-second window after the legacy event time (V4 stored created_at + rn microseconds).
CREATE TABLE IF NOT EXISTS scd_migration_report (
    metric VARCHAR(80) PRIMARY KEY,
    metric_value BIGINT NOT NULL,
    details TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

DO $migration$
DECLARE
    pending_total BIGINT := 0;
    pending_requeued BIGINT := 0;
BEGIN
    IF to_regclass('public.outbox_events_legacy') IS NOT NULL THEN
        EXECUTE $sql$
            SELECT COUNT(*) FROM outbox_events_legacy WHERE processed_at IS NULL
        $sql$ INTO pending_total;

        IF pending_total > 0 THEN
            -- Matching is exact only for new-style tables; hold the result in a temp table.
            CREATE TEMP TABLE v6_requeue ON COMMIT DROP AS
            SELECT DISTINCT h.id AS history_id
            FROM students_history h
            JOIN outbox_events_legacy e
              ON e.processed_at IS NULL
             AND e.aggregate_id ~ '^[0-9]+$'
             AND h.student_id = e.aggregate_id::bigint
             AND h.event_type = e.event_type
             AND h.created_at >= COALESCE(e.created_at, h.created_at)
             AND h.created_at <  COALESCE(e.created_at, h.created_at) + interval '1 second';
            SELECT COUNT(*) INTO pending_requeued FROM v6_requeue;
        END IF;
    END IF;

    IF pending_total > pending_requeued THEN
        RAISE WARNING
          'V6: % of % unprocessed legacy Outbox events could not be matched to a snapshot and stay only in outbox_events_legacy',
          pending_total - pending_requeued, pending_total;
    END IF;

    INSERT INTO scd_migration_report(metric, metric_value, details)
    VALUES ('legacy_pending_events_total', pending_total,
            'Unprocessed events found in outbox_events_legacy when V6 ran')
    ON CONFLICT (metric) DO UPDATE SET
        metric_value = EXCLUDED.metric_value, details = EXCLUDED.details, recorded_at = now();
    INSERT INTO scd_migration_report(metric, metric_value, details)
    VALUES ('legacy_pending_events_requeued', pending_requeued,
            'Unprocessed legacy events re-queued into outbox_events by V6')
    ON CONFLICT (metric) DO UPDATE SET
        metric_value = EXCLUDED.metric_value, details = EXCLUDED.details, recorded_at = now();
END
$migration$;

-- 2. Convert the table to history_id only. Processed rows are no longer needed: the full
--    history stays in students_history; only undelivered events remain in the queue.
DO $migration$
BEGIN
    IF EXISTS (
        SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'public' AND table_name = 'outbox_events' AND column_name = 'processed_at'
    ) THEN
        DELETE FROM outbox_events WHERE processed_at IS NOT NULL;
        ALTER TABLE outbox_events
            DROP COLUMN processed_at,
            DROP COLUMN attempts,
            DROP COLUMN last_error,
            DROP COLUMN created_at;
    END IF;

    IF to_regclass('pg_temp.v6_requeue') IS NOT NULL THEN
        INSERT INTO outbox_events (history_id)
        SELECT history_id FROM v6_requeue
        ON CONFLICT (history_id) DO NOTHING;
    END IF;
END
$migration$;

DROP INDEX IF EXISTS idx_outbox_pending;
DELETE FROM scd_migration_report WHERE metric = 'history_rows_with_outbox';

-- 3. Consistency trigger: fixed LATERAL (sh.id) and no permanent Outbox requirement.
CREATE OR REPLACE FUNCTION assert_student_history_consistency()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target_student_id BIGINT;
    current_version BIGINT;
    history_version BIGINT;
    latest_history_id BIGINT;
    fields_match BOOLEAN;
BEGIN
    IF TG_TABLE_NAME = 'students' THEN
        target_student_id := NEW.id;
    ELSE
        target_student_id := NEW.student_id;
    END IF;

    SELECT s.version, h.version, h.id,
           ROW(s.fullname, s.isuid, s.student_group, s.dormitorynumber,
               s.roomnumber, s.moveindate, s.isforeign, s.notes)
           IS NOT DISTINCT FROM
           ROW(h.fullname, h.isuid, h.student_group, h.dormitorynumber,
               h.roomnumber, h.moveindate, h.isforeign, h.notes)
      INTO current_version, history_version, latest_history_id, fields_match
      FROM students s
      LEFT JOIN LATERAL (
          SELECT sh.id, sh.version, sh.fullname, sh.isuid, sh.student_group,
                 sh.dormitorynumber, sh.roomnumber, sh.moveindate,
                 sh.isforeign, sh.notes
          FROM students_history sh
          WHERE sh.student_id = s.id
          ORDER BY sh.version DESC
          LIMIT 1
      ) h ON TRUE
     WHERE s.id = target_student_id;

    IF NOT FOUND OR history_version IS NULL
       OR current_version IS DISTINCT FROM history_version
       OR fields_match IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION
          'students/current history mismatch for student_id=% (latest history_id=%)',
          target_student_id, latest_history_id
          USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_students_history_consistency_students ON students;
CREATE CONSTRAINT TRIGGER trg_students_history_consistency_students
AFTER INSERT OR UPDATE ON students
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_student_history_consistency();

DROP TRIGGER IF EXISTS trg_students_history_consistency_history ON students_history;
CREATE CONSTRAINT TRIGGER trg_students_history_consistency_history
AFTER INSERT ON students_history
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_student_history_consistency();

-- 4. Every NEW history version must be enqueued together with it (checked at commit).
CREATE OR REPLACE FUNCTION assert_history_outbox_enqueued()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM outbox_events o WHERE o.history_id = NEW.id) THEN
        RAISE EXCEPTION
          'outbox event was not created together with students_history id=%', NEW.id
          USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_students_history_outbox_enqueued ON students_history;
CREATE CONSTRAINT TRIGGER trg_students_history_outbox_enqueued
AFTER INSERT ON students_history
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION assert_history_outbox_enqueued();

COMMIT;
