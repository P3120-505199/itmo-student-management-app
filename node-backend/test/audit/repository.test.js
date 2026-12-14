import test from 'node:test';
import assert from 'node:assert/strict';
import { createAuditRepository } from '../../src/audit/repository.js';

test('reads paginated history records from the SQL audit view with filters', async () => {
  const calls = [];
  const pool = {
    async query(sql, values) {
      calls.push({ sql, values });
      if (sql.includes('COUNT(*)')) return { rows: [{ total: '1' }] };
      return { rows: [{
        event_id: '101', student_id: '15', actor: 'admin', action: 'STUDENT_CREATED',
        created_at: new Date('2026-12-01T10:00:00Z'),
        fullname: 'Иванов Иван', isuid: 123456, student_group: 'P3112',
        dormitorynumber: 3, roomnumber: 306, moveindate: '2026-09-01',
        isforeign: false, notes: null, version: 0
      }] };
    }
  };
  const repository = createAuditRepository(pool);
  const result = await repository.list({ page: 0, size: 20, type: 'STUDENT_CREATED', actor: 'adm' });
  assert.equal(result.total, 1);
  assert.equal(result.items[0].eventId, '101');
  assert.equal(result.items[0].student.id, 15);
  assert.equal(result.items[0].type, 'STUDENT_CREATED');
  assert.deepEqual(calls[0].values, ['STUDENT_CREATED', 'adm']);
  assert.deepEqual(calls[1].values, ['STUDENT_CREATED', 'adm', 20, 0]);
  assert.match(calls[1].sql, /FROM audit_log/);
});
