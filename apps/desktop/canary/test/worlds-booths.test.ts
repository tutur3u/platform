import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BOOTHS_URL,
  boothsTable,
  type Fetch,
  fetchBooths,
} from '../src/main/worlds/booths.ts';
import { type Booth, readBooths } from '../src/shared/worlds/booths.ts';

const PLACE = 'https://showcase.ieeai.net/edufest/';
/** Invented booths. Nobody and no school in them is real. */
const example = (number: number): Booth => {
  const id = `b${String(number).padStart(2, '0')}`;
  return {
    id,
    title: { vi: `Dự án thử ${number}`, en: `Example project ${number}` },
    description: { vi: 'Chỉ để thử.', en: 'Only for a test.' },
    school: 'Example school',
    level: 'THPT',
    presenter: 'Example person',
    province: 'Example place',
    sourceUrl: `${PLACE}?booth=${id}`,
    exhibit: {
      version: 1,
      levelEn: 'High school',
      provinceEn: 'Example place',
      subtitle: null,
      subject: { vi: 'Môn thử', en: 'Example subject' },
      poster: `${PLACE}posters/${id}.svg?v=0a1b2c`,
      posterEn: `${PLACE}posters/en/${id}-0a1b2c3d.pdf`,
      audio: `${PLACE}audio/${id}.m4a`,
    },
  };
};
const all = () => Array.from({ length: 55 }, (_, index) => example(index + 1));
const json = (value: unknown, more: ResponseInit = {}) =>
  new Response(JSON.stringify(value), {
    headers: { 'content-type': 'application/json' },
    ...more,
  });
const answers =
  (make: () => Response | Promise<Response>): Fetch =>
  async () =>
    make();

test('55 right booths are taken as they are', () => {
  assert.deepEqual(readBooths(all()), all());
  const { exhibit: _, ...plain } = example(1);
  assert.ok(readBooths([plain, ...all().slice(1)]));
  const school = '05-12-2026 - 07-12-2026, 0.95 0.97 0.98 0.99 0.91';
  assert.ok(readBooths([{ ...plain, school }, ...all().slice(1)]));
});

test('one wrong booth refuses the whole list', () => {
  const wrong: [string, (booth: Booth) => unknown][] = [
    ['another id', (booth) => ({ ...booth, id: 'b56' })],
    ['twice the same', () => example(2)],
    ['one more field', (booth) => ({ ...booth, votes: 3 })],
    ['a field less', ({ school: _, ...booth }) => booth],
    ['an empty text', (booth) => ({ ...booth, school: ' ' })],
    ['a long text', (booth) => ({ ...booth, school: 'a'.repeat(513) })],
    ['an e-mail', (booth) => ({ ...booth, presenter: 'a@example.com' })],
    ...[
      ...['0912 345 678', '+84 912 345 678', '(+84) 912 345 678'],
      ...['84 912 345 678', '(028) 3823 1234', '0912  345  678'],
    ].map((phone): [string, (booth: Booth) => unknown] => [
      `the phone number ${phone}`,
      (booth) => ({ ...booth, school: `Example ${phone}` }),
    ]),
    ['one language', (booth) => ({ ...booth, title: { en: 'Example' } })],
    ['not a booth', () => null],
    ...(
      [
        `${PLACE}?booth=b02`,
        'https://example.com/?booth=b01',
        'javascript:alert(1)',
      ] as const
    ).map((sourceUrl): [string, (booth: Booth) => unknown] => [
      `the address ${sourceUrl}`,
      (booth) => ({ ...booth, sourceUrl }),
    ]),
    ...(
      [
        ['poster', 'https://example.com/b01.svg'],
        ['poster', `${PLACE}posters/b02.svg`],
        ['poster', `${PLACE}posters/b01.svg/../../x`],
        ['posterEn', `${PLACE}posters/en/b01-x.pdf`],
        ['audio', 'data:audio/mp4,x'],
      ] as const
    ).map(([name, value]): [string, (booth: Booth) => unknown] => [
      `${name} ${value}`,
      (booth) => ({ ...booth, exhibit: { ...booth.exhibit, [name]: value } }),
    ]),
  ];
  for (const [name, change] of wrong)
    assert.equal(
      readBooths([change(example(1)), ...all().slice(1)]),
      null,
      name
    );
  assert.equal(readBooths(all().slice(1)), null);
  assert.equal(readBooths([...all(), example(1)]), null);
  assert.equal(readBooths({ length: 55 }), null);
});

test('long texts without a space are checked at once', () => {
  const long = 'a'.repeat(4_096);
  const description = { vi: long, en: long };
  const start = performance.now();
  assert.ok(readBooths(all().map((booth) => ({ ...booth, description }))));
  // The square of the length would take many times as long.
  const took = performance.now() - start;
  assert.ok(took < 250, `${took} ms`);
});

