import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';

test('appendAuditEvent validates contract and is idempotent', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-service-test-'));
  const previous = process.env.AUDIT_FILE;
  process.env.AUDIT_FILE = join(dir, 'audit.jsonl');
  try {
    const { appendAuditEvent, listAuditEvents } = await import(`../../src/audit/service.js?case=${Date.now()}`);
    const event = { eventId: 'event-1', type: 'STUDENT_CREATED', occurredAt: '2026-11-30T17:00:00Z', actor: 'admin', student: { id: 7, isuId: 123456, fullName: 'Иванов Иван' } };
    assert.equal(await appendAuditEvent(event), true);
    assert.equal(await appendAuditEvent(event), true);
    const result = await listAuditEvents({ page: 0, size: 20, type: 'STUDENT_CREATED', actor: 'adm' });
    assert.equal(result.total, 1);
    assert.equal(result.items[0].student.id, 7);
    await assert.rejects(appendAuditEvent({ ...event, eventId: '', type: 'OTHER' }), /eventId/);
  } finally {
    if (previous === undefined) delete process.env.AUDIT_FILE; else process.env.AUDIT_FILE = previous;
    await rm(dir, { recursive: true, force: true });
  }
});
