import test from 'node:test';
import assert from 'node:assert/strict';
import { Readable } from 'node:stream';
import { CsvParser } from '../../src/csv/parser.js';

async function parse(chunks) {
  const parser = new CsvParser();
  Readable.from(chunks).pipe(parser);
  const rows = [];
  for await (const row of parser) rows.push(row);
  return rows;
}

test('parses BOM, CRLF, commas, escaped quotes and multiline fields', async () => {
  const input = '\uFEFFa,b,c\r\n1,"two, parts","line 1\r\nline 2"\r\n2,"say ""hi""",x';
  const chunks = [...Buffer.from(input)].map(byte => Buffer.from([byte]));
  assert.deepEqual(await parse(chunks), [
    ['a', 'b', 'c'], ['1', 'two, parts', 'line 1\r\nline 2'], ['2', 'say "hi"', 'x']
  ]);
});

test('rejects an unclosed quoted field', async () => {
  await assert.rejects(async () => parse([Buffer.from('a,b\n1,"broken')]), /Unclosed quoted field/);
});
