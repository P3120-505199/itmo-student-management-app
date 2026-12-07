import test from 'node:test';
import assert from 'node:assert/strict';
import { Writable } from 'node:stream';
import { mkdtemp, readdir, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { exportCsv } from '../../src/csv/export.js';

function responseCapture() {
  const chunks = [];
  const response = new Writable({ write(chunk, _enc, cb) { chunks.push(Buffer.from(chunk)); cb(); } });
  response.writeHead = (status, headers) => { response.statusCode = status; response.headers = headers; };
  response.destroyed = false;
  response.body = () => Buffer.concat(chunks).toString('utf8');
  return response;
}

test('exports all pages only after revision is stable and cleans temporary files', async () => {
  const root = await mkdtemp(join(tmpdir(), 'csv-export-test-'));
  let revisionCalls = 0;
  const javaRequest = async ({ method, path, body }) => {
    if (path === '/students/revision') return { revision: ++revisionCalls === 1 ? 10 : 10 };
    assert.equal(method, 'QUERY');
    return body.page === 0 ? [{ fullName: 'Иван, Иван', isuId: 123456, group: 'P3224', dormitoryNumber: 2, roomNumber: 3, moveInDate: '2026-09-01', isForeign: false, notes: 'a"b' }] : [];
  };
  const response = responseCapture();
  try {
    await exportCsv({ response, token: 't', javaRequest, tempRoot: root });
    assert.equal(response.statusCode, 200);
    assert.match(response.body(), /"Иван, Иван"/);
    assert.match(response.body(), /"a""b"/);
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});

test('returns conflict and cleans temp directory when revision changes', async () => {
  const root = await mkdtemp(join(tmpdir(), 'csv-export-conflict-'));
  let revision = 0;
  const javaRequest = async ({ path, body }) => path === '/students/revision' ? { revision: ++revision } : [];
  try {
    await assert.rejects(exportCsv({ response: responseCapture(), token: 't', javaRequest, tempRoot: root }), { status: 409 });
    assert.deepEqual(await readdir(root), []);
  } finally { await rm(root, { recursive: true, force: true }); }
});
