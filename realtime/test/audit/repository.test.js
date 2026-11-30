import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { createAuditRepository } from '../../src/audit/repository.js';

const event = id => ({ eventId: id, type: 'STUDENT_CREATED', occurredAt: '2026-11-30T17:00:00Z', actor: 'admin', student: { id: 1, isuId: 123456, fullName: 'Иванов' } });

test('serializes concurrent appends and deduplicates after restart', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-test-'));
  const path = join(dir, 'audit.jsonl');
  try {
    const repo = createAuditRepository(path);
    const results = await Promise.all([repo.append(event('a')), repo.append(event('a')), repo.append(event('b'))]);
    assert.deepEqual(results.map(x => x.duplicate), [false, true, false]);
    assert.equal((await readFile(path, 'utf8')).trim().split('\n').length, 2);
    const restored = createAuditRepository(path);
    await restored.ensureReady();
    assert.deepEqual(await restored.append(event('a')), { duplicate: true });
    const page = await restored.list({ page: 0, size: 1 });
    assert.equal(page.total, 2);
    assert.equal(page.items[0].eventId, 'b');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('refreshes JSONL records appended by the outbox consumer in another process', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-refresh-test-'));
  const path = join(dir, 'audit.jsonl');
  try {
    const apiReader = createAuditRepository(path);
    await apiReader.ensureReady();
    const outboxWriter = createAuditRepository(path);
    await outboxWriter.append(event('external-event'));
    const page = await apiReader.list({ page: 0, size: 20 });
    assert.equal(page.total, 1);
    assert.equal(page.items[0].eventId, 'external-event');
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('ignores an incomplete trailing JSONL append until its newline is written', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'audit-tail-test-'));
  const path = join(dir, 'audit.jsonl');
  const { writeFile, appendFile } = await import('node:fs/promises');
  const serialized = JSON.stringify(event('tail-event'));
  try {
    await writeFile(path, serialized, 'utf8');
    const repo = createAuditRepository(path);
    await repo.ensureReady();
    assert.equal((await repo.list({ page: 0, size: 10 })).total, 0);
    await appendFile(path, '\n', 'utf8');
    assert.equal((await repo.list({ page: 0, size: 10 })).total, 1);
  } finally { await rm(dir, { recursive: true, force: true }); }
});
