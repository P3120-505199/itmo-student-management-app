import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { flattenText, loadExport, checkPhotos } from '../../src/rag/telegram-export.js';
import { cleanMessages, normalizeText } from '../../src/rag/clean.js';
import { buildChunks, splitText } from '../../src/rag/chunk.js';
import { pointId, uuidv5 } from '../../src/rag/ids.js';
import { NonRetryableError, runIndexing } from '../../src/rag/indexer.js';
import { QdrantClient } from '../../src/rag/qdrant.js';
import { JobStore } from '../../src/rag/job-store.js';
import { resolveExportDir, ragConfig } from '../../src/rag/config.js';
import { inspectExport } from '../../src/rag/cli.js';
import { FakeEmbeddings, FakeQdrant, LONG_AD, makeExport } from './helpers.js';

const silent = { info() {}, error() {} };
const run = (dir, deps, extra = {}) => runIndexing({ exportDir: dir, batchSize: 4, ...extra }, { logger: silent, ...deps });

// ---- 1. data preparation -----------------------------------------------------------------------
test('flattenText joins Telegram entities and normalizeText cleans invisible characters', () => {
  assert.equal(flattenText(['a ', { type: 'bold', text: 'b' }, ' c']), 'a b c');
  assert.equal(normalizeText('  Привет\u200b,\u00a0мир  \r\n\r\n\r\n\r\nещё   строка '), 'Привет, мир\n\nещё строка');
});

test('loadExport keeps id, author, date, original text and photo path of every message', async () => {
  const { dir } = await makeExport();
  const chat = await loadExport(dir);
  assert.equal(chat.chatId, '4242');
  const ad = chat.messages.find(m => m.id === 7);
  assert.equal(ad.author, 'Борис');
  assert.equal(ad.originalText, 'Отдам диван даром, самовывоз');
  assert.equal(ad.photos[0].path, 'photos/ok2.jpg');
  assert.equal(typeof ad.dateUnix, 'number');
  assert.equal(chat.messages.find(m => m.id === 12).photos[0].path, null, '"File not included" has no usable path');
  await rm(dir, { recursive: true });
});

test('a missing export file is a non-retryable error', async () => {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'empty-'));
  await assert.rejects(loadExport(dir), error => error.nonRetryable === true);
  await rm(dir, { recursive: true });
});

test('cleaning drops service/noise messages but retains photo references even when files are missing', async () => {
  const { dir } = await makeExport();
  const chat = await loadExport(dir);
  await checkPhotos(chat.messages);
  const { kept, dropped } = cleanMessages(chat.messages);
  assert.deepEqual(dropped, { service: 1, low_information: 1, too_short: 1, empty: 1 });
  const ids = kept.map(m => m.id);
  assert.ok(ids.includes(6), 'photo-only message is kept');
  assert.ok(ids.includes(10), 'ad whose photo is corrupt is kept (text is useful)');
  assert.ok(ids.includes(8), 'ad whose photo file is missing is kept (text is useful)');
  assert.ok(ids.includes(9), 'photo-only message is retained even when its referenced file is missing');
  await rm(dir, { recursive: true });
});

// ---- 2. chunking -------------------------------------------------------------------------------
test('a short ad is one chunk, a long ad is split on structure without crossing messages', async () => {
  assert.deepEqual(splitText('Продам стол', 700), ['Продам стол']);
  const pieces = splitText(LONG_AD, 700);
  assert.ok(pieces.length >= 2);
  assert.ok(pieces.every(p => p.length <= 700));
  assert.equal(pieces.join('\n').replace(/\s+/g, ''), LONG_AD.replace(/\s+/g, ''), 'no text is lost');
  assert.ok(pieces.slice(1).every(p => /^\d\. |^\S/.test(p)));

  const { dir } = await makeExport();
  const chat = await loadExport(dir);
  await checkPhotos(chat.messages);
  const { kept } = cleanMessages(chat.messages);
  const { textChunks } = buildChunks(chat, kept);
  const long = textChunks.filter(c => c.messageId === 3);
  assert.ok(long.length >= 2);
  long.forEach((c, i) => { assert.equal(c.chunkIndex, i); assert.equal(c.chunkCount, long.length); assert.equal(c.originalText, LONG_AD); });
  assert.ok(long[1].embedText.startsWith('Продаю мебель'), 'continuation chunk gets the title of the ad for embedding');
  assert.equal(textChunks.filter(c => c.messageId === 2).length, 1);
  for (const c of textChunks) assert.ok(LONG_AD.includes(c.text) || c.text === c.originalText || c.originalText.includes(c.text.slice(0, 20)));
  await rm(dir, { recursive: true });
});

