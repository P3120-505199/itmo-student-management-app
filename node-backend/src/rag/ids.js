import { createHash } from 'node:crypto';

// Fixed namespace: point ids must be identical across runs and machines.
const NAMESPACE = 'c1d7a0de-5b1e-4a53-9f3e-2b6d4a1e7c90';

/** RFC 4122 UUID v5 (SHA-1, name based). Qdrant accepts UUID strings as point ids. */
export function uuidv5(name, namespace = NAMESPACE) {
  const ns = Buffer.from(namespace.replace(/-/g, ''), 'hex');
  const hash = createHash('sha1').update(ns).update(Buffer.from(name, 'utf8')).digest();
  hash[6] = (hash[6] & 0x0f) | 0x50;
  hash[8] = (hash[8] & 0x3f) | 0x80;
  const h = hash.subarray(0, 16).toString('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * Deterministic id of an indexed fragment. Re-indexing the same message therefore overwrites the
 * same point (upsert) instead of creating a duplicate.
 * text:  one point per chunk      -> index = chunkIndex
 * image: one point per photo      -> index = photoIndex
 */
export function pointId({ chatId, messageId, modality, index }) {
  return uuidv5(`${chatId}:${messageId}:${modality}:${index}`);
}

export const sha256 = value => createHash('sha256').update(value).digest('hex');
