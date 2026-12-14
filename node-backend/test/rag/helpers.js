import { mkdir, mkdtemp, writeFile } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createHash } from 'node:crypto';

export const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==', 'base64');

const msg = (id, extra = {}) => ({
  id, type: 'message', date: '2025-03-01T10:00:00', date_unixtime: String(1740823200 + id * 3600),
  from: 'Анна', from_id: 'user1', text: '', text_entities: [], ...extra
});

export const LONG_AD = [
  'Продаю мебель, всё в хорошем состоянии, самовывоз из Вязьмы.',
  '',
  '1. Диван угловой серый, 2019 года, механизм дельфин, без пятен и запаха. Цена 15000 рублей, торг уместен при осмотре.',
  '',
  '2. Стол обеденный раздвижной, дерево, 6 мест, небольшие царапины на столешнице, ножки целые. Цена 7000 рублей.',
  '',
  '3. Шкаф-купе двухдверный с зеркалом, 180 на 220, внутри полки и штанга, собран, нужно разобрать самим. Цена 9000 рублей.',
  '',
  '4. Тумба под телевизор белая, ящики выдвигаются плавно, фурнитура целая. Цена 2500 рублей. Пишите в личные сообщения, отвечу в течение дня.',
  '',
  '5. Кресло-кровать, обивка велюр бежевого цвета, два года использовали на даче, чистое. Цена 4500 рублей, можно отдельно от остального.',
  '',
  '6. Журнальный столик стеклянный на металлических ножках, без сколов и трещин. Цена 1500 рублей.'
].join('\n');

/** Builds a Telegram-Desktop-like export in a temp dir. Returns { dir, expected }. */
export async function makeExport() {
  const dir = await mkdtemp(path.join(os.tmpdir(), 'tg-export-'));
  await mkdir(path.join(dir, 'photos'));
  await writeFile(path.join(dir, 'photos', 'ok1.jpg'), PNG);
  await writeFile(path.join(dir, 'photos', 'ok2.jpg'), PNG);
  await writeFile(path.join(dir, 'photos', 'ok3.jpg'), PNG);
  await writeFile(path.join(dir, 'photos', 'broken.jpg'), Buffer.from('this is not a jpeg'));

  const messages = [
    { id: 1, type: 'service', date: '2025-03-01T09:00:00', date_unixtime: '1740819600', actor: 'Анна', action: 'join_group_by_link' },
    msg(2, { text: 'Продам детскую коляску 2 в 1, состояние хорошее, 8000 руб, самовывоз' }),
    msg(3, { text: LONG_AD }),
    msg(4, { text: 'ап' }),
    msg(5, { text: '👍' }),
    msg(6, { photo: 'photos/ok1.jpg' }),                                           // photo only
    msg(7, { from: 'Борис', from_id: 'user2', text: ['Отдам ', { type: 'bold', text: 'диван' }, ' даром, ', { type: 'link', text: 'самовывоз' }], photo: 'photos/ok2.jpg' }),
    msg(8, { text: 'Куплю велосипед горный, до 10000', photo: 'photos/missing.jpg' }),   // file absent
    msg(9, { photo: 'photos/missing2.jpg' }),                                       // photo only, file absent
    msg(10, { text: 'Ноутбук Lenovo 15 дюймов, 16 гб памяти', photo: 'photos/broken.jpg' }),  // corrupt
    msg(11, { media_type: 'sticker', file: 'stickers/s.webp', mime_type: 'image/webp' }),     // sticker
    msg(12, { text: 'Самокат детский, колёса светятся', photo: '(File not included. Change data exporting settings to download.)' }),
    msg(13, { from: 'Вера', from_id: 'user3', date_unixtime: '1741000000', text: 'Куртка зимняя женская р-р 46, почти новая' }),
    msg(14, { from: 'Вера', from_id: 'user3', date_unixtime: '1741000002', photo: 'photos/ok3.jpg' })   // album sibling of 13
  ];
  await writeFile(path.join(dir, 'result.json'), JSON.stringify({ name: 'ВЯЗЬМА БАРАХОЛКА', type: 'public_supergroup', id: 4242, messages }));
  return { dir };
}

// ---- fakes ---------------------------------------------------------------------------------
export class FakeEmbeddings {
  constructor({ failOnCall = null, dim = 32 } = {}) { this.calls = []; this.failOnCall = failOnCall; this.dim = dim; }
  async health() { return { ready: true, status: 'ok', model: 'fake-model', dim: this.dim, device: 'cpu', dtype: 'float32' }; }
  async embedBatch(items) {
    this.calls.push(items.map(i => i.id));
    if (this.failOnCall && this.calls.length === this.failOnCall) {
      const e = new Error('Embedding service is unreachable: ECONNREFUSED'); e.retryable = true; throw e;
    }
    return items.map(item => {
      if (item.type === 'image') {
        const bytes = Buffer.from(item.image_b64, 'base64');
        if (bytes.subarray(0, 4).toString('hex') !== '89504e47') return { id: item.id, ok: false, errorCode: 'invalid_image', error: 'cannot decode image' };
      }
      const h = createHash('sha256').update(item.text ?? item.image_b64).digest();
      const v = Array.from({ length: this.dim }, (_, i) => h[i % h.length] / 255);
      return { id: item.id, ok: true, embedding: v };
    });
  }
  get embeddedIds() { return this.calls.flat(); }
}

export class FakeQdrant {
  constructor() { this.points = new Map(); this.upserts = 0; this.size = null; }
  async ensureCollection(size) { this.size = size; }
  async getPayloads(ids) { return new Map(ids.filter(id => this.points.has(id)).map(id => [id, this.points.get(id).payload])); }
  async upsert(points) { this.upserts += 1; for (const p of points) this.points.set(p.id, p); }
  async count() { return this.points.size; }
  async scrollByMessage(key) { return [...this.points.values()].filter(p => p.payload.messageKey === key); }
}
