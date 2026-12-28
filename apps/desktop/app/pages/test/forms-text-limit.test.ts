import { expect, test } from 'bun:test';
import { formText } from '../src/ui/routes/forms/text-limit';
import { toWords } from '../src/ui/routes/forms/words';

test('take a complete field or choice, never its prefix', () => {
  expect(formText('', 0)).toBe('');
  expect(formText('a😀', 3)).toBe('a😀');
  expect(formText('a😀', 2)).toBeNull();
  expect(formText('x'.repeat(2_001), 2_000)).toBeNull();
  const tag = '<br>';
  const encoded = toWords(tag);
  expect(formText(tag, encoded.length)).toBe(encoded);
  expect(formText(tag, encoded.length - 1)).toBeNull();
  expect(formText(tag, tag.length, true)).toBe(tag);
});
