import { expect, test } from 'bun:test';
import { readFileSync } from 'node:fs';

const files = [...new Bun.Glob('**/*.tsx').scanSync('src/ui')].sort();
const having = (words: RegExp) => files.filter((file) => words.test(readFileSync(`src/ui/${file}`, 'utf8')));

test('a record opens as chosen in Settings wherever it is opened from', () => {
  const framed = having(/<RecordFrame\b/);
  expect(having(/<RecordView\b/).filter((file) => !framed.includes(file))).toEqual([]);
  expect(framed).toContain('components/chat-source.tsx');
  // The other sheet is the navigation on a phone.
  expect(having(/<SheetContent\b/)).toEqual(['components/app-shell.tsx', 'components/record-frame.tsx']);
  // The window of a talk shows a record inside itself, so the microphone is never on out of sight.
  expect(having(/import \{[^}]*\bRecordFields\b[^}]*\} from '\.\/chat-source'/)).toEqual(['components/voice-records.tsx']);
});
