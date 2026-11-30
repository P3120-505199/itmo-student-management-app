import { Transform } from 'node:stream';
import { CSV_HEADERS } from './constants.js';

export function escapeCsv(value) {
  const text = value === null || value === undefined ? '' : String(value);
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

export function studentToCsvRow(student) {
  return [student.fullName, student.isuId, student.group, student.dormitoryNumber,
    student.roomNumber, student.moveInDate, student.isForeign, student.notes ?? ''];
}

export class CsvSerializer extends Transform {
  constructor({ includeHeader = true } = {}) {
    super({ writableObjectMode: true });
    this.first = true;
    this.includeHeader = includeHeader;
  }
  _transform(student, _encoding, callback) {
    try {
      let output = '';
      if (this.first && this.includeHeader) output += `${CSV_HEADERS.join(',')}\r\n`;
      this.first = false;
      output += `${studentToCsvRow(student).map(escapeCsv).join(',')}\r\n`;
      callback(null, output);
    } catch (error) { callback(error); }
  }
  _flush(callback) {
    if (this.first && this.includeHeader) this.push(`${CSV_HEADERS.join(',')}\r\n`);
    callback();
  }
}