test('it asks one address, without a cookie and without following another', async () => {
  const seen: [string, RequestInit][] = [];
  const answer = await fetchBooths(async (address, options) => {
    seen.push([address, options]);
    return json({ revision: 1, booths: all() });
  });
  assert.deepEqual(answer, { state: 'published', booths: all() });
  assert.equal(seen.length, 1);
  const [address, options] = seen[0] as [string, RequestInit];
  assert.equal(address, BOOTHS_URL);
  assert.equal(address, 'https://tuturuuu.com/api/v1/worlds/edufest/booths');
  const { signal, ...rest } = options;
  assert.ok(signal instanceof AbortSignal);
  assert.deepEqual(rest, {
    method: 'GET',
    headers: { accept: 'application/json' },
    cache: 'no-store',
    credentials: 'omit',
    redirect: 'error',
  });
});

test('what it says when there is no list', async () => {
  const cases: [string, Fetch, string][] = [
    ['nothing published', answers(() => json({}, { status: 404 })), 'none'],
    [
      'no internet',
      () => Promise.reject(new TypeError('net::ERR_INTERNET_DISCONNECTED')),
      'offline',
    ],
    [
      'the connection ends in the middle',
      answers(
        () =>
          new Response(
            new ReadableStream({
              pull: (stream) => stream.error(new Error('net::ERR_FAILED')),
            }),
            { headers: { 'content-type': 'application/json' } }
          )
      ),
      'offline',
    ],
    ['the server fails', answers(() => json({}, { status: 503 })), 'failed'],
    [
      'a page instead of a list',
      answers(
        () => new Response('<p>', { headers: { 'content-type': 'text/html' } })
      ),
      'failed',
    ],
    [
      'a broken list',
      answers(
        () =>
          new Response('{"revision":1,', {
            headers: { 'content-type': 'application/json' },
          })
      ),
      'failed',
    ],
    [
      'no text at all',
      answers(
        () =>
          new Response(new Uint8Array([0xff, 0xfe, 0xff]), {
            headers: { 'content-type': 'application/json' },
          })
      ),
      'failed',
    ],
    ['null', answers(() => json(null)), 'failed'],
    [
      'no revision',
      answers(() => json({ revision: 0, booths: all() })),
      'failed',
    ],
    [
      'half a hall',
      answers(() => json({ revision: 1, booths: all().slice(1) })),
      'failed',
    ],
  ];
  for (const [name, fetch, state] of cases)
    assert.deepEqual(await fetchBooths(fetch), { state }, name);
});

test('it stops reading what never ends', async () => {
  let [sent, isStopped] = [0, false];
  const endless = new ReadableStream({
    pull(stream) {
      sent += 1;
      stream.enqueue(new Uint8Array(64 * 1_024).fill(0x20));
    },
    cancel() {
      isStopped = true;
    },
  });
  const answer = await fetchBooths(
    answers(
      () =>
        new Response(endless, {
          headers: { 'content-type': 'application/json' },
        })
    )
  );
  assert.deepEqual(answer, { state: 'failed' });
  assert.ok(isStopped);
  assert.ok(sent < 20, `${sent} pieces`);
});

test('it ends by itself when the answer stops halfway, or never comes', async () => {
  let isStopped = false;
  const halfway = new ReadableStream({
    start: (stream) =>
      stream.enqueue(new TextEncoder().encode('{"revision":1,')),
    cancel() {
      isStopped = true;
    },
  });
  const headers = { 'content-type': 'application/json' };
  const half = answers(() => new Response(halfway, { headers }));
  assert.deepEqual(await fetchBooths(half, 20), { state: 'offline' });
  assert.ok(isStopped);
  const never: Fetch = () => new Promise(() => {});
  assert.deepEqual(await fetchBooths(never, 20), { state: 'offline' });
});

test('a page that asks without end asks the server only now and then', async () => {
  let [asked, now] = [0, 1_000];
  let finish = (_: Response) => {};
  const table = boothsTable(
    () => {
      asked += 1;
      return new Promise((resolve) => {
        finish = resolve;
      });
    },
    () => now
  );
  assert.deepEqual(table.names, ['worlds.booths']);
  const page = { project: null, isCurrent: () => true };
  // Whatever the page gives along goes nowhere.
  const ask = () =>
    table.run('worlds.booths', { address: 'x' }, () => true, page);
  const both = [ask(), ask()];
  now += 60_000;
  const third = ask();
  assert.equal(asked, 1);
  finish(json({}, { status: 404 }));
  const none = { ok: true, value: { state: 'none' } };
  assert.deepEqual(await Promise.all([...both, third]), [none, none, none]);
  assert.deepEqual(await ask(), none);
  assert.equal(asked, 1);
  now += 2_000;
  const later = ask();
  assert.equal(asked, 2);
  finish(json({ revision: 2, booths: all() }));
  assert.deepEqual(await later, {
    ok: true,
    value: { state: 'published', booths: all() },
  });
});
