import { randomUUID } from 'node:crypto';
import { Queue, UnrecoverableError, Worker } from 'bullmq';
import IORedis from 'ioredis';
import { resolveExportDir } from './config.js';
import { EmbeddingsClient } from './embeddings-client.js';
import { runIndexing } from './indexer.js';
import { JobStore } from './job-store.js';
import { ProgressBus } from './progress-bus.js';
import { QdrantClient } from './qdrant.js';

/** Wires Redis + BullMQ around the pure pipeline in indexer.js. */
export async function createRagRuntime(config, logger = console) {
  // BullMQ requires maxRetriesPerRequest: null on the connection used by workers
  const connection = new IORedis(config.redisUrl, { maxRetriesPerRequest: null });
  const redis = new IORedis(config.redisUrl);
  const store = new JobStore(redis);
  const bus = new ProgressBus(redis, () => new IORedis(config.redisUrl));
  const qdrant = new QdrantClient({ url: config.qdrantUrl, collection: config.collection, apiKey: config.qdrantApiKey });
  const embeddings = new EmbeddingsClient({ url: config.embeddingUrl });
  const queue = new Queue(config.queueName, { connection });

  const processor = async job => {
    const jobId = job.id;
    await store.update(jobId, { status: 'running', stage: 'loading', attempt: job.attemptsMade + 1, errorMessage: '', startedAt: new Date().toISOString() });
    await bus.publish({ jobId, status: 'running', stage: 'loading', total: 0, processed: 0, errors: 0 });

    let lastSent = 0;
    let lastStage = '';
    const onProgress = async state => {
      const stageChanged = state.stage !== lastStage;
      if (!stageChanged && Date.now() - lastSent < 250) return;   // throttle chatty batches
      lastSent = Date.now(); lastStage = state.stage;
      const event = { jobId, status: 'running', stage: state.stage, total: state.total, processed: state.processed, errors: state.errors, errorMessage: '' };
      await store.update(jobId, { status: 'running', stage: state.stage, total: state.total, processed: state.processed, errors: state.errors, errorSamples: state.errorSamples });
      await job.updateProgress({ stage: state.stage, total: state.total, processed: state.processed, errors: state.errors });
      await bus.publish(event);
    };

    try {
      const report = await runIndexing(
        { exportDir: job.data.exportDir, force: job.data.force, batchSize: config.batchSize,
          chunkOptions: { maxChars: config.chunkMaxChars }, maxErrorRatio: config.maxErrorRatio },
        { embeddings, qdrant, logger }, onProgress);
      await store.update(jobId, { status: 'completed', stage: 'done', total: report.chunks, processed: report.chunks,
        errors: report.errors, errorSamples: report.errorSamples, report, finishedAt: new Date().toISOString(), errorMessage: '' });
      await bus.publish({ jobId, status: 'completed', stage: 'done', total: report.chunks, processed: report.chunks, errors: report.errors, errorMessage: '' });
      return report;
    } catch (error) {
      if (error.nonRetryable) throw new UnrecoverableError(error.message);
      throw error;
    }
  };

  const worker = new Worker(config.queueName, processor, {
    connection,
    concurrency: 1,              // the embedding model is the bottleneck: one job at a time
    lockDuration: 60000,         // a crashed worker stops renewing the lock ...
    stalledInterval: 30000,      // ... the stalled job is detected and put back to the queue
    maxStalledCount: 3
  });
  worker.on('failed', async (job, error) => {
    if (!job) return;
    const final = error.name === 'UnrecoverableError' || job.attemptsMade >= (job.opts.attempts ?? 1);
    const status = final ? 'failed' : 'retrying';
    logger.error?.(`RAG job ${job.id} ${status}: ${error.message}`);
    const current = await store.get(job.id);
    await store.update(job.id, { status, errorMessage: error.message, ...(final ? { finishedAt: new Date().toISOString() } : {}) });
    await bus.publish({ jobId: job.id, status, stage: current?.stage || 'failed', total: current?.total || 0,
      processed: current?.processed || 0, errors: current?.errors || 0, errorMessage: error.message });
  });
  worker.on('error', error => logger.error?.(`RAG worker error: ${error.message}`));

  return {
    config, store, bus, qdrant, embeddings,

    /** Puts an indexing task into the queue and returns its unique id immediately. */
    async enqueue({ exportDir, force = false } = {}) {
      const params = { exportDir: resolveExportDir(config, exportDir), force: Boolean(force) };
      const jobId = `idx-${randomUUID()}`;
      await store.init(jobId, params);
      await queue.add('index', params, {
        jobId, attempts: config.attempts, backoff: { type: 'exponential', delay: 5000 },
        removeOnComplete: { age: 7 * 86400, count: 100 }, removeOnFail: { age: 30 * 86400 }
      });
      await bus.publish({ jobId, status: 'queued', stage: 'queued', total: 0, processed: 0, errors: 0, errorMessage: '' });
      return { jobId, status: 'queued' };
    },

    /** Manual restart of a failed job. Safe: already indexed fragments are skipped, nothing is duplicated. */
    async retry(jobId) {
      const job = await queue.getJob(jobId);
      if (!job) return null;
      if (!(await job.isFailed())) { const e = new Error('Only failed jobs can be retried'); e.status = 409; throw e; }
      await store.update(jobId, { status: 'queued', stage: 'queued', errorMessage: '' });
      await job.retry('failed');
      await bus.publish({ jobId, status: 'queued', stage: 'queued', total: 0, processed: 0, errors: 0, errorMessage: '' });
      return { jobId, status: 'queued' };
    },

    async health() {
      const check = async fn => { try { return { ok: true, ...(await fn()) }; } catch (e) { return { ok: false, error: e.message }; } };
      return {
        redis: await check(async () => ({ pong: await redis.ping() })),
        qdrant: await check(async () => { await qdrant.request('GET', '/collections'); return {}; }),
        embeddingService: await check(() => embeddings.health())
      };
    },

    async close() {
      await worker.close();
      await queue.close();
      await bus.close();
      redis.disconnect();
      connection.disconnect();
    }
  };
}
