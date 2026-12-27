import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  makeNewest,
  makeReady,
  type ReadyFile,
} from '../pages/src/ui/routes/tools/qr-ready.ts';
import {
  colourTrouble,
  levelFor,
  linesOf,
  logoSize,
  logoTrouble,
} from '../pages/src/ui/routes/tools/qr-rules.ts';
import {
  generateRandomStringFromAlphabet,
  generateRandomValues,
  type RandomCryptoSource,
} from '../pages/src/ui/routes/tools/random-generator.ts';
import {
  buildRandomGeneratorOptions,
  clampNumber,
  DEFAULT_RANDOM_GENERATOR_SETTINGS as START,
  isWeak,
} from '../pages/src/ui/routes/tools/random-generator-state.ts';
import { en, vi } from '../pages/src/ui/app/texts/tools.ts';

test('a QR code gets the most robust level that has room', () => {
  assert.equal(levelFor('', false), 'H');
  assert.equal(levelFor('a'.repeat(382), true), 'H');
  assert.equal(levelFor('a'.repeat(383), true), null);
  assert.equal(levelFor('a'.repeat(1_273), false), 'H');
  assert.equal(levelFor('a'.repeat(1_274), false), 'Q');
  assert.equal(levelFor('a'.repeat(1_664), false), 'M');
  assert.equal(levelFor('a'.repeat(2_332), false), 'L');
  assert.equal(levelFor('a'.repeat(2_953), false), 'L');
  assert.equal(levelFor('a'.repeat(2_954), false), null);
  // Bytes count, not letters: this one takes three.
  assert.equal(levelFor('ữ'.repeat(985), false), null);
});

test('colours that cannot be told apart are not good enough', () => {
  assert.equal(colourTrouble('#000000', '#ffffff', false), null);
  assert.equal(colourTrouble('#1d4ed8', '#fef9c3', false), null);
  for (const [colour, background] of [
    ['#ffffff', '#ffffff'],
    ['#000000', '#000000'],
    // Another colour, but the same grey.
    ['#ff0000', '#004c00'],
  ] as const)
    assert.equal(colourTrouble(colour, background, false), 'lost', colour);
  for (const [colour, background] of [
    ['#ffff00', '#ffffff'],
    ['#e7e7e7', '#ffffff'],
    ['#000000', '#181818'],
  ] as const)
    assert.equal(colourTrouble(colour, background, false), 'poor', colour);
  for (const [colour, background] of [
    ['#e6e6e6', '#ffffff'],
    ['#bbbbbb', '#ffffff'],
    ['#000000', '#333333'],
  ] as const)
    assert.equal(colourTrouble(colour, background, false), 'unsure', colour);
  // Light on dark, and an orange that is only a little darker than white.
  assert.equal(colourTrouble('#ffffff', '#000000', false), 'unsure');
  assert.equal(colourTrouble('#f97316', '#ffffff', false), 'unsure');
  // A logo takes a part of the code away, so the rest has to be clearer.
  assert.equal(colourTrouble('#888888', '#ffffff', false), null);
  assert.equal(colourTrouble('#888888', '#ffffff', true), 'unsure');
  assert.equal(colourTrouble('#7f7f7f', '#ffffff', true), null);
  assert.equal(colourTrouble('#000000', '#ffffff', true), null);
  assert.equal(colourTrouble('#000000', '#000000', true), 'lost');
});

test('a title breaks between words, and inside one only if it must', () => {
  const lines = (text: string) => linesOf(text, 5, (part) => [...part].length);
  assert.deepEqual(lines('ab cd ef'), ['ab cd', 'ef']);
  assert.deepEqual(lines('ab abcdefg'), ['ab', 'abcde', 'fg']);
  assert.deepEqual(lines('abcdef gh'), ['abcde', 'f gh']);
  assert.deepEqual(lines(' ab\n\n cd '), ['ab', 'cd']);
  assert.deepEqual(lines('  \n '), []);
  assert.deepEqual(lines('😀😀😀😀😀😀'), ['😀😀😀😀😀', '😀']);
});

