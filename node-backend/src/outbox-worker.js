import jwt from 'jsonwebtoken';
import { config } from './config.js';

const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));

function serviceToken() {
  return jwt.sign(
    { role: 'ADMIN', type: 'access' },
    config.jwtSecret,
    { subject: 'student-events-outbox-worker', expiresIn: '60s', algorithm: 'HS256' }
  );
}

async function javaRequest(path, options = {}) {
  const token = serviceToken();
  const response = await fetch(`${config.javaApiUrl}${path}`, {
    ...options,
    headers: {
      Accept: 'application/json',
      Cookie: `access_token=${token}`,
      ...(options.body === undefined ? {} : { 'Content-Type': 'application/json' }),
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

/** Outbox is read and acknowledged through Java; this worker never connects to PostgreSQL. */
export function startOutboxWorker(realtime) {
  let stopped = false;
  async function run() {
    while (!stopped) {
      try {
        const result = await javaRequest('/internal/outbox?limit=25');
        for (const event of result.items || []) {
          if (stopped) break;
          try {
            realtime.broadcast({
              eventId: String(event.historyId),
              type: event.eventType,
              studentId: String(event.studentId),
              actor: event.actor,
              occurredAt: event.occurredAt,
              data: { student: event.student }
            });
            await javaRequest(`/internal/outbox/${event.historyId}/ack`, { method: 'POST' });
          } catch (error) {
            console.error(`Outbox delivery failed for history ${event.historyId}:`, error.message);
            try {
              await javaRequest(`/internal/outbox/${event.historyId}/failure`, {
                method: 'POST', body: JSON.stringify({ message: error.message })
              });
            } catch (failureError) {
              console.error('Unable to report Outbox failure:', failureError.message);
            }
          }
        }
      } catch (error) {
        console.error('Outbox worker error:', error.message);
      }
      await sleep(config.outboxPollMs);
    }
  }
  run();
  return () => { stopped = true; };
}
