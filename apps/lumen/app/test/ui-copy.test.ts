import { afterEach, expect, test } from 'bun:test';
import { Glob } from 'bun';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { copyText } from '../src/ui/lib/clipboard';

const ROOT = `${import.meta.dir}/../src/ui/`;
const before = Object.getOwnPropertyDescriptor(navigator, 'clipboard');
const clipboard = (value: unknown) => Object.defineProperty(navigator, 'clipboard', { configurable: true, value });
afterEach(() => {
  if (before) Object.defineProperty(navigator, 'clipboard', before);
  else Reflect.deleteProperty(navigator, 'clipboard');
});

test('copying says whether it worked and never throws', async () => {
  let written = '';
  clipboard({ writeText: async (text: string) => { written = text; } });
  expect(await copyText('An invented line')).toBe(true);
  expect(written).toBe('An invented line');
  clipboard({ writeText: async () => { throw new DOMException('Write permission denied.', 'NotAllowedError'); } });
  expect(await copyText('An invented line')).toBe(false);
  clipboard(undefined);
  expect(await copyText('An invented line')).toBe(false);
});

test('every copy goes through copyText, and every caller looks at its answer', async () => {
  const direct: string[] = [];
  const unread: string[] = [];
  let calls = 0;
  for await (const file of new Glob('**/*.{ts,tsx}').scan(ROOT)) {
    if (file === 'lib/clipboard.ts') continue;
    const source = await Bun.file(ROOT + file).text();
    // Putting words into a box copies nothing, and only this way can they be undone.
    if (/navigator\.clipboard|execCommand(?!\('insertText')/.test(source)) direct.push(file);
    for (const { index } of source.matchAll(/copyText\(/g)) {
      calls++;
      // `if (await copyText(…))`, or `copyText(…).then((copied) => …)` with the answer by name.
      if (!/if \(await $/.test(source.slice(0, index)) && !/^[^;]*?\)\.then\(\(copied\) =>/.test(source.slice(index))) unread.push(file);
    }
  }
  expect(direct).toEqual([]);
  expect(unread).toEqual([]);
  expect(calls).toBeGreaterThan(9);
});

test('the message for a failed copy says what to do, without a browser', () => {
  for (const text of [en['error.clipboard'], en['hardware.copyFailed'], en['models.copyFailed']]) {
    expect(text).toMatch(/again|select/i);
    expect(text).not.toMatch(/browser/i);
  }
  for (const text of [vi['error.clipboard'], vi['hardware.copyFailed'], vi['models.copyFailed']]) {
    expect(text).toMatch(/thử lại|chọn/i);
    expect(text).not.toMatch(/trình duyệt/i);
  }
});
