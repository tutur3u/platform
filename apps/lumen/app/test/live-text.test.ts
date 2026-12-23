import { expect, spyOn, test } from 'bun:test';
import { liveText } from '../src/llm/live-text';
import * as redact from '../src/secrets/redact';
import { canaryKey } from './helpers';

const { containsSecret, registerSecret } = redact;

const unicode = (value: string) =>
  [...value].map((char) => `\\u${char.charCodeAt(0).toString(16).padStart(4, '0')}`).join('');
const percent = (value: string) =>
  [...Buffer.from(value)].map((byte) => `%${byte.toString(16).toUpperCase().padStart(2, '0')}`).join('');
const base64 = (value: string) => Buffer.from(value).toString('base64');

/** Every form `containsSecret` knows, up to three encodings deep. */
const FORMS: [string, (key: string) => string][] = [
  ['plain', (key) => key],
  ['quoted JSON', (key) => JSON.stringify(key)],
  ['URL', (key) => encodeURIComponent(key)],
  ['every byte as URL', percent],
  ['JSON escapes', unicode],
  ['URL, then JSON', (key) => unicode(encodeURIComponent(key))],
  ['JSON, then URL', (key) => percent(unicode(key))],
  ['JSON three times', (key) => unicode(unicode(unicode(key)))],
  ['base64', base64],
  ['base64url', (key) => Buffer.from(key).toString('base64url')],
  ['base64 at the second byte', (key) => base64(`x${key}yz`)],
  ['base64 at the third byte', (key) => base64(`xy${key}z`)],
  ['base64, then URL', (key) => encodeURIComponent(base64(key))],
  ['inside a word', (key) => `key=${key}.`],
];

/** Sends `pieces` and gives what came out, what was thrown and the finished text. */
function run(pieces: string[], secret: string) {
  const sent: string[] = [];
  const live = liveText(secret, (part) => sent.push(part));
  try {
    for (const piece of pieces) live.push(piece);
    return { sent, text: live.end() };
  } catch (error) {
    return { sent, code: (error as { code?: string }).code };
  }
}

for (const [name, encode] of FORMS) {
  test(`a key as ${name} never gets out, wherever it is split`, () => {
    // '~~~???' makes the base64 hold '+' and '/', so the two alphabets differ.
    const key = `${canaryKey()}"\\~~~???+/=`;
    const form = encode(key);
    const text = `Safe words ${form} and more`;
    expect(containsSecret(text, key)).toBe(true);
    // Three layers make thousands of characters: every split of the shorter forms, spread out for the longest.
    const step = Math.max(1, Math.floor(text.length / 600));
    for (let at = 1; at < text.length; at += step) {
      const { sent, code } = run([text.slice(0, at), text.slice(at)], key);
      expect([at, code]).toEqual([at, 'provider_key_echoed']);
      // Nothing after the last complete safe word, so not one character of the key.
      expect('Safe words ').toStartWith(sent.join(''));
    }
    const size = Math.max(1, Math.floor(text.length / 1_500));
    const tiny = Array.from({ length: Math.ceil(text.length / size) }, (_, index) => text.slice(index * size, (index + 1) * size));
    expect(run(tiny, key)).toEqual({ sent: ['Safe ', 'words '], code: 'provider_key_echoed' });
  });

  test(`a reply that breaks off inside a key as ${name} sends none of it`, () => {
    const key = `${canaryKey()}"\\~~~???+/=`;
    const sent: string[] = [];
    const live = liveText(key, (part) => sent.push(part));
    live.push('Safe words ');
    try { for (const char of encode(key).slice(0, 400)) live.push(char); } catch { /* Found before the end. */ }
    expect(sent.join('')).toBe('Safe words ');
  });
}

