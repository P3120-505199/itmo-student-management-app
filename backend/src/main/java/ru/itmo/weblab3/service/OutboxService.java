package ru.itmo.weblab3.service;

import jakarta.enterprise.context.ApplicationScoped;
import jakarta.json.bind.Jsonb;
import jakarta.json.bind.JsonbBuilder;
import jakarta.persistence.EntityManager;
import jakarta.persistence.PersistenceContext;
import jakarta.transaction.Transactional;
import java.util.LinkedHashMap;
import java.util.Map;
import java.util.UUID;

@ApplicationScoped
public class OutboxService {
    @PersistenceContext(unitName = "studentPU")
    private EntityManager entityManager;

    @Transactional
    public void studentEvent(String eventType, Long studentId, String actor,
                             Object oldData, Object newData) {
        Map<String,Object> payload = new LinkedHashMap<>();
        payload.put("oldData", oldData);
        payload.put("newData", newData);
        try (Jsonb jsonb = JsonbBuilder.create()) {
            entityManager.createNativeQuery("""
                INSERT INTO outbox_events
                  (id, aggregate_type, aggregate_id, event_type, payload, actor)
                VALUES (?1, 'STUDENT', ?2, ?3, CAST(?4 AS jsonb), ?5)
                """)
                .setParameter(1, UUID.randomUUID())
                .setParameter(2, String.valueOf(studentId))
                .setParameter(3, eventType)
                .setParameter(4, jsonb.toJson(payload))
                .setParameter(5, actor == null || actor.isBlank() ? "unknown" : actor)
                .executeUpdate();
        } catch (Exception e) {
            throw new IllegalStateException("Unable to persist student outbox event", e);
        }
    }
}