test('a logo keeps its proportions, and only a drawing grows', () => {
  const [png, svg] = ['image/png', 'image/svg+xml'];
  assert.deepEqual(logoSize(512, 256, png), { width: 64, height: 32 });
  assert.deepEqual(logoSize(100, 400, png), { width: 16, height: 64 });
  assert.deepEqual(logoSize(40, 32, png), { width: 40, height: 32 });
  assert.deepEqual(logoSize(24, 12, svg), { width: 64, height: 32 });
  assert.deepEqual(logoSize(4_000, 10, svg), { width: 64, height: 1 });
});

test('a small drawing is a good logo, a small photo is not', () => {
  const [png, svg] = ['image/png', 'image/svg+xml'];
  assert.equal(logoTrouble(24, 24, svg), null);
  assert.equal(logoTrouble(24, 24, png), 'small');
  assert.equal(logoTrouble(32, 32, png), null);
  assert.equal(logoTrouble(4_097, 32, png), 'large');
  assert.equal(logoTrouble(4_097, 32, svg), 'large');
  assert.equal(logoTrouble(0, 24, svg), 'broken');
});

/** A picture whose file takes this long, as Chromium may need a second. */
const slow = (ms: number, sign: number) => () =>
  new Promise<Blob>((done) =>
    setTimeout(() => done(new Blob([Uint8Array.of(sign)])), ms)
  );
const wait = (ms: number) => new Promise((done) => setTimeout(done, ms));

test('a picture that takes longer than a click counts is ready before it', async () => {
  let file: ReadyFile | null = null;
  const began = Date.now();
  await new Promise<void>((done) => {
    makeReady(slow(1_500, 7), (made) => {
      file = made;
      done();
    });
    // Until then there is nothing to save, so Save is off.
    assert.equal(file, null);
  });
  assert.ok(Date.now() - began >= 1_500);
  // It is the file itself. A promise would be waited for after the click.
  assert.deepEqual(file, Uint8Array.of(7));
});

test('only the file of the last picture arrives', async () => {
  const files: ReadyFile[] = [];
  let starts = 0;
  const make = (ms: number, sign: number) =>
    makeReady(
      () => {
        starts++;
        return slow(ms, sign)();
      },
      (file) => files.push(file)
    );
  // This one is still being made when the next one is drawn.
  const first = make(300, 1);
  await wait(250);
  first();
  // Nobody rested here, so it is never made.
  make(0, 2)();
  make(0, 3);
  await wait(500);
  assert.deepEqual(files, [Uint8Array.of(3)]);
  assert.equal(starts, 2);
});

test('a picture that can not be made says so', async () => {
  const file = await new Promise<ReadyFile>((done) =>
    makeReady(() => Promise.reject(new Error('No picture')), done)
  );
  assert.equal(file, 'failed');
});

function source(
  bytes: number[],
  randomUUID?: () => string
): RandomCryptoSource {
  let at = 0;
  return {
    getRandomValues<T extends Uint8Array>(array: T) {
      for (let index = 0; index < array.length; index++)
        array[index] = bytes[at++ % bytes.length] ?? 0;
      return array;
    },
    randomUUID,
  };
}
const all = {
  includeLowercase: true,
  includeNumbers: true,
  includeSymbols: true,
  includeUppercase: true,
};

test('random values are what they are on the web', () => {
  const one = (options: object, bytes: number[]) =>
    generateRandomValues(
      { batchCount: 1, ...options } as Parameters<
        typeof generateRandomValues
      >[0],
      source(bytes)
    )[0]?.value;
  assert.equal(
    one(
      { mode: 'uuid' },
      [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15]
    ),
    '00010203-0405-4607-8809-0a0b0c0d0e0f'
  );
  assert.equal(one({ mode: 'id', length: 4 }, [0, 1, 62, 63]), 'AB_-');
  assert.equal(
    one({ mode: 'token', byteLength: 4, encoding: 'hex' }, [0, 15, 16, 255]),
    '000f10ff'
  );
  assert.equal(
    one(
      { mode: 'token', byteLength: 4, encoding: 'base64url', prefix: 'ttr_' },
      [255, 255, 255, 1]
    ),
    'ttr_____AQ'
  );
});

test('no sign is more likely than another', () => {
  assert.equal(
    generateRandomStringFromAlphabet(
      3,
      '0123456789',
      source([255, 250, 9, 0, 1])
    ),
    '901'
  );
});