test('a key next to letters that are not ASCII is still held back', () => {
  const key = canaryKey();
  for (const text of [`Khoá là${key}đó`, `密钥是${key}。`, `🔑${key}🔑`]) {
    for (let at = 1; at < text.length; at += 1) {
      const { sent, code } = run([text.slice(0, at), text.slice(at)], key);
      expect(code).toBe('provider_key_echoed');
      expect(sent.join('')).not.toContain(key[0]!);
    }
  }
});

test('an ordinary reply arrives complete, in order and before it ends, however it is cut', () => {
  const key = canaryKey();
  const text = 'Hai bản ghi [1], [2].\n\n| a | 100% |\n`C:\\new\\u00`, 你好世界。 👩‍👩‍👧 xong…\n';
  for (let at = 0; at <= text.length; at += 1) {
    const { sent, text: whole } = run([text.slice(0, at), text.slice(at)], key);
    expect(whole).toBe(text);
    expect(sent.join('')).toBe(text);
  }
  const { sent } = run(text.split(''), key);
  expect(sent.join('')).toBe(text);
  expect(sent.length).toBeGreaterThan(12);
  // Half of an emoji is never sent alone.
  expect(sent.every((part) => part.isWellFormed())).toBe(true);
});

test('another known key and a shortened key are cleaned in the live text as in the stored answer', () => {
  const key = canaryKey();
  const other = canaryKey(['oth', 'er-']);
  registerSecret(key);
  registerSecret(other);
  for (const secret of [other, `${key.slice(0, 5)}...${key.slice(-4)}`, `${key.slice(0, 5)}…${key.slice(-4)}`]) {
    const { sent, text } = run(`Use ${secret} now please`.split(''), key);
    expect(sent.join('')).toBe('Use [redacted] now please');
    expect(text).toContain(secret);
  }
  expect(run(['Authorization: ', 'Bearer ', 'abcdefgh', '12345 done'], key).sent.join('')).not.toContain('abcdefgh');
});

test('a key at the end of a very long word is found before any of the word gets out', () => {
  const key = canaryKey();
  const long = 'x'.repeat(9_000);
  for (const after of [' and more', '']) {
    const { sent, code } = run(['Safe words ', ...`${long}${key}${after}`.match(/.{1,7}/gs)!], key);
    expect([sent.join(''), code]).toEqual(['Safe words ', 'provider_key_echoed']);
  }
});

test('the work grows with the length of a reply, not with its square', () => {
  const key = canaryKey();
  const { containsSecret: contains } = redact;
  let searched = 0;
  const spy = spyOn(redact, 'containsSecret').mockImplementation((text, secret) => { searched += text.length; return contains(text, secret); });
  try {
    /** How many characters are searched for a reply of this text. */
    const work = (text: string) => {
      searched = 0;
      const live = liveText(key, () => {});
      for (let at = 0; at < text.length; at += 4) live.push(text.slice(at, at + 4));
      live.end();
      return searched;
    };
    for (const word of [`${'x'.repeat(39)} `, 'word']) {
      const short = work(word.repeat(25_000 / word.length));
      expect(short).toBeGreaterThan(25_000);
      expect(work(word.repeat(100_000 / word.length)) / short).toBeLessThan(5);
    }
  } finally {
    spy.mockRestore();
  }
});

test('a key split where a gap was added is found, and the gap is still shown', () => {
  const key = canaryKey();
  for (const at of [1, 12, key.length - 1]) {
    const sent: string[] = [];
    const live = liveText(key, (part) => sent.push(part));
    live.push('Start ');
    live.push(key.slice(0, at));
    expect(() => { live.push(key.slice(at) + ' end ', '\n\n'); live.end(); }).toThrow('provider_key_echoed');
    expect(sent.join('')).toBe('Start ');
  }
  const sent: string[] = [];
  const live = liveText(key, (part) => sent.push(part));
  live.push('Read the notes');
  live.push('Compared them', '\n\n');
  expect(live.end()).toBe('Read the notes\n\nCompared them');
  expect(sent.join('')).toBe('Read the notes\n\nCompared them');
});
