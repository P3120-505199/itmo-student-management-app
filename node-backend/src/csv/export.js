import { createReadStream, createWriteStream } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CsvSerializer } from './serializer.js';
import { JAVA_PAGE_SIZE } from './constants.js';

async function getRevision(javaRequest, token) {
  let data;
  try { data = await javaRequest({ method: 'GET', path: '/students/revision', token }); }
  catch (error) {
    if (error.status === 404) { error.status = 503; error.message = 'Java API не предоставляет /students/revision; согласованный экспорт недоступен'; }
    throw error;
  }
  if (!data || data.revision === undefined || data.revision === null) {
    const error = new Error('Java API не вернул revision для согласованного экспорта');
    error.status = 503;
    throw error;
  }
  return String(data.revision);
}

async function* fetchStudents(javaRequest, token) {
  for (let page = 0; page < 100000; page += 1) {
    const rows = await javaRequest({
      method: 'QUERY', path: '/students', token,
      body: { page, size: JAVA_PAGE_SIZE, sortBy: 'id', sortDirection: 'asc' }
    });
    if (!Array.isArray(rows)) throw Object.assign(new Error('Некорректный ответ Java API при экспорте'), { status: 502 });
    for (const student of rows) yield student;
    if (rows.length < JAVA_PAGE_SIZE) return;
  }
  throw Object.assign(new Error('Превышен допустимый объём выгрузки'), { status: 502 });
}

export async function exportCsv({ response, token, javaRequest, tempRoot = tmpdir() }) {
  let directory;
  try {
    const before = await getRevision(javaRequest, token);
    directory = await mkdtemp(join(tempRoot, 'student-csv-'));
    const filePath = join(directory, `${randomUUID()}.csv`);
    await pipeline(Readable.from(fetchStudents(javaRequest, token)), new CsvSerializer(), createWriteStream(filePath, { flags: 'wx' }));
    const after = await getRevision(javaRequest, token);
    if (before !== after) {
      const error = new Error('Данные студентов изменились во время экспорта. Повторите операцию');
      error.status = 409;
      throw error;
    }
    if (response.destroyed) return;
    response.writeHead(200, {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="students.csv"',
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff'
    });
    await pipeline(createReadStream(filePath), response);
  } finally {
    if (directory) await rm(directory, { recursive: true, force: true }).catch(() => {});
  }
}
