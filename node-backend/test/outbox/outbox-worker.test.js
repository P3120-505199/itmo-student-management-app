import test from 'node:test';
import assert from 'node:assert/strict';

process.env.JWT_SECRET = 'j'.repeat(32);
process.env.INTERNAL_SERVICE_TOKEN = 'i'.repeat(32);
const { deliverPendingBatch, outboxRequest } = await import('../../src/outbox-worker.js');

const event = id => ({ historyId: id, studentId: 7, eventType: 'STUDENT_UPDATED', actor: 'admin',
  occurredAt: '2026-12-01T10:00:00.000Z', student: { id: 7 } });
const silent = { error() {} };

test('broadcasts every event and ACKs it by history id', async () => {
  const calls = []; const broadcasts = [];
  const request = async (path, options = {}) => {
    calls.push([options.method || 'GET', path]);
    return path.startsWith('/internal/outbox?') ? { items: [event(10), event(11)] } : null;
  };
  const delivered = await deliverPendingBatch({ realtime: { broadcast: e => broadcasts.push(e) }, request, log: silent });
  assert.equal(delivered, 2);
  assert.deepEqual(broadcasts.map(e => e.eventId), ['10', '11']);
  assert.deepEqual(calls, [['GET', '/internal/outbox?limit=25'], ['POST', '/internal/outbox/10/ack'], ['POST', '/internal/outbox/11/ack']]);
});

test('failed ACK is only logged, stops the batch and leaves the event in the queue', async () => {
  const calls = []; const errors = [];
  const request = async (path, options = {}) => {
    calls.push(path);
    if (path.endsWith('/10/ack')) throw new Error('boom');
    return path.startsWith('/internal/outbox?') ? { items: [event(10), event(11)] } : null;
  };
  const delivered = await deliverPendingBatch({ realtime: { broadcast() {} }, request, log: { error: m => errors.push(m) } });
  assert.equal(delivered, 0);
  assert.equal(errors.length, 1);
  assert.ok(!calls.some(p => p.includes('/failure')), 'there is no failure endpoint any more');
  assert.ok(!calls.some(p => p.includes('/11/')));
});

test('internal requests carry INTERNAL_SERVICE_TOKEN and no user JWT', async () => {
  let seen;
  await outboxRequest('/internal/outbox?limit=1', {}, { fetchImpl: async (_url, init) => {
    seen = init.headers;
    return new Response(JSON.stringify({ items: [] }), { status: 200 });
  } });
  assert.equal(seen['X-Internal-Service-Token'], 'i'.repeat(32));
  assert.equal(seen.Authorization, undefined);
  assert.equal(seen.Cookie, undefined);
});
