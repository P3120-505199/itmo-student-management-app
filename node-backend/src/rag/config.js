import path from 'node:path';

const int = (value, fallback) => (value === undefined || value === '' ? fallback : Number(value));

/** RAG settings. The module is OFF unless RAG_ENABLED=true, so the rest of the service never needs Redis. */
export function ragConfig(env = process.env) {
  const dataDir = path.resolve(env.RAG_DATA_DIR || '/data/telegram');
  return {
    enabled: String(env.RAG_ENABLED || 'false').toLowerCase() === 'true',
    redisUrl: env.REDIS_URL || 'redis://redis:6379',
    qdrantUrl: env.QDRANT_URL || 'http://qdrant:6333',
    qdrantApiKey: env.QDRANT_API_KEY || undefined,
    collection: env.QDRANT_COLLECTION || 'barakholka_chunks',
    embeddingUrl: env.EMBEDDING_SERVICE_URL || 'http://embedding-service:8000',
    dataDir,
    defaultExportDir: env.RAG_EXPORT_SUBDIR || 'export',
    queueName: env.RAG_QUEUE_NAME || 'rag-indexing',
    batchSize: int(env.RAG_BATCH_SIZE, 16),
    chunkMaxChars: int(env.RAG_CHUNK_MAX_CHARS, 700),
    maxErrorRatio: int(env.RAG_MAX_ERROR_RATIO, 0.3),
    attempts: int(env.RAG_JOB_ATTEMPTS, 3)
  };
}

/** The export directory is always resolved INSIDE dataDir (no path traversal through the API). */
export function resolveExportDir(config, requested) {
  const dir = path.resolve(config.dataDir, requested || config.defaultExportDir);
  if (dir !== config.dataDir && !dir.startsWith(config.dataDir + path.sep)) {
    const error = new Error('exportDir must be inside RAG_DATA_DIR');
    error.status = 400;
    throw error;
  }
  return dir;
}
