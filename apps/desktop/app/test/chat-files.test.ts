import assert from 'node:assert/strict';
import test, { type TestContext } from 'node:test';
import { readsOf } from '../src/shared/chat-files.ts';
import { setLocked } from '../src/main/lock/state.ts';
import {
  aChatApp,
  CLOUD,
  detail,
  FAR,
  NEAR,
  NOT_ALONE,
  SECRET,
  TURN,
  UNSURE,
} from './chat-help.ts';

const HASH = 'a'.repeat(64);
const bytes = (text: string) => new TextEncoder().encode(text);
const NOTE = { name: 'Seeds.csv', as: 'document', bytes: bytes('bean,4') };
const PHOTO = {
  name: 'Garden.png',
  as: `picture:${HASH}`,
  bytes: bytes('png'),
};
const PLAN = { name: 'Plan.pdf', as: 'pdf:3', bytes: bytes('pdf') };
const GOOGLE = { label: 'Google', place: 'cloud', uses: ['answer'] };

/** Answers as the engine does: a cloud model sees pictures and takes a PDF, and the one here only words. */
async function start(t: TestContext) {
  const app = await aChatApp(t);
  const kinds = new Map<string, string>();
  const now = {
    receivers: [] as object[],
    /** What a kept picture turned out to hold. */
    kept: 'text',
    originals: true,
  };
  app.say.goes = (url) => {
    const provider = url.searchParams.get('provider');
    const isCloud = provider === 'google';
    const names = url.searchParams.getAll('file');
    return {
      receivers: isCloud ? [GOOGLE] : now.receivers,
      files: names.map((name, at) => {
        const kind = name.startsWith('record:')
          ? (kinds.get(name) ?? 'document')
          : name.split(':')[0]!;
        if (!name.startsWith('record:'))
          kinds.set(`record:record-${at + 1}`, kind);
        return {
          picture: kind === 'picture',
          part:
            name.startsWith('record:') && kind === 'picture'
              ? now.kept
              : 'text',
          ...(kind === 'pdf' && { native: { kind, goes: isCloud } }),
        };
      }),
      ...(isCloud && {
        pictures: { provider, model: 'large', place: 'cloud', takes: ['pdf'] },
      }),
      ...(now.originals && {
        originals: Object.fromEntries(
          names
            .filter((name) => name.startsWith('record:'))
            .map((name) => [name.slice(7), `original-of-${name.slice(7)}`])
        ),
      }),
      reads: true,
      secret: SECRET.slice(0, 5),
    };
  };
  const saves = () =>
    app.heard.filter(
      ({ method, url }) => method === 'POST' && url === '/api/chat-files'
    );
  const bodyOf = () => JSON.parse(app.sent().at(-1)?.body ?? 'null');
  return { ...app, goes: now, saves, bodyOf };
}
const HERE = { who: [] as string[], reads: ['whole'] };
const AWAY = { who: ['cloud Google'], reads: ['whole'] };

test('files that stay here are kept and named with the question, and nobody is asked', async (t) => {
  const { ask, now, saves, bodyOf } = await start(t);
  const answer = await ask({ files: { ...HERE, list: [NOTE] } });
  assert.ok((answer?.value as { run?: string } | undefined)?.run);
  assert.equal(now.asked.length, 0);
  assert.deepEqual(JSON.parse(saves()[0]!.body), {
    name: NOTE.name,
    data: Buffer.from(NOTE.bytes).toString('base64'),
    locale: 'en',
  });
  const { page, pictures } = bodyOf();
  assert.deepEqual(page, { kind: 'files', ids: ['record-1'] });
  assert.deepEqual(pictures, { originals: { 'record-1': 'original-1' } });
});

test('nothing is kept before the person agreed that files leave this Mac', async (t) => {
  const { ask, now, saves, sent, bodyOf } = await start(t);
  const files = { ...AWAY, reads: ['whole', 'whole'], list: [PHOTO, PLAN] };
  now.button = 0;
  now.onAsk = async () => assert.equal(saves().length, 0);
  assert.deepEqual(await ask({ ...CLOUD, files }), { code: 'cancelled' });
  assert.equal(now.asked.length, 1);
  assert.match(now.asked[0]!.detail, /files go to Google.*kept in Records/);
  assert.deepEqual([saves(), sent()], [[], []]);
  now.button = 1;
  assert.ok((await ask({ ...CLOUD, files }))?.value);
  assert.deepEqual(bodyOf().pictures, {
    provider: 'google',
    model: 'large',
    place: 'cloud',
    whole: ['record-2'],
    originals: { 'record-1': 'original-1', 'record-2': 'original-2' },
  });
});

