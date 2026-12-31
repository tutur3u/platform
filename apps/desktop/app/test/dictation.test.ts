import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import test, { type TestContext } from 'node:test';
import { createMicrophone } from '../src/main/dictation/microphone.ts';
import { dictationTable } from '../src/main/dictation/table.ts';
import {
  downloadQuestion,
  removeQuestion,
  type SpeechQuestion,
} from '../src/main/dictation/words.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { PIECE_BYTES } from '../src/shared/dictation.ts';

const SECRET = 'made-up-secret-that-no-page-may-see-0000000';
const SMALL = { id: 'speech-small', name: 'Speech Small', bytes: 334_728_224 };
const LARGE = {
  id: 'speech-large',
  name: 'Speech Large',
  bytes: 1_404_711_296,
};
const sound = new Uint8Array(3_244).fill(7);

/** Lumen's engine as far as this part speaks with it, and the app around it. */
async function anApp(t: TestContext) {
  const heard: { asked: string; body: any }[] = [];
  const say = {
    supported: true,
    here: [SMALL.id] as string[],
    job: { state: 'idle' } as object,
    text: 'Order flour',
    no: new Map<string, { status: number; error: string }>(),
  };
  const server = createServer(async (request, response) => {
    let text = '';
    for await (const part of request) text += part;
    const asked = `${request.method} ${request.url}`;
    heard.push({ asked, body: text ? JSON.parse(text) : null });
    const no = say.no.get(asked);
    response.writeHead(no?.status ?? 200);
    const status = {
      ...{ supported: say.supported, unchecked: true, job: say.job },
      models: [SMALL, LARGE].map((one) => ({
        ...{ ...one, source: SECRET, license: SECRET },
        downloaded: say.here.includes(one.id),
      })),
    };
    const answer = asked.endsWith('/transcribe') ? { text: say.text } : status;
    response.end(JSON.stringify(no ? { error: no.error } : answer));
  });
  await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
  t.after(() => {
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const now = {
    ...{ clicked: true, isThere: true, inPlace: true, says: true },
    ...{ files: true, listens: true },
    during: () => {},
    asked: [] as [string, SpeechQuestion][],
    allowed: [] as Page[],
  };
  const ask = (what: string) => async (question: SpeechQuestion) => {
    now.asked.push([what, question]);
    now.during();
    return now.says;
  };
  const engine = {
    ...{ origin: `http://127.0.0.1:${port}`, secret: SECRET },
    ...{ contract: nativeContract, version: '0.7.0' },
  };
  const table = dictationTable({
    engine: () => engine,
    project: async () => '11111111-1111-4111-8111-111111111111',
    maySend: () => now.files,
    changed() {},
    askDownload: ask('download'),
    askRemove: ask('remove'),
    async mayListen() {
      now.during();
      return now.listens;
    },
    allow: (page) => void now.allowed.push(page),
  });
  const page: Page = { project: null, isCurrent: () => now.isThere };
  const own = createOwnCalls([table], () => true);
  const call = async (name: string, values: unknown = {}) => {
    const answer = await own(`dictation.${name}`, values, {
      ...{ view: 'apps', page },
      wasClicked: () => now.clicked,
      isInPlace: () => now.inPlace,
    });
    return answer.ok ? (answer.value as any) : answer.why;
  };
  const sent = () => heard.filter(({ asked }) => !asked.startsWith('GET '));
  return { call, now, page, say, sent, table };
}

test('a page gets names and sizes, and no address or place', async (t) => {
  const { call, say } = await anApp(t);
  const { value } = await call('state');
  assert.equal(value.model, SMALL.id);
  assert.deepEqual(value.models[0], {
    ...{ id: SMALL.id, name: SMALL.name },
    ...{ sizeBytes: SMALL.bytes, isHere: true },
  });
  assert.ok(!JSON.stringify(value).includes(SECRET));
  // The larger one makes fewer mistakes, so it writes as soon as it is here.
  say.here = [SMALL.id, LARGE.id];
  assert.equal((await call('state')).value.model, LARGE.id);
  say.supported = false;
  assert.equal((await call('state')).value.model, null);
});

test('everything but reading and writing down needs a press', async (t) => {
  const { call, now, sent, table } = await anApp(t);
  now.clicked = false;
  assert.deepEqual([...(table.afterClick ?? [])].sort(), [
    ...['dictation.cancel', 'dictation.download'],
    ...['dictation.open', 'dictation.remove'],
  ]);
  for (const name of ['cancel', 'open'])
    assert.equal(await call(name), 'failed');
  for (const name of ['download', 'remove'])
    assert.equal(await call(name, { model: SMALL.id }), 'failed');
  assert.deepEqual([sent(), now.asked, now.allowed], [[], [], []]);
});

test('a download asks first with name and size, and only for a model that is known', async (t) => {
  const { call, now, sent } = await anApp(t);
  const given = { model: LARGE.id };
  now.says = false;
  assert.deepEqual(await call('download', given), { code: 'cancelled' });
  assert.deepEqual(sent(), []);
  now.says = true;
  assert.ok('value' in (await call('download', given)));
  assert.equal(now.asked[1]?.[0], 'download');
  assert.equal(now.asked[1]?.[1].name, LARGE.name);
  assert.deepEqual(sent(), [
    {
      asked: 'POST /api/voice/local',
      body: { consent: true, model: LARGE.id },
    },
  ]);
  assert.deepEqual(await call('download', { model: 'other' }), {
    code: 'voice_local_missing',
  });
  for (const model of ['../x', 'http://x', '', 7, null])
    assert.deepEqual(await call('remove', { model }), {
      code: 'invalid_request',
    });
  assert.equal(now.asked.length, 2);
  const words = downloadQuestion({ name: 'A', sizeBytes: SMALL.bytes }, 'en');
  assert.match(words.detail, /335 MB/);
  // Return deletes nothing.
  assert.equal(
    removeQuestion({ name: 'A', sizeBytes: LARGE.bytes }, 'vi').defaultId,
    1
  );
});

test('the microphone opens only for a page that is still there, with a model and a yes of macOS', async (t) => {
  const { call, now, page, say } = await anApp(t);
  say.here = [];
  assert.deepEqual(await call('open'), { code: 'voice_local_missing' });
  say.here = [SMALL.id];
  now.listens = false;
  assert.deepEqual(await call('open'), { code: 'microphone_off' });
  now.listens = true;
  now.during = () => void (now.inPlace = false);
  assert.equal(await call('open'), 'failed');
  now.during = () => void (now.isThere = false);
  now.inPlace = true;
  assert.equal(await call('open'), 'failed');
  assert.deepEqual(now.allowed, []);
  now.during = () => {};
  now.isThere = true;
  assert.deepEqual(await call('open'), { value: null });
  assert.deepEqual(now.allowed, [page]);
});

test('sound goes to the model on this Mac, and a pause is no fault', async (t) => {
  const { call, now, say, sent } = await anApp(t);
  const asked = 'POST /api/voice/local/transcribe';
  now.clicked = false;
  assert.deepEqual(await call('write', { sound }), { value: 'Order flour' });
  assert.deepEqual(sent(), [
    {
      asked,
      body: {
        ...{ model: SMALL.id, style: 'smart', language: 'auto' },
        audio: Buffer.from(sound).toString('base64'),
      },
    },
  ]);
  say.no.set(asked, { status: 422, error: 'voice_no_speech' });
  assert.deepEqual(await call('write', { sound }), { value: '' });
  say.no.set(asked, { status: 502, error: 'voice_local_failed' });
  assert.deepEqual(await call('write', { sound }), {
    code: 'voice_local_failed',
  });
  // Half a minute is the most, and it fits.
  say.no.clear();
  const most = new Uint8Array(PIECE_BYTES);
  assert.deepEqual(await call('write', { sound: most }), {
    value: 'Order flour',
  });
  for (const bad of [
    new Uint8Array(44),
    new Uint8Array(PIECE_BYTES + 2),
    'text',
    [1, 2],
  ])
    assert.deepEqual(await call('write', { sound: bad }), {
      code: 'invalid_request',
    });
  now.files = false;
  assert.deepEqual(await call('write', { sound }), { code: 'failed' });
});

test('one yes opens the microphone once, soon, and for the page that asked', () => {
  let time = 1_000;
  let isThere = true;
  const page: Page = { project: null, isCurrent: () => isThere };
  const microphone = createMicrophone(() => time);
  assert.equal(microphone.take(), false);
  microphone.allow(page);
  assert.equal(microphone.isWanted(), true);
  assert.equal(microphone.take(), true);
  assert.equal(microphone.isOn(), true);
  assert.equal(microphone.take(), false);
  microphone.closed();
  assert.equal(microphone.isWanted(), false);
  microphone.allow(page);
  time += 5_001;
  assert.equal(microphone.take(), false);
  microphone.allow(page);
  isThere = false;
  assert.equal(microphone.take(), false);
  isThere = true;
  microphone.allow(page);
  microphone.refuse();
  assert.equal(microphone.take(), false);
});
