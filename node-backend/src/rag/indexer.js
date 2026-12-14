import { readFile } from 'node:fs/promises';
import { checkPhotos, loadExport as defaultLoadExport } from './telegram-export.js';
import { cleanMessages } from './clean.js';
import { buildChunks } from './chunk.js';
import { sha256 } from './ids.js';

export class NonRetryableError extends Error {
  constructor(message) { super(message); this.nonRetryable = true; }
}

export const STAGES = ['loading', 'preprocessing', 'embedding_text', 'embedding_images', 'finalizing'];

const slices = (items, size) => {
  const out = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
};

function payloadOf(chunk, model, contentHash, indexedAt) {
  const common = {
    modality: chunk.modality, chatId: chunk.chatId, chatName: chunk.chatName,
    messageId: chunk.messageId, messageKey: chunk.messageKey,
    author: chunk.author, authorId: chunk.authorId, date: chunk.date, dateUnix: chunk.dateUnix,
    originalText: chunk.originalText, photos: chunk.photos, albumId: chunk.albumId,
    replyToMessageId: chunk.replyToMessageId, contentHash, embeddingModel: model, indexedAt
  };
  return chunk.modality === 'text'
    ? { ...common, chunkIndex: chunk.chunkIndex, chunkCount: chunk.chunkCount, text: chunk.text }
    : { ...common, photoIndex: chunk.photoIndex, photoPath: chunk.photoPath, photoReference: chunk.photoReference, caption: chunk.caption };
}

/**
 * The indexing pipeline, free of BullMQ/Redis so that it can be tested and reused.
 * deps: { embeddings, qdrant, loadExport?, now?, logger? }
 * onProgress(state): called after every batch and on every stage change.
 *
 * Idempotency / recovery: point ids are deterministic and every point stores contentHash. A fragment whose
 * point already exists with the same hash and model is NOT embedded again, so re-running a job (manual
 * re-index, BullMQ retry, restart after a crash) continues where it stopped and never creates duplicates.
 */