test('splitText hard-cuts a token longer than the limit', () => {
  const pieces = splitText('а'.repeat(1700), 700);
  assert.deepEqual(pieces.map(p => p.length), [700, 700, 300]);
});

test('unrelated adjacent ads are not merged into an album without Telegram grouped_id', async () => {
  const { dir } = await makeExport();
  const chat = await loadExport(dir);
  await checkPhotos(chat.messages);
  const { textChunks, imageChunks } = buildChunks(chat, cleanMessages(chat.messages).kept);
  assert.equal(textChunks.find(c => c.messageId === 13).albumId, 13);
  assert.equal(imageChunks.find(c => c.messageId === 14).albumId, 14);
  assert.equal(imageChunks.find(c => c.messageId === 14).originalText, '');
  assert.notEqual(imageChunks.find(c => c.messageId === 6).albumId, 13);
  await rm(dir, { recursive: true });
});

test('point ids are valid, deterministic UUIDs that differ per fragment', () => {
  const a = pointId({ chatId: '1', messageId: 5, modality: 'text', index: 0 });
  assert.match(a, /^[0-9a-f]{8}-[0-9a-f]{4}-5[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.equal(a, pointId({ chatId: '1', messageId: 5, modality: 'text', index: 0 }));
  assert.notEqual(a, pointId({ chatId: '1', messageId: 5, modality: 'image', index: 0 }));
  assert.notEqual(a, pointId({ chatId: '1', messageId: 5, modality: 'text', index: 1 }));
  assert.equal(uuidv5('www.example.org', '6ba7b810-9dad-11d1-80b4-00c04fd430c8'), '74738ff5-5367-5958-9aee-98fffdcd1876'); // RFC 4122 vector for DNS ns
});

// ---- 3. indexing pipeline ----------------------------------------------------------------------
test('indexes text and photos, reports errors for missing/corrupt images, keeps links to the source', async () => {
  const { dir } = await makeExport();
  const embeddings = new FakeEmbeddings(); const qdrant = new FakeQdrant();
  const stages = [];
  const progress = []; const q2 = new FakeQdrant();
  const r = await runIndexing({ exportDir: dir, batchSize: 4 }, { embeddings: new FakeEmbeddings(), qdrant: q2, logger: silent }, s => { progress.push(s); stages.push(s.stage); });

  assert.equal(r.sourceMessages, 14);
  assert.equal(r.messagesAfterCleaning, 10);
  assert.equal(r.textChunks, r.chunks - r.imageChunks);
  assert.equal(r.photos, 6);                                                   // messages 6, 7, 8, 9, 10, 14 (12 not included)
  assert.equal(r.photosNotIncludedInExport, 1);
  assert.equal(r.photosMissingFiles, 2);                                       // messages 8 and 9
  assert.equal(r.errors, 3);                                                   // missing files (8, 9) + corrupt (10)
  assert.deepEqual(r.errorSamples.map(e => e.code).sort(), ['image_missing', 'image_missing', 'invalid_image']);
  assert.equal(r.embeddingsComputed, r.chunks - 3);
  assert.equal(q2.points.size, r.embeddingsComputed);
  assert.equal(r.model, 'fake-model');
  assert.ok(Number.isFinite(r.durationMs));

  // stages are visited in order and counters reach the total
  const order = [...new Set(stages)];
  assert.deepEqual(order, ['loading', 'preprocessing', 'embedding_text', 'embedding_images', 'finalizing']);
  const last = progress.at(-1);
  assert.equal(last.total, r.chunks); assert.equal(last.processed, r.chunks); assert.equal(last.errors, 3);

  // text and image points live in one collection, distinguished by `modality`
  const mods = [...q2.points.values()].map(p => p.payload.modality);
  assert.ok(mods.includes('text') && mods.includes('image'));
  // restoring the original ad from a found vector
  const restored = await q2.scrollByMessage('4242:7');
  assert.equal(restored.length, 2);                                            // 1 text chunk + 1 photo
  for (const p of restored) {
    assert.equal(p.payload.originalText, 'Отдам диван даром, самовывоз');
    assert.equal(p.payload.author, 'Борис'); assert.equal(p.payload.messageId, 7);
    assert.deepEqual(p.payload.photos, ['photos/ok2.jpg']); assert.ok(p.payload.dateUnix);
  }
  // photo-only message: no text, still searchable by its photo
  const photoOnly = await q2.scrollByMessage('4242:6');
  assert.equal(photoOnly.length, 1); assert.equal(photoOnly[0].payload.modality, 'image'); assert.equal(photoOnly[0].payload.originalText, '');
  await rm(dir, { recursive: true });
});


test('awaits asynchronous progress persistence before completing the indexing pipeline', async () => {
  const { dir } = await makeExport();
  const calls = [];
  const report = await runIndexing({ exportDir: dir, batchSize: 4 },
    { embeddings: new FakeEmbeddings(), qdrant: new FakeQdrant(), logger: silent },
    async state => {
      await new Promise(resolve => setTimeout(resolve, 2));
      calls.push({ stage: state.stage, processed: state.processed });
    });
  assert.equal(calls.at(-1).stage, 'finalizing');
  assert.equal(calls.at(-1).processed, report.chunks);
  assert.equal(calls.filter(x => x.stage === 'embedding_text').length > 0, true);
  await rm(dir, { recursive: true });
});

test('re-indexing creates no duplicates and does not recompute embeddings', async () => {
  const { dir } = await makeExport();
  const qdrant = new FakeQdrant();
  const first = new FakeEmbeddings();
  const r1 = await run(dir, { embeddings: first, qdrant });
  const countAfterFirst = qdrant.points.size;
  const second = new FakeEmbeddings();
  const r2 = await run(dir, { embeddings: second, qdrant });
  assert.equal(qdrant.points.size, countAfterFirst);
  assert.equal(r2.embeddingsComputed, 0);
  assert.equal(r2.skippedAlreadyIndexed, r1.embeddingsComputed);
  assert.equal(second.embeddedIds.length, 1, 'only the corrupt photo is sent again; missing files never leave Node');
  const forced = new FakeEmbeddings();
  await run(dir, { embeddings: forced, qdrant }, { force: true });
  assert.equal(qdrant.points.size, countAfterFirst, 'force recomputes but still does not duplicate');
  assert.equal(forced.embeddedIds.length, r1.embeddingsComputed + 1, 'everything is recomputed except unavailable files; the corrupt photo is sent again');
  await rm(dir, { recursive: true });
});

test('recovery after an interrupted run: the retry continues and ends with exactly one point per fragment', async () => {
  const { dir } = await makeExport();
  const qdrant = new FakeQdrant();
  // 3rd embedding call fails: the embedding service "dies" in the middle of the photos/texts
  await assert.rejects(run(dir, { embeddings: new FakeEmbeddings({ failOnCall: 3 }), qdrant }), /unreachable/);
  const partial = qdrant.points.size;
  assert.ok(partial > 0, 'finished batches were saved');

  const resumed = new FakeEmbeddings();
  const report = await run(dir, { embeddings: resumed, qdrant });
  assert.equal(report.skippedAlreadyIndexed, partial);
  assert.equal(qdrant.points.size, report.chunks - 3);
  assert.equal(new Set(resumed.embeddedIds).size, resumed.embeddedIds.length, 'no fragment embedded twice in the resumed run');
  await rm(dir, { recursive: true });
});

test('a job where most fragments fail is reported as non-retryable instead of silently succeeding', async () => {
  const { dir } = await makeExport();
  const embeddings = new FakeEmbeddings();
  embeddings.embedBatch = async items => items.map(i => ({ id: i.id, ok: false, errorCode: 'invalid_image', error: 'model rejected input' }));
  await assert.rejects(run(dir, { embeddings, qdrant: new FakeQdrant() }), error => error instanceof NonRetryableError && /Too many failed/.test(error.message));
  await rm(dir, { recursive: true });
});

test('a collection with another vector size is refused (vectors of different models are never mixed)', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([init.method, url]);
    return new Response(JSON.stringify({ result: { config: { params: { vectors: { size: 768 } } } } }), { status: 200 });
  };
  const client = new QdrantClient({ url: 'http://q:6333', collection: 'c', fetchImpl });
  await assert.rejects(client.ensureCollection(1024), error => /vector size 768/.test(error.message) && error.retryable === false);
});

