import { pointId } from './ids.js';

export const DEFAULTS = { maxChars: 700, headerChars: 120 };

const SENTENCE_SPLIT = /(?<=[.!?…])\s+/u;

/** Splits one oversized unit (a long line) by sentences, then by words. Never returns pieces > max. */
function splitUnit(unit, max) {
  if (unit.length <= max) return [unit];
  const pieces = [];
  let current = '';
  const push = piece => {
    if (!piece) return;
    if (current && current.length + 1 + piece.length > max) { pieces.push(current); current = ''; }
    current = current ? `${current} ${piece}` : piece;
  };
  for (const sentence of unit.split(SENTENCE_SPLIT)) {
    if (sentence.length <= max) { push(sentence); continue; }
    for (const word of sentence.split(' ')) {
      if (word.length > max) {                         // a single token longer than the limit: hard cut
        for (let i = 0; i < word.length; i += max) push(word.slice(i, i + max));
      } else push(word);
    }
  }
  if (current) pieces.push(current);
  return pieces;
}

/**
 * Splits ONE message into text fragments. The fragments never cross the message boundary, so two
 * unrelated ads are never mixed in one chunk.
 *  - text <= maxChars                  -> a single chunk (the usual short ad)
 *  - longer text                       -> split on structure first: blank lines (paragraphs / list items),
 *                                         then lines, then sentences, then words; neighbouring pieces are
 *                                         packed greedily up to maxChars
 */
export function splitText(text, maxChars = DEFAULTS.maxChars) {
  if (text.length <= maxChars) return [text];
  const units = [];
  for (const paragraph of text.split(/\n{2,}/)) {
    for (const line of paragraph.split('\n')) {
      if (line.trim()) units.push(...splitUnit(line.trim(), maxChars));
    }
    units.push(null);                                   // paragraph boundary marker
  }
  const chunks = [];
  let current = '';
  const flush = () => { if (current) { chunks.push(current); current = ''; } };
  for (const unit of units) {
    if (unit === null) {                                // prefer to break at paragraph boundaries
      if (current.length > maxChars * 0.6) flush();
      continue;
    }
    const joined = current ? `${current}\n${unit}` : unit;
    if (joined.length > maxChars) { flush(); current = unit; } else current = joined;
  }
  flush();
  return chunks;
}

/** First line of the message (the "title" of the ad): context for continuation chunks. */
function header(text, limit) {
  const first = text.split('\n').find(line => line.trim()) || '';
  return first.length > limit ? `${first.slice(0, limit).trimEnd()}…` : first;
}

/**
 * Photos are grouped only when Telegram supplies an explicit media-group identifier. Texts are
 * never merged; `albumId` only links media that Telegram explicitly marked as one group.
 */
export function assignAlbums(messages) {
  // Telegram's explicit grouped_id is the only reliable evidence that adjacent media belongs
  // to one album. Time/author heuristics can merge two unrelated ads and are intentionally avoided.
  return messages.map(message => ({
    ...message,
    albumId: message.groupedId != null ? String(message.groupedId) : message.id
  }));
}

function baseMeta(chat, message) {
  return {
    chatId: chat.chatId,
    chatName: chat.chatName,
    messageId: message.id,
    messageKey: `${chat.chatId}:${message.id}`,
    author: message.author,
    authorId: message.authorId,
    date: message.date,
    dateUnix: message.dateUnix,
    originalText: message.originalText,
    photos: message.photos.filter(p => p.path).map(p => p.path),
    photoReferences: message.photos.map(p => p.reference).filter(Boolean),
    albumId: message.albumId ?? message.id,
    replyToMessageId: message.replyToMessageId
  };
}

/** Builds text chunks and image chunks of the cleaned messages. */
export function buildChunks(chat, messages, options = {}) {
  const { maxChars, headerChars } = { ...DEFAULTS, ...options };
  const textChunks = [];
  const imageChunks = [];
  let photosNotIncluded = 0;

  for (const message of assignAlbums(messages)) {
    const meta = baseMeta(chat, message);
    if (message.text) {
      const pieces = splitText(message.text, maxChars);
      const title = header(message.text, headerChars);
      pieces.forEach((piece, index) => {
        textChunks.push({
          ...meta,
          modality: 'text',
          chunkIndex: index,
          chunkCount: pieces.length,
          text: piece,
          // Continuation chunks lose the title of the ad, so it is prepended for the embedding only.
          embedText: index === 0 || piece.startsWith(title) ? piece : `${title}\n${piece}`,
          pointId: pointId({ chatId: chat.chatId, messageId: message.id, modality: 'text', index })
        });
      });
    }
    let photoIndex = 0;
    for (const photo of message.photos) {
      if (!photo.path && !photo.unsafePath) { photosNotIncluded += 1; continue; }
      imageChunks.push({
        ...meta,
        modality: 'image',
        photoIndex,
        photoPath: photo.path,
        photoReference: photo.reference ?? null,
        unsafePath: photo.unsafePath === true,
        absPath: photo.absPath,
        photoExists: photo.exists !== false,
        caption: message.text,
        pointId: pointId({ chatId: chat.chatId, messageId: message.id, modality: 'image', index: photoIndex })
      });
      photoIndex += 1;
    }
  }
  return { textChunks, imageChunks, photosNotIncluded };
}
