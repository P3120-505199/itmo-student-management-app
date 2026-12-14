// Job state kept in Redis (hash per job) next to the BullMQ job, so that status, stage and counters
// survive restarts and can be read without touching BullMQ internals.

const NUMERIC = ['total', 'processed', 'errors', 'attempt'];
const JSON_FIELDS = ['params', 'report', 'errorSamples'];

export class JobStore {
  constructor(redis, prefix = 'rag:job:') { this.redis = redis; this.prefix = prefix; }
  key(jobId) { return `${this.prefix}${jobId}`; }

  async init(jobId, params) {
    const now = new Date().toISOString();
    await this.redis.hset(this.key(jobId), {
      jobId, status: 'queued', stage: 'queued', total: 0, processed: 0, errors: 0, attempt: 0,
      errorMessage: '', createdAt: now, updatedAt: now, params: JSON.stringify(params)
    });
    await this.redis.zadd(`${this.prefix}index`, Date.now(), jobId);
  }

  async update(jobId, patch) {
    const flat = {};
    for (const [key, value] of Object.entries(patch)) {
      flat[key] = JSON_FIELDS.includes(key) ? JSON.stringify(value) : String(value ?? '');
    }
    flat.updatedAt = new Date().toISOString();
    await this.redis.hset(this.key(jobId), flat);
  }

  async get(jobId) {
    const raw = await this.redis.hgetall(this.key(jobId));
    if (!raw || !raw.jobId) return null;
    const job = { ...raw };
    for (const field of NUMERIC) job[field] = Number(raw[field] ?? 0);
    for (const field of JSON_FIELDS) {
      if (raw[field]) { try { job[field] = JSON.parse(raw[field]); } catch { /* keep the raw string */ } }
    }
    return job;
  }

  async list(limit = 20) {
    const ids = await this.redis.zrevrange(`${this.prefix}index`, 0, limit - 1);
    const jobs = await Promise.all(ids.map(id => this.get(id)));
    return jobs.filter(Boolean).map(({ params, report, errorSamples, ...summary }) => summary);
  }
}
