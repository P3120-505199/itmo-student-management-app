import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { CsvParser } from './parser.js';
import { validateHeaders, validateStudentRow } from './validation.js';
import { MAX_CSV_BYTES, MAX_REPORTED_ERRORS } from './constants.js';

class ByteLimit extends Transform {
  constructor(maxBytes) { super(); this.maxBytes = maxBytes; this.bytes = 0; }
  _transform(chunk, _encoding, callback) {
    this.bytes += chunk.length;
    if (this.bytes > this.maxBytes) {
      const error = new Error(`Размер CSV превышает ${this.maxBytes / 1024 / 1024} МБ`);
      error.status = 413; error.code = 'FILE_TOO_LARGE'; callback(error); return;
    }
    callback(null, chunk);
  }
}

function addError(report, item) {
  if (report.errors.length < MAX_REPORTED_ERRORS) report.errors.push(item);
  else report.errorsTruncated = true;
}

function interrupt(report, reason, message) {
  report.status = 'interrupted';
  report.reason = reason;
  if (message) addError(report, { row: null, isuId: null, code: reason, message });
}

export async function importCsv({ source, token, javaRequest, maxBytes = MAX_CSV_BYTES, today = new Date() }) {
  const report = { status: 'completed', processed: 0, created: 0, skipped: 0, failed: 0, unknown: 0, errors: [] };
  const limiter = new ByteLimit(maxBytes);
  const parser = new CsvParser();
  const pipePromise = pipeline(source, limiter, parser).catch(error => error);
  const seenIsu = new Set();
  let headersRead = false;
  let rowNumber = 0;
  let stopped = false;

  try {
    for await (const row of parser) {
      rowNumber += 1;
      if (stopped) continue;
      if (!headersRead) { validateHeaders(row); headersRead = true; continue; }
      if (row.length === 1 && row[0] === '') continue;

      if (row.length !== 8) {
        report.processed += 1; report.failed += 1;
        addError(report, { row: rowNumber, isuId: null, code: 'INVALID_COLUMN_COUNT', message: `Ожидалось 8 колонок, получено ${row.length}` });
        continue;
      }

      const rawIsu = String(row[1] ?? '').trim();
      const parsedIsu = /^\d{6}$/.test(rawIsu) ? Number(rawIsu) : null;
      if (parsedIsu !== null && seenIsu.has(parsedIsu)) {
        report.processed += 1; report.skipped += 1;
        addError(report, { row: rowNumber, isuId: parsedIsu, code: 'DUPLICATE_ISU_IN_FILE', message: 'ИСУ уже встречался в этом CSV-файле' });
        continue;
      }
      if (parsedIsu !== null) seenIsu.add(parsedIsu);

      const validation = validateStudentRow(row, today);
      if (!validation.valid) {
        report.processed += 1; report.failed += 1;
        addError(report, { row: rowNumber, isuId: validation.isuId, code: 'VALIDATION_ERROR', message: validation.errors.join('; ') });
        continue;
      }
      const student = validation.student;

      try {
        await javaRequest({ method: 'POST', path: '/students', token, body: student });
        report.processed += 1; report.created += 1;
      } catch (error) {
        const status = Number(error.status || 0);
        if (status === 409) {
          report.processed += 1; report.skipped += 1;
          addError(report, { row: rowNumber, isuId: student.isuId, code: 'DUPLICATE_ISU', message: 'Студент с таким ИСУ уже существует' });
        } else if (status === 400 || status === 422) {
          report.processed += 1; report.failed += 1;
          addError(report, { row: rowNumber, isuId: student.isuId, code: 'VALIDATION_ERROR', message: 'Java отклонила запись: проверьте значения полей' });
        } else if (status === 401 || status === 403) {
          interrupt(report, status === 401 ? 'AUTHENTICATION_FAILED' : 'FORBIDDEN', status === 401 ? 'Сессия истекла. Импорт остановлен.' : 'Недостаточно прав для импорта.');
          report.httpStatus = status;
          stopped = true;
          continue;
        } else if (status === 502 || status === 503 || status === 504 || status === 0 || error.name === 'AbortError') {
          if (error.code === 'ETIMEDOUT' || error.name === 'AbortError' || status === 0 || status === 504) {
            report.processed += 1; report.unknown += 1;
            addError(report, { row: rowNumber, isuId: student.isuId, code: 'UNKNOWN_RESULT', message: 'Не удалось получить ответ Java. Запись могла быть создана; автоматический повтор не выполнялся.' });
          }
          interrupt(report, 'JAVA_UNAVAILABLE', 'Java backend недоступен. Импорт остановлен.');
          report.httpStatus = 503;
          stopped = true;
          continue;
        } else {
          report.processed += 1; report.failed += 1;
          addError(report, { row: rowNumber, isuId: student.isuId, code: 'JAVA_ERROR', message: `Java вернула ошибку${status ? ` ${status}` : ''}` });
        }
      }
    }
    const pipeError = await pipePromise;
    if (pipeError && report.status === 'completed') {
      const status = pipeError.status || (pipeError.code === 'FILE_TOO_LARGE' ? 413 : 400);
      interrupt(report, pipeError.code || (status === 413 ? 'FILE_TOO_LARGE' : 'CSV_FORMAT_ERROR'), pipeError.message || 'Ошибка чтения CSV');
      report.httpStatus = status;
    }
    if (!headersRead && report.status === 'completed') {
      interrupt(report, 'EMPTY_FILE', 'CSV-файл пуст или не содержит заголовков.');
      report.httpStatus = 400;
    }
  } catch (error) {
    // A malformed stream may fail after earlier rows have already been committed by Java.
    if (report.status === 'completed') {
      interrupt(report, error.code || 'CSV_FORMAT_ERROR', error.message || 'Некорректный CSV-файл');
      report.httpStatus = error.status || 400;
    }
    await pipePromise;
  }
  if (report.status === 'completed' && report.processed !== report.created + report.skipped + report.failed + report.unknown) {
    throw new Error('Import report counters are inconsistent');
  }
  return report;
}