export async function runIndexing(params, deps, onProgress = () => {}) {
  const { exportDir, force = false, batchSize = 16, chunkOptions = {}, maxErrorRatio = 0.3 } = params;
  const { embeddings, qdrant, loadExport = defaultLoadExport, now = () => Date.now(), logger = console } = deps;
  const startedAt = now();
  const state = { stage: 'loading', total: 0, processed: 0, errors: 0, errorSamples: [] };
  const emit = async (patch = {}) => {
    Object.assign(state, patch);
    await onProgress({ ...state, errorSamples: state.errorSamples.slice(0, 20) });
  };
  const fail = (fragment, code, message) => {
    state.errors += 1;
    if (state.errorSamples.length < 50) state.errorSamples.push({ messageId: fragment.messageId, modality: fragment.modality, code, message });
  };

  // 1. loading ---------------------------------------------------------------------------------
  await emit({ stage: 'loading' });
  const model = await embeddings.health();                  // fails fast (retryable) while the model loads
  if (!model.ready) throw new Error(`Embedding model is not ready: ${model.status}`);
  await qdrant.ensureCollection(model.dim);
  const chat = await loadExport(exportDir);
  await checkPhotos(chat.messages);

  // 2. cleaning + chunking ---------------------------------------------------------------------
  await emit({ stage: 'preprocessing' });
  const cleaned = cleanMessages(chat.messages);
  const { textChunks, imageChunks, photosNotIncluded } = buildChunks(chat, cleaned.kept, chunkOptions);
  await emit({ total: textChunks.length + imageChunks.length });

  const indexedAt = new Date(now()).toISOString();
  const counters = { textEmbedded: 0, textSkipped: 0, imagesEmbedded: 0, imagesSkipped: 0 };

  // 3. text embeddings (+ upsert per batch) ----------------------------------------------------
  await emit({ stage: 'embedding_text' });
  for (const batch of slices(textChunks, batchSize)) {
    const hashes = batch.map(c => sha256(`${model.model}|text|${c.embedText}`));
    const existing = force ? new Map() : await qdrant.getPayloads(batch.map(c => c.pointId));
    const todo = batch.map((chunk, i) => ({ chunk, hash: hashes[i] }))
      .filter(({ chunk, hash }) => {
        const prev = existing.get(chunk.pointId);
        const same = prev && prev.contentHash === hash && prev.embeddingModel === model.model;
        if (same) counters.textSkipped += 1;
        return !same;
      });
    if (todo.length) {
      const results = await embeddings.embedBatch(todo.map(({ chunk }) => ({ id: chunk.pointId, type: 'text', text: chunk.embedText, role: 'passage' })));
      const byId = new Map(results.map(r => [r.id, r]));
      const points = [];
      for (const { chunk, hash } of todo) {
        const result = byId.get(chunk.pointId);
        if (result?.ok) {
          points.push({ id: chunk.pointId, vector: result.embedding, payload: payloadOf(chunk, model.model, hash, indexedAt) });
          counters.textEmbedded += 1;
        } else fail(chunk, result?.errorCode || 'no_result', result?.error || 'no result returned');
      }
      await qdrant.upsert(points);
    }
    await emit({ processed: state.processed + batch.length });
  }

  // 4. photo embeddings (+ upsert per batch) ---------------------------------------------------
  await emit({ stage: 'embedding_images' });
  for (const batch of slices(imageChunks, Math.max(1, Math.floor(batchSize / 2)))) {
    const loaded = [];
    for (const chunk of batch) {
      try {
        if (!chunk.absPath) {
          fail(chunk, chunk.unsafePath ? 'unsafe_image_path' : 'image_unavailable',
            `${chunk.photoPath || chunk.photoReference || '(unknown photo)'}: file is not available inside the export directory`);
          continue;
        }
        const bytes = await readFile(chunk.absPath);
        loaded.push({ chunk, bytes, hash: sha256(`${model.model}|image|${sha256(bytes)}`) });
      } catch (error) {
        fail(chunk, 'image_missing', `${chunk.photoPath}: ${error.code || error.message}`);
      }
    }
    const existing = force ? new Map() : await qdrant.getPayloads(loaded.map(({ chunk }) => chunk.pointId));
    const todo = loaded.filter(({ chunk, hash }) => {
      const prev = existing.get(chunk.pointId);
      const same = prev && prev.contentHash === hash && prev.embeddingModel === model.model;
      if (same) counters.imagesSkipped += 1;
      return !same;
    });
    if (todo.length) {
      const results = await embeddings.embedBatch(todo.map(({ chunk, bytes }) => ({ id: chunk.pointId, type: 'image', image_b64: bytes.toString('base64') })));
      const byId = new Map(results.map(r => [r.id, r]));
      const points = [];
      for (const { chunk, hash } of todo) {
        const result = byId.get(chunk.pointId);
        if (result?.ok) {
          points.push({ id: chunk.pointId, vector: result.embedding, payload: payloadOf(chunk, model.model, hash, indexedAt) });
          counters.imagesEmbedded += 1;
        } else fail(chunk, result?.errorCode || 'no_result', result?.error || 'no result returned');
      }
      await qdrant.upsert(points);
    }
    await emit({ processed: state.processed + batch.length });
  }

  // 5. finalizing ------------------------------------------------------------------------------
  await emit({ stage: 'finalizing' });
  const dates = chat.messages.map(m => m.dateUnix).filter(Number.isFinite);
  const report = {
    chatId: chat.chatId, chatName: chat.chatName, model: model.model, dim: model.dim, device: model.device,
    period: dates.length ? { from: new Date(Math.min(...dates) * 1000).toISOString(), to: new Date(Math.max(...dates) * 1000).toISOString() } : null,
    sourceMessages: chat.messages.length,
    messagesAfterCleaning: cleaned.kept.length,
    droppedByReason: cleaned.dropped,
    photoMessages: cleaned.kept.filter(m => m.photos.length).length,
    photos: imageChunks.length,
    photosNotIncludedInExport: photosNotIncluded,
    photosMissingFiles: imageChunks.filter(c => !c.photoExists).length,
    textChunks: textChunks.length,
    imageChunks: imageChunks.length,
    chunks: textChunks.length + imageChunks.length,
    embeddingsComputed: counters.textEmbedded + counters.imagesEmbedded,
    skippedAlreadyIndexed: counters.textSkipped + counters.imagesSkipped,
    errors: state.errors,
    errorSamples: state.errorSamples.slice(0, 20),
    durationMs: now() - startedAt
  };
  if (state.total > 0 && state.errors / state.total > maxErrorRatio) {
    // Points saved so far stay in Qdrant; a re-run skips them. Retrying the same broken input is pointless.
    throw new NonRetryableError(`Too many failed fragments: ${state.errors} of ${state.total} (limit ${Math.round(maxErrorRatio * 100)}%). First error: ${state.errorSamples[0]?.message}`);
  }
  logger.info?.(`indexing finished: ${JSON.stringify({ ...report, errorSamples: undefined })}`);
  return report;
}