test('Qdrant client creates the collection and payload indexes on first use', async () => {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push([init.method, new URL(url).pathname, init.body && JSON.parse(init.body)]);
    if (init.method === 'GET') return new Response('{"status":"not found"}', { status: 404 });
    return new Response('{"result":true}', { status: 200 });
  };
  await new QdrantClient({ url: 'http://q:6333', collection: 'c', fetchImpl }).ensureCollection(1024);
  assert.deepEqual(calls[1], ['PUT', '/collections/c', { vectors: { size: 1024, distance: 'Cosine' } }]);
  assert.ok(calls.some(c => c[2]?.field_name === 'messageKey'));
});

// ---- 4. infrastructure -------------------------------------------------------------------------
test('JobStore keeps status, stage and counters', async () => {
  const hashes = new Map(); const index = [];
  const redis = {
    async hset(key, obj) { hashes.set(key, { ...(hashes.get(key) || {}), ...obj }); },
    async hgetall(key) { return hashes.get(key) || {}; },
    async zadd(_k, _s, id) { index.push(id); },
    async zrevrange() { return [...index].reverse(); }
  };
  const store = new JobStore(redis);
  await store.init('idx-1', { exportDir: '/x' });
  await store.update('idx-1', { status: 'running', stage: 'embedding_text', total: 10, processed: 4, errors: 1, errorSamples: [{ code: 'x' }] });
  const job = await store.get('idx-1');
  assert.deepEqual([job.status, job.stage, job.total, job.processed, job.errors], ['running', 'embedding_text', 10, 4, 1]);
  assert.deepEqual(job.params, { exportDir: '/x' });
  assert.equal((await store.list())[0].jobId, 'idx-1');
  assert.equal(await store.get('nope'), null);
});

test('exportDir can not escape RAG_DATA_DIR', () => {
  const cfg = ragConfig({ RAG_DATA_DIR: '/data/telegram' });
  assert.equal(resolveExportDir(cfg, undefined), '/data/telegram/export');
  assert.equal(resolveExportDir(cfg, 'march'), '/data/telegram/march');
  assert.throws(() => resolveExportDir(cfg, '../etc'), { status: 400 });
  assert.equal(ragConfig({}).enabled, false);
});

test('inspect statistics for the report', async () => {
  const { dir } = await makeExport();
  const stats = await inspectExport(dir);
  assert.equal(stats.sourceMessages, 14);
  assert.equal(stats.expectedEmbeddings, stats.textChunks + stats.imageChunks);
  assert.ok(stats.period.from < stats.period.to);
  assert.equal(stats.messagesSplitIntoSeveralChunks, 1);
  await rm(dir, { recursive: true });
});
