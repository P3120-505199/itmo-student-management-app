import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { importCsv } from '../../src/csv/import.js';

const header = 'fullName,isuId,group,dormitoryNumber,roomNumber,moveInDate,isForeign,notes\n';
const row = (isu, name = 'Иванов Иван') => `${name},${isu},P3224,2,305,2026-09-01,false,\n`;
const today = new Date('2026-12-01T00:00:00Z');

test('imports rows sequentially and skips repeated ISU in the file', async () => {
  const calls = [];
  const report = await importCsv({ source: Readable.from([header + row(123456) + row(123456, 'Повтор')]), token: 't', today,
    javaRequest: async args => { calls.push(args); return { id: calls.length }; } });
  assert.deepEqual([report.processed, report.created, report.skipped, report.failed, report.unknown], [2, 1, 1, 0, 0]);
  assert.equal(calls.length, 1);
  assert.equal(report.errors[0].code, 'DUPLICATE_ISU_IN_FILE');
});

test('treats Java 409 as a skipped duplicate and continues', async () => {
  let n = 0;
  const report = await importCsv({ source: Readable.from([header + row(123456) + row(123457)]), token: 't', today,
    javaRequest: async () => { n += 1; if (n === 1) throw Object.assign(new Error('conflict'), { status: 409 }); return {}; } });
  assert.deepEqual([report.created, report.skipped, report.processed], [1, 1, 2]);
});

test('stops on authorization failure without retrying', async () => {
  let n = 0;
  const report = await importCsv({ source: Readable.from([header + row(123456) + row(123457)]), token: 't', today,
    javaRequest: async () => { n += 1; throw Object.assign(new Error('expired'), { status: 401 }); } });
  assert.equal(n, 1);
  assert.equal(report.status, 'interrupted');
  assert.equal(report.reason, 'AUTHENTICATION_FAILED');
  assert.equal(report.processed, 0);
});

test('records unknown outcome on a network error and does not retry', async () => {
  let n = 0;
  const report = await importCsv({ source: Readable.from([header + row(123456)]), token: 't', today,
    javaRequest: async () => { n += 1; throw new Error('socket timeout'); } });
  assert.equal(n, 1);
  assert.equal(report.unknown, 1);
  assert.equal(report.status, 'interrupted');
});

test('returns an interrupted report for an oversized stream', async () => {
  const report = await importCsv({ source: Readable.from([header + row(123456)]), token: 't', today, maxBytes: 12,
    javaRequest: async () => { throw new Error('must not call Java'); } });
  assert.equal(report.status, 'interrupted');
  assert.equal(report.reason, 'FILE_TOO_LARGE');
  assert.equal(report.httpStatus, 413);
});

test('stops with a format error when required headers are missing', async () => {
  const report = await importCsv({ source: Readable.from(['name,isu\n']), token: 't', today,
    javaRequest: async () => { throw new Error('must not call Java'); } });
  assert.equal(report.status, 'interrupted');
  assert.equal(report.reason, 'INVALID_HEADERS');
  assert.equal(report.httpStatus, 400);
});

test('marks an HTTP 504 Java timeout as unknown and stops without retry', async () => {
  let calls = 0;
  const report = await importCsv({ source: Readable.from([header + row(123456)]), token: 't', today,
    javaRequest: async () => { calls += 1; throw Object.assign(new Error('gateway timeout'), { status: 504 }); } });
  assert.equal(calls, 1);
  assert.equal(report.unknown, 1);
  assert.equal(report.processed, 1);
  assert.equal(report.status, 'interrupted');
});

test('tracks a valid ISU even when its first row fails another field validation', async () => {
  let calls = 0;
  const invalidFirst = 'Первый,123456,INVALID,2,305,2026-09-01,false,\n';
  const validSecond = row(123456, 'Второй');
  const report = await importCsv({ source: Readable.from([header + invalidFirst + validSecond]), token: 't', today,
    javaRequest: async () => { calls += 1; return {}; } });
  assert.equal(calls, 0);
  assert.equal(report.failed, 1);
  assert.equal(report.skipped, 1);
  assert.equal(report.processed, 2);
});