test('a yes for a question is no yes for files, but the other way round it is', async (t) => {
  const { ask, now } = await start(t);
  const files = { ...AWAY, list: [NOTE] };
  await ask(CLOUD);
  assert.equal(now.asked.length, 1);
  assert.doesNotMatch(now.asked[0]!.detail, /files/);
  await ask({ ...CLOUD, files });
  assert.equal(now.asked.length, 2);
  await ask({ ...CLOUD, files });
  assert.equal(now.asked.length, 2);

  const other = await start(t);
  await other.ask({ ...CLOUD, files });
  await other.ask(CLOUD);
  assert.equal(other.now.asked.length, 1);
});

test('a model here still asks when the files are read somewhere else', async (t) => {
  const { ask, now, goes, saves } = await start(t);
  goes.receivers = [{ label: 'Google', place: 'cloud', uses: ['search'] }];
  now.button = 0;
  const files = { ...AWAY, list: [NOTE] };
  assert.deepEqual(await ask({ files }), { code: 'cancelled' });
  assert.match(now.asked[0]!.message, /files\? They leave this Mac/);
  assert.match(now.asked[0]!.detail, /Google/);
  assert.equal(saves().length, 0);
});

test('nothing is kept or sent when the page said something else', async (t) => {
  const { ask, goes, saves, sent } = await start(t);
  const wrong = [
    { ...AWAY, list: [NOTE] },
    { ...HERE, reads: ['words'], list: [NOTE] },
    { ...HERE, reads: ['not'], list: [NOTE] },
  ];
  for (const files of wrong)
    assert.deepEqual(await ask({ files }), { code: 'files_changed' });
  goes.receivers = [{ label: 'Google', place: 'cloud', uses: ['reading'] }];
  assert.deepEqual(await ask({ files: { ...HERE, list: [NOTE] } }), {
    code: 'files_changed',
  });
  assert.deepEqual([saves(), sent()], [[], []]);
});

test('a kept file that holds nothing, or goes to somebody new, stops the question', async (t) => {
  const { ask, goes, saves, sent, say } = await start(t);
  const files = { ...HERE, reads: ['words'], list: [PHOTO] };
  goes.kept = 'name';
  assert.deepEqual(await ask({ files }), { code: 'file_unread' });
  goes.kept = 'text';
  // Somebody turns on a search in the cloud while the file is read.
  say.other.set('POST /api/chat-files', (to) => {
    goes.receivers = [{ label: 'Google', place: 'cloud', uses: ['search'] }];
    to.end(JSON.stringify({ original: { id: 'o', record: 'record-1' } }));
  });
  assert.deepEqual(await ask({ files }), { code: 'files_changed' });
  assert.equal(saves().length, 2);
  assert.deepEqual(sent(), []);
});

test('a file that could not be kept is no question that may have been sent', async (t) => {
  const { ask, say, sent } = await start(t);
  const files = { ...HERE, list: [NOTE] };
  say.other.set('POST /api/chat-files', (to) => {
    to.writeHead(400).end(JSON.stringify({ error: 'data_file_invalid' }));
  });
  assert.deepEqual(await ask({ files }), { code: 'data_file_invalid' });
  say.other.set('POST /api/chat-files', (to) => void to.destroy());
  assert.deepEqual(await ask({ files }), { code: 'offline' });
  assert.deepEqual(sent(), []);
});

test('wrong files reach nobody', async (t) => {
  const { ask, heard, question, now, call } = await start(t);
  const good = await question();
  heard.length = 0;
  const big = new Uint8Array(20 * 1024 * 1024 + 1);
  const lists: unknown[] = [
    [],
    Array(6).fill(NOTE),
    [{ ...NOTE, bytes: 'bean' }],
    [{ ...NOTE, bytes: new Uint8Array() }],
    [{ ...NOTE, bytes: big }],
    [{ ...NOTE, name: ' ' }],
    [{ ...NOTE, as: 'record:other' }],
    [{ ...NOTE, path: '/etc/hosts' }],
    [{ name: 'x', as: 'document' }],
  ];
  for (const list of lists) {
    now.clicks = 1;
    const reads = Array((list as unknown[]).length).fill('whole');
    const files = { ...HERE, reads, list };
    assert.deepEqual(await call('ask', { ...good, files }), {
      code: 'invalid_request',
    });
  }
  assert.deepEqual(await ask({ files: { ...HERE, reads: [], list: [NOTE] } }), {
    code: 'invalid_request',
  });
  assert.ok(!heard.some(({ method }) => method === 'POST'));
});

