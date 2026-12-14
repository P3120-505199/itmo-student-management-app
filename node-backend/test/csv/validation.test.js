import test from 'node:test';
import assert from 'node:assert/strict';
import { validateHeaders } from '../../src/csv/validation.js';
import { validateStudentRow } from '../../src/csv/validation.js';
import { CSV_HEADERS } from '../../src/csv/constants.js';

const today = new Date('2026-12-01T00:00:00Z');
test('accepts the exact CSV header contract', () => { assert.doesNotThrow(() => validateHeaders(CSV_HEADERS)); });
test('rejects reordered or missing headers', () => { assert.throws(() => validateHeaders([...CSV_HEADERS].reverse()), /CSV заголовки/); });
test('validates and converts student values', () => {
  const result = validateStudentRow(['Иванов Иван', '123456', 'P3224', '2', '305', '2026-09-01', 'false', 'note'], today);
  assert.equal(result.valid, true);
  assert.deepEqual(result.student, { fullName: 'Иванов Иван', isuId: 123456, group: 'P3224', dormitoryNumber: 2, roomNumber: 305, moveInDate: '2026-09-01', isForeign: false, notes: 'note' });
});
test('rejects a future date and invalid group', () => {
  const result = validateStudentRow(['A', '123456', 'bad', '2', '305', '2027-01-01', 'true', ''], today);
  assert.equal(result.valid, false);
  assert.ok(result.errors.some(x => x.includes('группа')));
  assert.ok(result.errors.some(x => x.includes('прошлом')));
});
