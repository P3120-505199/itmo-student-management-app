import { EventEmitter } from 'node:events';

export const PROGRESS_CHANNEL = 'rag:progress';

/**
 * Progress events for the WebSocket / WebRTC layer. One event looks like
 *   {jobId, status, stage, total, processed, errors, errorMessage, at}
 * Two ways to consume it (the transport itself is agreed separately with the teacher):
 *   - in the same process:   bus.on('progress', handler)
 *   - from any process:      subscribe to the Redis channel `rag:progress` (JSON messages)
 */
export class ProgressBus extends EventEmitter {
  constructor(redis, subscriberFactory) { super(); this.redis = redis; this.subscriberFactory = subscriberFactory; }

  async publish(event) {
    const message = { ...event, at: new Date().toISOString() };
    this.emit('progress', message);
    try { await this.redis.publish(PROGRESS_CHANNEL, JSON.stringify(message)); } catch { /* progress is best effort */ }
  }

  /** Bridges events published by OTHER processes (e.g. a separate worker) into this emitter. */
  async bridgeFromRedis() {
    this.subscriber = this.subscriberFactory();
    await this.subscriber.subscribe(PROGRESS_CHANNEL);
    this.subscriber.on('message', (_channel, text) => {
      try { this.emit('remote-progress', JSON.parse(text)); } catch { /* ignore malformed */ }
    });
  }

  async close() { await this.subscriber?.quit().catch(() => {}); }
}
