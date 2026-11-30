import { Transform } from 'node:stream';
import { StringDecoder } from 'node:string_decoder';

/** Streaming RFC-4180-style CSV parser supporting BOM, CRLF/LF and multiline fields. */
export class CsvParser extends Transform {
  constructor() {
    super({ readableObjectMode: true });
    this.decoder = new StringDecoder('utf8');
    this.field = '';
    this.row = [];
    this.quoted = false;
    this.quotePending = false;
    this.afterQuote = false;
    this.firstChunk = true;
    this.skipLf = false;
    this.recordStarted = false;
    this.recordNumber = 0;
  }

  _transform(chunk, _encoding, callback) {
    try {
      let text = this.decoder.write(chunk);
      if (this.firstChunk && text.length) {
        this.firstChunk = false;
        if (text.charCodeAt(0) === 0xFEFF) text = text.slice(1);
      }
      this.consume(text);
      callback();
    } catch (error) { callback(error); }
  }

  consume(text) {
    for (let i = 0; i < text.length; i += 1) {
      const ch = text[i];
      if (this.skipLf) { this.skipLf = false; if (ch === '\n') continue; }
      this.recordStarted = true;

      if (this.quoted) {
        if (this.quotePending) {
          if (ch === '"') { this.field += '"'; this.quotePending = false; continue; }
          this.quoted = false;
          this.quotePending = false;
          this.afterQuote = true;
          i -= 1;
          continue;
        }
        if (ch === '"') this.quotePending = true;
        else this.field += ch;
        continue;
      }

      if (this.afterQuote) {
        if (ch === ',') { this.endField(); this.afterQuote = false; continue; }
        if (ch === '\n' || ch === '\r') {
          this.endField(); this.endRecord(); this.afterQuote = false;
          if (ch === '\r') this.skipLf = true;
          continue;
        }
        if (ch === ' ' || ch === '\t') continue;
        throw new Error(`Unexpected character after closing quote in CSV record ${this.recordNumber + 1}`);
      }

      if (ch === '"') {
        if (this.field.length !== 0) throw new Error(`Unexpected quote in CSV record ${this.recordNumber + 1}`);
        this.quoted = true;
      } else if (ch === ',') this.endField();
      else if (ch === '\n' || ch === '\r') {
        this.endField(); this.endRecord();
        if (ch === '\r') this.skipLf = true;
      } else this.field += ch;
    }
  }

  endField() { this.row.push(this.field); this.field = ''; }
  endRecord() {
    this.push(this.row);
    this.row = [];
    this.recordNumber += 1;
    this.recordStarted = false;
  }

  _flush(callback) {
    try {
      const tail = this.decoder.end();
      if (tail) this.consume(tail);
      if (this.quotePending) { this.quotePending = false; this.quoted = false; this.afterQuote = true; }
      if (this.quoted) throw new Error(`Unclosed quoted field in CSV record ${this.recordNumber + 1}`);
      if (this.recordStarted || this.field.length || this.row.length || this.afterQuote) {
        this.endField();
        // Ignore a final empty record caused by a trailing line ending, but not an empty file.
        if (!(this.row.length === 1 && this.row[0] === '' && !this.recordStarted)) this.endRecord();
      }
      callback();
    } catch (error) { callback(error); }
  }
}

export function parseCsvStream(readable) {
  const parser = new CsvParser();
  readable.pipe(parser);
  return parser;
}
