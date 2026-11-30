import { chmod, mkdir, open, stat } from 'node:fs/promises';
import { createReadStream } from 'node:fs';
import { dirname } from 'node:path';
import { createInterface } from 'node:readline';

export function createAuditRepository(filePath) {
  const eventIds = new Set();
  const events = [];
  let queue = Promise.resolve();
  let ready;

  async function readIntoMemory() {
    const snapshot = await stat(filePath);
    if (snapshot.size === 0) return;
    const handle = await open(filePath, 'r');
    let lastByte;
    try {
      const buffer = Buffer.alloc(1);
      await handle.read(buffer, 0, 1, snapshot.size - 1);
      lastByte = buffer[0];
    } finally { await handle.close(); }
    const completeFile = lastByte === 0x0A;
    const lines = createInterface({ input: createReadStream(filePath, { start: 0, end: snapshot.size - 1 }), crlfDelay: Infinity });
    let pendingLine = null;
    async function consume(line) {
      if (!line.trim()) return;
      let event;
      try { event = JSON.parse(line); }
      catch (error) { throw new Error(`Повреждён файл журнала ${filePath}: ${error.message}`); }
      if (typeof event.eventId === 'string' && !eventIds.has(event.eventId)) {
        eventIds.add(event.eventId);
        events.push(event);
      }
    }
    for await (const line of lines) {
      if (pendingLine !== null) await consume(pendingLine);
      pendingLine = line;
    }
    if (completeFile && pendingLine !== null) await consume(pendingLine);
  }

  async function initialize() {
    await mkdir(dirname(filePath), { recursive: true });
    const file = await open(filePath, 'a', 0o600);
    await file.close();
    await chmod(filePath, 0o600);
    await readIntoMemory();
  }
  function ensureReady() { if (!ready) ready = initialize(); return ready; }
  async function refresh() { await ensureReady(); await readIntoMemory(); }

  async function append(event) {
    await ensureReady();
    const operation = queue.then(async () => {
      if (eventIds.has(event.eventId)) return { duplicate: true };
      const handle = await open(filePath, 'a', 0o600);
      try {
        await handle.writeFile(`${JSON.stringify(event)}\n`, 'utf8');
        await handle.sync();
      } finally { await handle.close(); }
      eventIds.add(event.eventId);
      events.push(event);
      return { duplicate: false };
    });
    queue = operation.catch(() => {});
    return operation;
  }

  async function list({ page = 0, size = 20, type, actor } = {}) {
    await refresh(); // The outbox consumer writes from its own process/container.
    const filtered = events.map((event, index) => ({ event, index }))
      .filter(({ event }) => (!type || event.type === type) && (!actor || String(event.actor).toLowerCase().includes(actor.toLowerCase())));
    filtered.sort((a, b) => Date.parse(b.event.occurredAt) - Date.parse(a.event.occurredAt) || b.index - a.index);
    return { items: filtered.slice(page * size, page * size + size).map(entry => entry.event), page, size, total: filtered.length };
  }

  return { ensureReady, append, list, get size() { return events.length; } };
}