test('a password has every chosen group, and none that look alike', () => {
  const [password] = generateRandomValues(
    {
      batchCount: 1,
      mode: 'password',
      length: 16,
      excludeAmbiguous: true,
      ...all,
    },
    source(Array.from({ length: 251 }, (_, index) => (index * 7) % 256))
  );
  const value = password?.value ?? '';
  assert.equal(value.length, 16);
  for (const group of [/[A-Z]/, /[a-z]/, /[0-9]/, /[^A-Za-z0-9]/])
    assert.match(value, group);
  assert.doesNotMatch(value, /[0Oo1Il|`'"]/);
});

test('with the real source, values differ', () => {
  const options = buildRandomGeneratorOptions({
    ...START,
    activeTab: 'passwords',
    batchCount: 20,
  });
  assert.ok(options);
  assert.equal(
    new Set(generateRandomValues(options).map(({ value }) => value)).size,
    20
  );
});

test('without any group of characters nothing is made', () => {
  const none = {
    includeLowercase: false,
    includeNumbers: false,
    includeSymbols: false,
    includeUppercase: false,
  };
  assert.equal(
    buildRandomGeneratorOptions({ ...START, activeTab: 'passwords', ...none }),
    null
  );
  assert.equal(clampNumber('', 8, 128), 8);
  assert.equal(clampNumber('999', 8, 128), 128);
});

test('a key for anybody does not begin like one of ours', () => {
  const options = buildRandomGeneratorOptions({
    ...START,
    activeTab: 'tokens',
    tokenFormat: 'api-key',
  });
  assert.ok(options);
  for (const { value } of generateRandomValues(options))
    assert.match(value, /^key_[\w-]{43}$/);
});

test('a password that is easy to guess is called weak', () => {
  const made = (more: Partial<typeof START>) => {
    const options = buildRandomGeneratorOptions({ ...START, ...more });
    assert.ok(options);
    return isWeak(generateRandomValues(options));
  };
  const passwords = { activeTab: 'passwords' } as const;
  const digits = {
    includeLowercase: false,
    includeSymbols: false,
    includeUppercase: false,
  };
  assert.equal(made(passwords), false);
  assert.equal(made({ ...passwords, passwordLength: 10 }), false);
  assert.equal(made({ ...passwords, passwordLength: 8 }), true);
  // Even with the usual length, digits alone are few.
  assert.equal(made({ ...passwords, ...digits, passwordLength: 16 }), true);
  assert.equal(made({ ...passwords, ...digits, passwordLength: 32 }), false);
  // The others are no passwords, however short.
  assert.equal(made({ idLength: 4 }), false);
  assert.equal(made({ activeTab: 'tokens', tokenByteLength: 8 }), false);
});

test('while Save waits for the file, both languages say why', () => {
  assert.equal(en['tools.qr.making'], 'Making the picture…');
  assert.equal(vi['tools.qr.making'], 'Đang tạo hình…');
});

test('both languages have the same words with the same gaps', () => {
  assert.deepEqual(Object.keys(vi), Object.keys(en));
  for (const [name, text] of Object.entries(en)) {
    assert.ok(name.startsWith('tools.'));
    const gaps = (words: string) => words.match(/\{\w+\}/g) ?? [];
    assert.deepEqual(gaps(vi[name as keyof typeof en]), gaps(text), name);
  }
});

test('a logo that takes long never replaces what was chosen after it', async () => {
  const slow = () => {
    let end = (_: string) => {};
    const read = new Promise<string>((done) => {
      end = done;
    });
    return { read: () => read, end };
  };
  const logos = makeNewest();
  const shown: string[] = [];
  const show = (logo: string) => void shown.push(logo);

  // The design was reset while A was still being read.
  const first = slow();
  const reset = logos.read(first.read, show);
  logos.forget();
  first.end('A');
  await reset;
  assert.deepEqual(shown, []);

  // B was chosen while A was still being read, and B was faster.
  const [a, b] = [slow(), slow()];
  const both = [logos.read(a.read, show), logos.read(b.read, show)];
  b.end('B');
  await both[1];
  a.end('A');
  await both[0];
  assert.deepEqual(shown, ['B']);

  // With nothing newer it is shown, however long it takes.
  const last = slow();
  const alone = logos.read(last.read, show);
  last.end('C');
  await alone;
  assert.deepEqual(shown, ['B', 'C']);
});
