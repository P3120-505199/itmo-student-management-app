-- Integrity checks for soft delete. Every query must return 0 rows.
-- Usage: psql -U "$POSTGRES_USER" -d "$POSTGRES_DB" -f /checks/soft_delete_integrity.sql

-- 1. Every student has a latest history snapshot.
SELECT s.id
FROM students s
LEFT JOIN LATERAL (
    SELECT version, event_type, created_at
    FROM students_history
    WHERE student_id = s.id
    ORDER BY version DESC
    LIMIT 1
) h ON TRUE
WHERE h.version IS NULL;

-- 2. deleted_at agrees with the latest snapshot (set only for STUDENT_DELETED, equal to its created_at).
SELECT s.id, s.deleted_at, h.event_type, h.created_at
FROM students s
JOIN LATERAL (
    SELECT version, event_type, created_at
    FROM students_history
    WHERE student_id = s.id
    ORDER BY version DESC
    LIMIT 1
) h ON TRUE
WHERE s.version IS DISTINCT FROM h.version
   OR s.deleted_at IS DISTINCT FROM
      CASE WHEN h.event_type = 'STUDENT_DELETED' THEN h.created_at ELSE NULL END;
