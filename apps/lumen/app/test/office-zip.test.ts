import { expect, test } from 'bun:test';
import { checkOfficeZip } from '../src/data/text-extract';
import { zip } from './office-files';

test('an Office file whose list of parts is longer than it claims is refused', () => {
  const files = { 'word/document.xml': '<x/>', 'word/hidden.xml': '<x/>' };
  expect(() => checkOfficeZip(zip(files))).not.toThrow();
  expect(() => checkOfficeZip(zip(files, 0))).toThrow();
});

test('an Office file whose end points the parsers at another list of parts is refused', () => {
  const files = { 'word/document.xml': '<x/>' };
  const changed = (change: (bytes: Buffer, end: number) => void) => { const bytes = zip(files); change(bytes, bytes.length - 22); return bytes; };
  for (const bytes of [
    changed((bytes, end) => bytes.writeUInt32LE(bytes.readUInt32LE(end + 12) - 1, end + 12)),
    changed((bytes, end) => bytes.writeUInt16LE(0xffff, end + 4)),
    changed((bytes, end) => bytes.writeUInt16LE(0xffff, end + 8)),
  ]) expect(() => checkOfficeZip(bytes)).toThrow();
});