test('a question that is asked again takes its files along, and asks for a new receiver', async (t) => {
  const { ask, bodyOf, goes, now, say, call } = await start(t);
  const chat = detail();
  const page = {
    ...{ kind: 'files', total: 1, deleted: 0, narrowed: false, left: {} },
    records: [{ id: 'record-9', title: 'Garden.png', collectionId: 'library' }],
  };
  say.detail = {
    ...chat,
    turns: chat.turns.map((turn) => ({ ...turn, page })),
  };
  const shown = (await call('chat', { chat: chat.thread.id })) as any;
  assert.deepEqual(shown.value.turns[0].files, [
    { id: 'record-9', title: 'Garden.png' },
  ]);
  assert.ok((await ask({ ...CLOUD, replace: TURN }))?.value);
  assert.match(now.asked[0]!.detail, /files go to Google/);
  assert.deepEqual(bodyOf().page, { kind: 'files', ids: ['record-9'] });
  assert.equal(bodyOf().pictures.provider, 'google');
  assert.deepEqual(bodyOf().pictures.originals, {
    'record-9': 'original-of-record-9',
  });
  // Without the file behind the record only words go.
  goes.originals = false;
  assert.ok((await ask({ ...CLOUD, replace: TURN }))?.value);
  assert.deepEqual(bodyOf().pictures, { originals: {} });
});

test('only named fields come back about files, and nothing of a file goes to the engine for it', async (t) => {
  const { call, heard } = await start(t);
  const { value } = (await call('filesGo', {
    files: [`picture:${HASH}`],
    provider: 'google',
    model: 'large&x=1',
  })) as any;
  assert.deepEqual(Object.keys(value).sort(), [
    'files',
    'pictures',
    'receivers',
  ]);
  assert.deepEqual(value.receivers, [{ label: 'Google', place: 'cloud' }]);
  const last = new URL(
    heard.findLast(({ url }) => url.includes('/goes?'))!.url,
    'http://x'
  );
  assert.equal(last.searchParams.get('model'), 'large&x=1');
  assert.equal(readsOf(value, 0), 'whole');
});

test('the models of this Mac need no click, and others are left out', async (t) => {
  const { call, heard, say } = await start(t);
  say.installed.ollama = [
    { id: 'small', name: 'Small', sizeBytes: 5 },
    { id: 'nomic-embed-text' },
  ];
  say.installed.lmstudio = [{ id: 'mid' }];
  assert.deepEqual(await call('modelsHere'), {
    value: [
      {
        provider: 'ollama',
        label: 'Server',
        model: 'small',
        place: 'device',
        name: 'Small',
      },
    ],
  });
  assert.ok(!heard.some(({ url }) => url.startsWith('/api/models')));
  say.address.lmstudio = 'http://127.0.0.1:1234/v1';
  const { value } = (await call('modelsHere')) as any;
  assert.equal(value[1].place, 'unsure');
});

test('what a model takes is only said when it is known', async (t) => {
  const { call } = await start(t);
  const answer = await call('takes', {
    models: [
      { provider: 'google', model: 'large' },
      { provider: 'ollama', model: 'small' },
    ],
  });
  assert.deepEqual(answer, { value: [['picture', 'pdf'], []] });
});

for (const [what, link] of NOT_ALONE)
  test(`files count as leaving this Mac when ${what}`, async (t) => {
    const { ask, call, now, say, saves, sent } = await start(t);
    say.models.splice(1, 1, NEAR);
    say.address.lmstudio = 'http://127.0.0.1:1234/v1';
    say.link = link;
    const linked = { label: 'LM Studio', place: 'linked' };
    const files = { who: ['linked LM Studio'], reads: ['whole'], list: [NOTE] };
    const named = async (model: object) =>
      ((await call('filesGo', { files: ['document'], ...model })) as any).value
        .receivers;
    now.button = 0;
    assert.deepEqual(await named({ provider: 'lmstudio', model: 'mid' }), [
      linked,
    ]);
    // A page that said otherwise sends nothing.
    assert.deepEqual(
      await ask({ ...UNSURE, files: { ...HERE, list: [NOTE] } }),
      { code: 'files_changed' }
    );
    assert.deepEqual(await ask({ ...UNSURE, files }), { code: 'cancelled' });
    assert.match(
      now.asked[0]!.detail,
      /files go to LM Studio, maybe on another/
    );
    // The same when it only searches and the model is surely here.
    say.index = { provider: 'lmstudio', model: 'words' };
    assert.deepEqual(await named({ provider: 'ollama', model: 'small' }), [
      linked,
    ]);
    assert.deepEqual(await ask({ search: 'unsure', files }), {
      code: 'cancelled',
    });
    assert.match(
      now.asked[1]!.detail,
      /files go to LM Studio, maybe on another/
    );
    assert.deepEqual([saves(), sent()], [[], []]);
  });

