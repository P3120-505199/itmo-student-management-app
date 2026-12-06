package ru.itmo.weblab3.service;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.transaction.Transactional;

import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

@ApplicationScoped
public class OutboxService {

    @PersistenceContext(unitName = "studentPU")
    private EntityManager entityManager;

    /** Links the event to the immutable history version in the same JTA transaction. */
    @Transactional
    public void studentEvent(Long historyId) {
        entityManager.createNativeQuery("""
            INSERT INTO outbox_events (history_id)
            VALUES (?1)
            """)
            .setParameter(1, historyId)
            .executeUpdate();
    }

    @Transactional
    public List<Map<String, Object>> findPending(int limit) {
        @SuppressWarnings("unchecked")
        List<Object[]> rows = entityManager.createNativeQuery("""
            SELECT h.id, h.student_id, h.event_type, h.actor,
                   to_char(h.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),
                   h.fullname, h.isuid, h.student_group, h.dormitorynumber,
                   h.roomnumber, h.moveindate::text, h.isforeign, h.notes, h.version
            FROM outbox_events o
            JOIN students_history h ON h.id = o.history_id
            WHERE o.processed_at IS NULL
            ORDER BY h.created_at, h.id
            LIMIT ?1
            """)
            .setParameter(1, limit)
            .getResultList();

        List<Map<String, Object>> events = new ArrayList<>();
        for (Object[] row : rows) {
            Map<String, Object> student = new LinkedHashMap<>();
            student.put("id", ((Number) row[1]).longValue());
            student.put("fullName", row[5]);
            student.put("isuId", ((Number) row[6]).intValue());
            student.put("group", row[7]);
            student.put("dormitoryNumber", ((Number) row[8]).intValue());
            student.put("roomNumber", ((Number) row[9]).intValue());
            student.put("moveInDate", row[10]);
            student.put("isForeign", row[11]);
            student.put("notes", row[12]);
            student.put("version", ((Number) row[13]).longValue());

            Map<String, Object> event = new LinkedHashMap<>();
            event.put("historyId", ((Number) row[0]).longValue());
            event.put("studentId", ((Number) row[1]).longValue());
            event.put("eventType", row[2]);
            event.put("actor", row[3]);
            event.put("occurredAt", row[4]);
            event.put("student", student);
            events.add(event);
        }
        return events;
    }

    @Transactional
    public boolean acknowledge(long historyId) {
        return entityManager.createNativeQuery("""
            UPDATE outbox_events
            SET processed_at = now(), attempts = attempts + 1, last_error = NULL
            WHERE history_id = ?1 AND processed_at IS NULL
            """)
            .setParameter(1, historyId)
            .executeUpdate() == 1;
    }

    @Transactional
    public void recordFailure(long historyId, String message) {
        entityManager.createNativeQuery("""
            UPDATE outbox_events
            SET attempts = attempts + 1, last_error = ?2
            WHERE history_id = ?1 AND processed_at IS NULL
            """)
            .setParameter(1, historyId)
            .setParameter(2, message == null ? "Unknown delivery error" : message.substring(0, Math.min(message.length(), 2000)))
            .executeUpdate();
    }
}
