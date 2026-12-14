#!/usr/bin/env node
// `npm run rag:inspect -- <exportDir>`: statistics for the report WITHOUT Redis, Qdrant or the model.
import { checkPhotos, loadExport } from './telegram-export.js';
import { cleanMessages } from './clean.js';
import { buildChunks } from './chunk.js';

const quantile = (sorted, q) => (sorted.length ? sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] : 0);

export async function inspectExport(exportDir, { maxChars = 700 } = {}) {
  const chat = await loadExport(exportDir);
  await checkPhotos(chat.messages);
  const cleaned = cleanMessages(chat.messages);
  const { textChunks, imageChunks, photosNotIncluded } = buildChunks(chat, cleaned.kept, { maxChars });
  const dates = chat.messages.map(m => m.dateUnix).filter(Number.isFinite);
  const lengths = textChunks.map(c => c.text.length).sort((a, b) => a - b);
  const messageLengths = cleaned.kept.filter(m => m.text).map(m => m.text.length).sort((a, b) => a - b);
  const multi = new Set(textChunks.filter(c => c.chunkCount > 1).map(c => c.messageKey));
  return {
    chat: chat.chatName,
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
    expectedEmbeddings: textChunks.length + imageChunks.length,
    messagesSplitIntoSeveralChunks: multi.size,
    messageLengthChars: { median: quantile(messageLengths, 0.5), p95: quantile(messageLengths, 0.95), max: messageLengths.at(-1) ?? 0 },
    chunkLengthChars: { median: quantile(lengths, 0.5), p95: quantile(lengths, 0.95), max: lengths.at(-1) ?? 0 },
    chunkMaxChars: maxChars
  };
}

if (process.argv[1] && import.meta.url === new URL(`file://${process.argv[1]}`).href) {
  const [command, dir, ...rest] = process.argv.slice(2);
  if (command !== 'inspect' || !dir) {
    console.error('usage: node src/rag/cli.js inspect <exportDir> [maxChars]');
    process.exit(2);
  }
  console.log(JSON.stringify(await inspectExport(dir, { maxChars: Number(rest[0]) || 700 }), null, 2));
}
