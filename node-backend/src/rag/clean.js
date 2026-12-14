// Message cleaning. Original text is never modified: the cleaned copy goes to `text`.

const ZERO_WIDTH = /[\u200B-\u200D\u2060\uFEFF]/g;
const CONTROL = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;
const URL_RE = /https?:\/\/\S+|t\.me\/\S+|www\.\S+/gi;

// Replies that carry no information about an item. Matched against the whole message.
const LOW_INFORMATION = new RegExp(
  '^(?:ап|up|\\++|плюс|спасибо|спс|благодарю|привет|здравствуйте|добрый день|добрый вечер|доброе утро|ок|окей|ok|да|нет|' +
  'продано|продан[аоы]?|ушл[оаи]|забронирован[оа]?|бронь|актуально\\??|еще актуально\\??|ещё актуально\\??|' +
  'в силе\\??|лс|в лс|в личку|личка|пишите в лс|пишите в личку|\\+ в лс)$', 'iu');

export function normalizeText(text) {
  return String(text ?? '')
    .normalize('NFC')
    .replace(ZERO_WIDTH, '')
    .replace(CONTROL, '')
    .replace(/\u00A0/g, ' ')
    .replace(/\r\n?/g, '\n')
    .split('\n').map(line => line.replace(/[ \t]+/g, ' ').trim()).join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/** Letters and digits left after dropping links, emoji and punctuation. */
export function meaningfulLength(text) {
  return (text.replace(URL_RE, '').match(/[\p{L}\p{N}]/gu) || []).length;
}

/**
 * Returns {kept, dropped, stats}. Reasons for dropping:
 *  service            - joins, pins, title changes and other service events (type !== "message")
 *  empty              - no text and no photo reference (sticker, voice, video, file, deleted media)
 *  low_information    - text only, a stock reply such as "ап", "+", "продано", "спасибо"
 *  too_short          - text only, fewer than `minMeaningful` letters/digits (e.g. "👍", "...")
 * A message that references a photo is NEVER dropped, even if the file is missing or Telegram did not include it.
 */
export function cleanMessages(messages, { minMeaningful = 3 } = {}) {
  const kept = [];
  const dropped = {};
  const drop = reason => { dropped[reason] = (dropped[reason] || 0) + 1; };

  for (const message of messages) {
    if (message.type !== 'message') { drop('service'); continue; }
    const text = normalizeText(message.originalText);
    const hasPhotoRef = message.photos.length > 0;

    if (hasPhotoRef) { kept.push({ ...message, text }); continue; }
    if (!text) { drop('empty'); continue; }
    if (LOW_INFORMATION.test(text.replace(/[.!…]+$/u, '').trim())) { drop('low_information'); continue; }
    if (meaningfulLength(text) < minMeaningful) { drop('too_short'); continue; }
    kept.push({ ...message, text });
  }
  const droppedTotal = Object.values(dropped).reduce((a, b) => a + b, 0);
  return { kept, dropped, stats: { input: messages.length, kept: kept.length, droppedTotal } };
}
