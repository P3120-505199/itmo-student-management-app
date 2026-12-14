-- Soft delete in SCD Type 4: students.deleted_at (NULL = active, NOT NULL = logically deleted).
-- students_history is NOT changed: the deletion time is created_at of the STUDENT_DELETED event.
-- Apply after V6 (or after V5 + V6 on databases that already ran them) as the schema owner.
-- The migration is transactional and creates no history snapshots, no Outbox rows and does not
-- change student versions.
BEGIN;

-- Baseline for the "nothing but deleted_at changed" check at the end.
CREATE TEMP TABLE v7_before ON COMMIT DROP AS
SELECT (SELECT COUNT(*) FROM students_history) AS history_rows,
       (SELECT COUNT(*) FROM outbox_events)    AS outbox_rows,
       (SELECT COALESCE(SUM(version), 0) FROM students) AS version_sum,
       (SELECT COUNT(*) FROM students)         AS student_rows;

-- 1. New column. Active students keep NULL.
ALTER TABLE students ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ DEFAULT NULL;

-- 2. Backfill from the latest history event, only if it is STUDENT_DELETED.
UPDATE students s
SET deleted_at = h.created_at
FROM (
    SELECT DISTINCT ON (student_id) student_id, event_type, created_at
    FROM students_history
    ORDER BY student_id, version DESC
) h
WHERE h.student_id = s.id
  AND h.event_type = 'STUDENT_DELETED'
  AND s.deleted_at IS DISTINCT FROM h.created_at;

-- 3. Partial index for the active set.
CREATE INDEX IF NOT EXISTS idx_students_active_id
    ON students(id) WHERE deleted_at IS NULL;

-- 4. Consistency trigger function: previous checks + deleted_at consistency.
--    The existing DEFERRABLE INITIALLY DEFERRED constraint triggers keep using it.
CREATE OR REPLACE FUNCTION assert_student_history_consistency()
RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    target_student_id BIGINT;
    current_version BIGINT;
    history_version BIGINT;
    latest_history_id BIGINT;
    fields_match BOOLEAN;
    deleted_match BOOLEAN;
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
               h.roomnumber, h.moveindate, h.isforeign, h.notes),
           -- soft delete: deleted_at is set exactly when the latest snapshot is STUDENT_DELETED
           -- and equals the time of that event
           s.deleted_at IS NOT DISTINCT FROM
               CASE
                   WHEN h.event_type = 'STUDENT_DELETED'
                       THEN h.created_at
                   ELSE NULL
               END
      INTO current_version, history_version, latest_history_id, fields_match, deleted_match
      FROM students s
      LEFT JOIN LATERAL (
          SELECT sh.id, sh.version, sh.event_type, sh.created_at,
                 sh.fullname, sh.isuid, sh.student_group,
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
       OR fields_match IS DISTINCT FROM TRUE
       OR deleted_match IS DISTINCT FROM TRUE THEN
        RAISE EXCEPTION
          'students/current history mismatch for student_id=% (latest history_id=%)',
          target_student_id, latest_history_id
          USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END;
$$;

-- 5. Validate existing data before COMMIT.
DO $$
DECLARE
    inconsistent BIGINT;
    before_state RECORD;
BEGIN
    -- Final check from the specification: every student has a latest snapshot.
    SELECT COUNT(*) INTO inconsistent
    FROM students s
    LEFT JOIN LATERAL (
        SELECT version, event_type, created_at
        FROM students_history
        WHERE student_id = s.id
        ORDER BY version DESC
        LIMIT 1
    ) h ON TRUE
    WHERE h.version IS NULL;
    IF inconsistent > 0 THEN
        RAISE EXCEPTION 'V7 validation failed: % students have no history snapshot', inconsistent;
    END IF;

    -- deleted_at must match the latest snapshot, version must match, fields must match.
    SELECT COUNT(*) INTO inconsistent
    FROM students s
    JOIN LATERAL (
        SELECT version, event_type, created_at, fullname, isuid, student_group,
               dormitorynumber, roomnumber, moveindate, isforeign, notes
        FROM students_history
        WHERE student_id = s.id
        ORDER BY version DESC
        LIMIT 1
    ) h ON TRUE
    WHERE s.version IS DISTINCT FROM h.version
       OR ROW(s.fullname, s.isuid, s.student_group, s.dormitorynumber,
              s.roomnumber, s.moveindate, s.isforeign, s.notes)
          IS DISTINCT FROM
          ROW(h.fullname, h.isuid, h.student_group, h.dormitorynumber,
              h.roomnumber, h.moveindate, h.isforeign, h.notes)
       OR s.deleted_at IS DISTINCT FROM
          CASE WHEN h.event_type = 'STUDENT_DELETED' THEN h.created_at ELSE NULL END;
    IF inconsistent > 0 THEN
        RAISE EXCEPTION 'V7 validation failed: % students are inconsistent with their latest snapshot', inconsistent;
    END IF;

    -- The migration must not have touched history, Outbox or versions.
    SELECT * INTO before_state FROM v7_before;
    IF (SELECT COUNT(*) FROM students_history) <> before_state.history_rows
       OR (SELECT COUNT(*) FROM outbox_events) <> before_state.outbox_rows
       OR (SELECT COALESCE(SUM(version), 0) FROM students) <> before_state.version_sum
       OR (SELECT COUNT(*) FROM students) <> before_state.student_rows THEN
        RAISE EXCEPTION 'V7 validation failed: history, Outbox or student versions changed';
    END IF;
END
$$;

COMMIT;
