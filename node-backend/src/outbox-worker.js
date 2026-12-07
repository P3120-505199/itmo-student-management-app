import { config, INTERNAL_TOKEN_HEADER } from './config.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

/**
 * Calls the internal Outbox API of the Java backend. The channel is authenticated with
 * INTERNAL_SERVICE_TOKEN, not with a user JWT, so an ADMIN session cannot use it.
 */
export async function outboxRequest(path, options = {}, { fetchImpl = fetch } = {}) {
  const response = await fetchImpl(`${config.javaApiUrl}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      [INTERNAL_TOKEN_HEADER]: config.internalServiceToken,
      ...options.headers
    },
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const detail = response.status === 204 ? '' : await response.text();
    throw new Error(`Java Outbox API returned ${response.status}${detail ? `: ${detail}` : ''}`);
  }
  if (response.status === 204) return null;
  return response.json();
}

/**
 * Delivers one batch: broadcast first, ACK afterwards. A successful ACK removes the event from the
 * Outbox queue. A failed delivery is only written to the technical log and the event stays in the
 * queue to be retried on the next poll (at-least-once delivery). Order is preserved: the first
 * failure ends the batch.
 */
export async function deliverPendingBatch({ realtime, request = outboxRequest, limit = 25, isStopped = () => false, log = console }) {
  const result = await request(`/internal/outbox?limit=${limit}`);
  let delivered = 0;
  for (const event of result?.items || []) {
    if (isStopped()) break;
    try {
      realtime.broadcast({
        eventId: String(event.historyId),
        type: event.eventType,
        studentId: String(event.studentId),
        actor: event.actor,
        occurredAt: event.occurredAt,
        data: { student: event.student }
      });
      await request(`/internal/outbox/${encodeURIComponent(event.historyId)}/ack`, { method: 'POST' });
      delivered += 1;
    } catch (error) {
      log.error(`Outbox delivery failed for history ${event.historyId}: ${error.message}`);
      break;
    }
  }
  return delivered;
}

/** Outbox is read and acknowledged through Java; this worker never connects to the Outbox table. */
export function startOutboxWorker(realtime) {
  let stopped = false;
  async function run() {
    while (!stopped) {
      try {
        await deliverPendingBatch({ realtime, isStopped: () => stopped });
      } catch (error) {
        console.error('Outbox worker error:', error.message);
      }
      await sleep(config.outboxPollMs);
    }
  }
  run();
  return () => { stopped = true; };
}