test('files stay here with LM Studio when it surely works alone', async (t) => {
  const { ask, now, say } = await start(t);
  say.models.splice(1, 1, NEAR);
  say.address.lmstudio = 'http://127.0.0.1:1234/v1';
  say.link = 'off';
  const files = { ...HERE, list: [NOTE] };
  assert.ok((await ask({ ...UNSURE, place: 'device', files }))?.value);
  assert.equal(now.asked.length, 0);
});

test('a receiver that comes in between two files gets no further one', async (t) => {
  const { ask, goes, saves, sent, say } = await start(t);
  say.other.set('POST /api/chat-files', (to) => {
    goes.receivers = [{ label: 'Google', place: 'cloud', uses: ['reading'] }];
    to.end(JSON.stringify({ original: { id: 'o', record: 'record-1' } }));
  });
  const files = { ...HERE, reads: ['whole', 'whole'], list: [NOTE, NOTE] };
  assert.deepEqual(await ask({ files }), { code: 'files_changed' });
  assert.deepEqual([saves().length, sent()], [1, []]);
});

test('a question that is asked again never takes a file that came later', async (t) => {
  const { ask, heard, say, sent } = await start(t);
  const chat = detail();
  const page = { kind: 'files', records: [{ id: 'record-9', title: 'Plan' }] };
  say.detail = { ...chat, turns: chat.turns.map((one) => ({ ...one, page })) };
  const usual = say.goes;
  say.goes = (url) => {
    const found = usual(url) as { files: object[] };
    const files = found.files.map((file) => ({ ...file, changed: true }));
    return { ...found, files };
  };
  assert.deepEqual(await ask({ replace: TURN }), { code: 'file_replaced' });
  const { url } = heard.findLast((one) => one.url.includes('/goes?'))!;
  const turn = chat.turns.find(({ id }) => id === TURN)!;
  assert.equal(
    new URL(url, 'http://x').searchParams.get('asked'),
    String(turn.createdAt)
  );
  assert.deepEqual(sent(), []);
});

test('a yes for files counts for one address of another computer', async (t) => {
  const { ask, goes, now, say } = await start(t);
  goes.receivers = [{ label: 'Ollama', place: 'network', uses: ['reading'] }];
  const files = { who: ['network Ollama'], reads: ['whole'], list: [NOTE] };
  await ask({ files });
  await ask({ files });
  assert.equal(now.asked.length, 1);
  assert.match(now.asked[0]!.detail, /files go to Ollama on another computer/);
  say.address.ollama = FAR.replace('.7', '.8');
  await ask({ files });
  assert.equal(now.asked.length, 2);
});

test('locking the app while a file is kept stops the question', async (t) => {
  const { ask, say, sent } = await start(t);
  say.other.set('POST /api/chat-files', (to) => {
    setLocked(true);
    setLocked(false);
    to.end(JSON.stringify({ original: { id: 'o', record: 'record-1' } }));
  });
  const files = { ...HERE, list: [NOTE] };
  assert.deepEqual(await ask({ files }), { code: 'cancelled' });
  assert.deepEqual(sent(), []);
});

test('wrong values about files and models reach nobody', async (t) => {
  const { call, heard } = await start(t);
  // The first call of a page asks for its project.
  await call('chats');
  heard.length = 0;
  const wrong: [string, unknown][] = [
    ['modelsHere', { at: FAR }],
    ['filesGo', { files: [] }],
    ['filesGo', { files: ['record:bread'] }],
    ['filesGo', { files: ['document&provider=x'] }],
    ['filesGo', { files: Array(6).fill('document') }],
    ['takes', { models: [{ provider: '../x', model: 'y' }] }],
  ];
  for (const [name, values] of wrong)
    assert.deepEqual(await call(name, values), { code: 'invalid_request' });
  assert.deepEqual(heard, []);
});
