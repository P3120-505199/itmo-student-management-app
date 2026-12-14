import { readFile, stat, realpath } from 'node:fs/promises';
import path from 'node:path';

const NOT_INCLUDED = /^\(File not included/i;

/** Telegram stores text either as a string or as an array of strings and {type, text} entities. */
export function flattenText(text) {
  if (typeof text === 'string') return text;
  if (!Array.isArray(text)) return '';
  return text.map(part => (typeof part === 'string' ? part : part?.text ?? '')).join('');
}

function isImageFile(message) {
  return typeof message.file === 'string' && !NOT_INCLUDED.test(message.file)
    && typeof message.mime_type === 'string' && message.mime_type.startsWith('image/')
    && !message.media_type; // stickers / animations / video have media_type, an image sent "as file" does not
}

/**
 * Normalises one raw message of Telegram Desktop's result.json.
 * The original text is kept untouched (`originalText`); cleaning works on a copy later.
 */
export function normalizeMessage(raw, exportDir) {
  const photos = [];
  const photoRef = typeof raw.photo === 'string' ? raw.photo : null;
  const fileRef = isImageFile(raw) ? raw.file : null;
  const ref = photoRef ?? fileRef;
  if (ref) {
    const available = !NOT_INCLUDED.test(ref);
    const root = path.resolve(exportDir);
    const resolved = available ? path.resolve(root, ref) : null;
    const insideRoot = Boolean(resolved && resolved !== root && resolved.startsWith(root + path.sep));
    photos.push({
      path: available && insideRoot ? ref : null,         // safe relative path only
      absPath: available && insideRoot ? resolved : null,
      reference: ref,
      unsafePath: available && !insideRoot
    });
  }
  const unixTime = raw.date_unixtime != null ? Number(raw.date_unixtime) : Math.floor(Date.parse(raw.date) / 1000);
  return {
    id: raw.id,
    type: raw.type,
    date: raw.date ?? null,                               // local time of the export, as written by Telegram
    dateUnix: Number.isFinite(unixTime) ? unixTime : null,
    author: raw.from ?? null,
    authorId: raw.from_id ?? null,
    originalText: flattenText(raw.text),
    photos,
    mediaType: raw.media_type ?? null,
    replyToMessageId: raw.reply_to_message_id ?? null,
    groupedId: raw.grouped_id ?? raw.media_group_id ?? null,
    forwardedFrom: raw.forwarded_from ?? null
  };
}

/** Reads `<exportDir>/result.json` produced by Telegram Desktop ("Export chat history", JSON). */
export async function loadExport(exportDir) {
  const file = path.join(exportDir, 'result.json');
  let parsed;
  try {
    parsed = JSON.parse(await readFile(file, 'utf8'));
  } catch (error) {
    const err = new Error(`Cannot read Telegram export ${file}: ${error.message}`);
    err.nonRetryable = error.code === 'ENOENT' || error instanceof SyntaxError;
    throw err;
  }
  if (!Array.isArray(parsed.messages)) {
    const err = new Error(`${file} has no "messages" array: is it a single-chat export?`);
    err.nonRetryable = true;
    throw err;
  }
  return {
    chatId: String(parsed.id ?? parsed.name ?? 'unknown-chat'),
    chatName: parsed.name ?? null,
    exportDir,
    messages: parsed.messages.map(message => ({ ...normalizeMessage(message, exportDir), exportDir }))
  };
}

export async function fileExists(absPath, exportDir) {
  if (!absPath) return false;
  try {
    const [info, actualPath] = await Promise.all([stat(absPath), realpath(absPath)]);
    const root = await realpath(exportDir);
    return info.isFile() && actualPath.startsWith(root + path.sep);
  } catch { return false; }
}

/** Marks every photo as `exists` so that cleaning and statistics know about missing files. */
export async function checkPhotos(messages) {
  for (const message of messages) {
    for (const photo of message.photos) {
      photo.exists = photo.absPath ? await fileExists(photo.absPath, message.exportDir) : false;
    }
  }
  return messages;
}
