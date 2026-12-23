import { expect, test } from 'bun:test';
import { chatSession, clearUnsent, forgetErasedWords, keepUnsent, keepUnsentFiles, unsentFiles, unsentWords } from '../src/ui/components/conversation-session';
import { appendText, tooMany } from '../src/ui/components/conversation-text';
import { unsentMessage } from '../src/ui/lib/unsent';
import { becomesFile, filesFromText, fitsBack, nameFromText, PasteSteps, splitText, withText } from '../src/ui/lib/long-paste';

const lines = (n: number) => Array.from({ length: n }, (_, index) => `Line ${index}: the tray needs 35 minutes.\n`).join('');

test('a long text becomes a file, and a short one stays in the box also when it no longer fits', () => {
  expect(becomesFile('x'.repeat(2_001), 20_000)).toBe(true);
  expect(becomesFile('x'.repeat(2_000), 2_000)).toBe(false);
  expect(becomesFile('x'.repeat(1_500), 1_000)).toBe(true);
  expect(becomesFile('x'.repeat(300), 100)).toBe(false);
  expect(tooMany(' '.repeat(50) + 'x'.repeat(2_003), 2_000)).toBe(3);
  expect(appendText('a'.repeat(1_999), 'dictated words')).toBe(`${'a'.repeat(1_999)} dictated words`);
});

test('the name comes from the first line with words, and never from a key', () => {
  expect(nameFromText('\n\n---\n## Oven offer 2026\nMore', 'Pasted text')).toBe('Oven offer 2026.txt');
  expect(nameFromText('Prices: small/large\\both?', 'Pasted text')).toBe('Prices small large both.txt');
  expect(nameFromText('Biên bản họp ngày 24', 'Pasted text')).toBe('Biên bản họp ngày 24.txt');
  expect(nameFromText('--- *** ---', 'Pasted text')).toBe('Pasted text.txt');
  expect(nameFromText(`sk-${'a1B2c3D4'.repeat(5)}\nrest`, 'Pasted text')).toBe('Pasted text.txt');
  const long = nameFromText('The baker asks for a third tray because the second one is always full before noon', 'Pasted text');
  expect(long).toBe('The baker asks for a third tray because the second one is.txt');
});

test('nothing of a text is lost, whatever its length and letters', async () => {
  const text = `${lines(400)}Tiếng Việt 🍞🍞 ${'ộ🍞'.repeat(900)}`;
  const pieces = splitText(text, 5_000);
  expect(pieces.length).toBeGreaterThan(3);
  expect(pieces.join('')).toBe(text);
  for (const piece of pieces) expect(new TextEncoder().encode(piece).length).toBeLessThanOrEqual(5_000);
  expect(pieces[0]!.endsWith('\n')).toBe(true);

  const files = filesFromText(text, [], 'Pasted text', 10_000)!;
  expect(files.map(({ name }) => name)).toEqual(files.map((_, index) => `Line 0 the tray needs 35 minutes (${index + 1} of ${files.length}).txt`));
  expect((await Promise.all(files.map(({ file }) => file!.text()))).join('')).toBe(text);
  // More files than one question takes: none is made, and the page says so.
  expect(filesFromText(text, [], 'Pasted text', 1_000)).toBeUndefined();
  expect(filesFromText(text, [...files, ...files].slice(0, 5), 'Pasted text')).toBeUndefined();
});

test('several long texts are several files with names of their own, and one goes back when it fits', () => {
  const [first] = filesFromText('Offer\nsmall', [], 'Pasted text')!;
  const [second] = filesFromText('Offer\nlarge', [first!], 'Pasted text')!;
  expect([first!.name, second!.name]).toEqual(['Offer.txt', 'Offer 2.txt']);
  expect(first).toMatchObject({ kind: 'text', pasted: true, chars: 11 });
  expect(fitsBack('', first!, 11)).toBe(true);
  expect(fitsBack('Ask', first!, 15)).toBe(false);
  expect(fitsBack('Ask', first!, 16)).toBe(true);
  expect(withText('Ask', 'Offer\nsmall')).toHaveLength(16);
  // Saved already, or a file from the disk.
  expect(fitsBack('', { ...first!, file: undefined, record: 'r' }, 100)).toBe(false);
  expect(fitsBack('', { ...first!, pasted: undefined }, 100)).toBe(false);
});

test('Undo takes the file back and Redo brings it again, and later typing is left to the field', () => {
  const steps = new PasteSteps();
  const [file] = filesFromText('Offer', [], 'Pasted text')!;
  steps.add({ files: [file!], before: 'Ask', after: 'Ask' });
  expect(steps.undo('Ask more', [file!])).toBeUndefined();
  expect(steps.undo('Ask', [file!])).toEqual({ value: 'Ask', files: [] });
  expect(steps.undo('Ask', [])).toBeUndefined();
  expect(steps.redo('Ask', [])).toEqual({ value: 'Ask', files: [file!] });
  // Words that were made into a file come back into the box.
  const typed = new PasteSteps();
  typed.add({ files: [file!], before: 'Long words', after: '' });
  expect(typed.undo('', [file!])).toEqual({ value: 'Long words', files: [] });
  // Taken out by hand: there is nothing to undo.
  typed.add({ files: [file!], before: '', after: '' });
  expect(typed.undo('', [])).toBeUndefined();
});

test('a new chat that was never sent leaves all of its words and files to the next one', () => {
  const [file] = filesFromText('Offer', [], 'Pasted text')!;
  const words = 'x'.repeat(5_000);
  const left = chatSession('left-1', words, [file!]);
  expect(left.files()).toEqual([file!]);
  keepUnsent(left.words(), left.files());
  left.drop();
  expect(unsentMessage()).toEqual({ why: 'typing', at: 'chat' });
  const next = chatSession('next-1', unsentWords(), unsentFiles());
  expect(next.read().composer.draft).toEqual({ text: words, files: [file!] });
  next.drop();
  // A file whose record was deleted for good does not come back.
  keepUnsent('', [{ id: 'a', name: 'a.txt', record: 'gone' }, file!]);
  forgetErasedWords([], ['gone']);
  expect(unsentFiles()).toEqual([file!]);
  // Another window deletes a chat with files. They join what waits, and take no words away.
  keepUnsent('Said before', [file!]);
  const other = { id: 'b', name: 'b.txt' };
  keepUnsentFiles([other]);
  keepUnsentFiles([]);
  expect([unsentWords(), unsentFiles()]).toEqual(['Said before', [file!, other]]);
  clearUnsent();
  expect([unsentWords(), unsentFiles(), unsentMessage()]).toEqual(['', [], undefined]);
});
