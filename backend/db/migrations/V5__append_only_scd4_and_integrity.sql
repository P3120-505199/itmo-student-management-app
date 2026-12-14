-- Normalize the history table to append-only SCD Type 4 and enforce current/history consistency.
BEGIN;

-- Preserve the old interval start as the event registration timestamp.
ALTER TABLE students_history RENAME COLUMN valid_from TO created_at;
ALTER TABLE students_history DROP CONSTRAINT IF EXISTS chk_students_history_interval;
ALTER TABLE students_history DROP COLUMN valid_to;

DROP INDEX IF EXISTS uq_student_current_history;
CREATE INDEX IF NOT EXISTS idx_students_history_student_version
    ON students_history(student_id, version DESC);

-- A history snapshot is append-only. Only migrations run before this trigger is installed.
CREATE OR REPLACE FUNCTION reject_students_history_mutation()
RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'students_history is append-only; UPDATE/DELETE is forbidden';
END;
$$;

DROP TRIGGER IF EXISTS trg_students_history_immutable ON students_history;
CREATE TRIGGER trg_students_history_immutable
BEFORE UPDATE OR DELETE ON students_history
FOR EACH ROW EXECUTE FUNCTION reject_students_history_mutation();

-- No Outbox backfill: V4 has already moved UNPROCESSED legacy events into outbox_events, and
-- historical snapshots without a pending event intentionally have no Outbox row (the queue holds
-- only undelivered events; delivered ones are deleted after ACK). Old events are never marked as
-- delivered automatically.

-- Deferred validation runs at transaction commit, after both current row and snapshot
-- have been written by StudentService. It does not require an Outbox row: the row is deleted
-- after a successful ACK, so its presence is not a permanent invariant.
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

-- A NEW history version must be enqueued in outbox_events in the same transaction. The check is
-- bound to the INSERT of the snapshot, so later deletion of the Outbox row after ACK is allowed.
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


-- Validate the migration result before enforcing the invariant for future transactions.
DO $$
DECLARE
    inconsistent_count BIGINT;
BEGIN
    SELECT COUNT(*) INTO inconsistent_count
    FROM students s
    LEFT JOIN LATERAL (
        SELECT h.version, h.fullname, h.isuid, h.student_group, h.dormitorynumber,
               h.roomnumber, h.moveindate, h.isforeign, h.notes
        FROM students_history h
        WHERE h.student_id = s.id
        ORDER BY h.version DESC
        LIMIT 1
    ) h ON TRUE
    WHERE h.version IS NULL
       OR h.version IS DISTINCT FROM s.version
       OR ROW(s.fullname, s.isuid, s.student_group, s.dormitorynumber,
              s.roomnumber, s.moveindate, s.isforeign, s.notes)
          IS DISTINCT FROM
          ROW(h.fullname, h.isuid, h.student_group, h.dormitorynumber,
              h.roomnumber, h.moveindate, h.isforeign, h.notes);

    IF inconsistent_count > 0 THEN
        RAISE EXCEPTION
          'SCD migration validation failed: % students have no matching latest history snapshot',
          inconsistent_count;
    END IF;
END;
$$;

-- Record the migration boundary and legacy events that cannot be attached to the
-- new FK-based history (for example, students physically deleted by the old code).
CREATE TABLE IF NOT EXISTS scd_migration_report (
    metric VARCHAR(80) PRIMARY KEY,
    metric_value BIGINT NOT NULL,
    details TEXT NOT NULL,
    recorded_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
INSERT INTO scd_migration_report(metric, metric_value, details)
SELECT 'history_rows', COUNT(*), 'Snapshots present after SCD4 migration'
FROM students_history
ON CONFLICT (metric) DO UPDATE SET
    metric_value = EXCLUDED.metric_value, details = EXCLUDED.details,
    recorded_at = now();
INSERT INTO scd_migration_report(metric, metric_value, details)
SELECT 'outbox_pending_events', COUNT(*),
       'Unprocessed legacy events moved by V4 into the Outbox queue; none were marked as delivered'
FROM outbox_events
ON CONFLICT (metric) DO UPDATE SET
    metric_value = EXCLUDED.metric_value, details = EXCLUDED.details,
    recorded_at = now();
INSERT INTO scd_migration_report(metric, metric_value, details)
SELECT 'baseline_rows', COUNT(*), 'Current snapshots created with STUDENT_BASELINED'
FROM students_history WHERE event_type = 'STUDENT_BASELINED'
ON CONFLICT (metric) DO UPDATE SET
    metric_value = EXCLUDED.metric_value, details = EXCLUDED.details,
    recorded_at = now();

DO $$
BEGIN
    IF to_regclass('public.outbox_events_legacy') IS NOT NULL THEN
        EXECUTE $q$
            INSERT INTO scd_migration_report(metric, metric_value, details)
            SELECT 'legacy_events_without_parent', COUNT(*),
                   'Legacy events retained in outbox_events_legacy but not linkable to students_history because the student row is absent'
            FROM outbox_events_legacy e
            WHERE CASE
                WHEN e.aggregate_id ~ '^[0-9]+$' THEN NOT EXISTS (
                    SELECT 1 FROM students s WHERE s.id = e.aggregate_id::bigint
                )
                ELSE TRUE
            END
            ON CONFLICT (metric) DO UPDATE SET
                metric_value = EXCLUDED.metric_value, details = EXCLUDED.details,
                recorded_at = now()
        $q$;
        EXECUTE $q$
            INSERT INTO scd_migration_report(metric, metric_value, details)
            SELECT 'legacy_events_total', COUNT(*),
                   'All archived JSONB Outbox events retained for audit/recovery'
            FROM outbox_events_legacy
            ON CONFLICT (metric) DO UPDATE SET
                metric_value = EXCLUDED.metric_value, details = EXCLUDED.details,
                recorded_at = now()
        $q$;
    END IF;
END;
$$;

-- A transactionally serialized dataset revision for CSV snapshot validation.
CREATE TABLE IF NOT EXISTS dataset_revision (
    singleton BOOLEAN PRIMARY KEY DEFAULT TRUE CHECK (singleton),
    revision BIGINT NOT NULL
);
INSERT INTO dataset_revision(singleton, revision)
VALUES (TRUE, COALESCE((SELECT MAX(id) FROM students_history), 0))
ON CONFLICT (singleton) DO NOTHING;

COMMIT;
