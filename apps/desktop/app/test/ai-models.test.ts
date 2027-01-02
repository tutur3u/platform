import assert from 'node:assert/strict';
import test from 'node:test';
import { removalQuestion } from '../src/main/ai-models/words.ts';
import { keyPage } from '../src/main/key-window/key-page.ts';
import {
  aModelsApp,
  CLOUD,
  FIRST,
  KEY,
  LOCAL,
  PROJECT,
  SECOND,
  SECRET,
} from './ai-models-help.ts';

const ADD = { provider: 'openai', label: 'Shop' };
const ONE = { provider: 'openai', id: SECOND.id };
const cloud = { ...CLOUD, label: 'OpenAI', place: 'cloud' };
const local = { ...LOCAL, label: 'Ollama', place: 'device' };

test('a page gets names and states, and nothing else of the engine', async (t) => {
  const { call, heard } = await aModelsApp(t);
  const answer = await call('models.state');
  const { value } = answer;
  assert.deepEqual(Object.keys(value).sort(), [
    ...['background', 'chat', 'isOff', 'isPaused', 'jobs', 'keys'],
    ...['models', 'more', 'providers'],
  ]);
  assert.deepEqual(value.providers[0], {
    ...{ provider: 'openai', label: 'OpenAI', active: 'default' },
    refused: false,
    keys: [
      { id: 'default', label: '', state: 'saved' },
      { id: SECOND.id, label: 'Bakery', state: 'saved' },
    ],
  });
  // An empty place for a first key is no key, and no other service is named.
  assert.deepEqual(
    value.providers.map(({ provider, keys, active }: any) => [
      ...[provider, keys.length, active],
    ]),
    [
      ['openai', 2, 'default'],
      ['anthropic', 0, null],
      ['google', 0, null],
      ['tuturuuu-ai', 0, null],
    ]
  );
  assert.equal(value.keys, 'keychain');
  const text = JSON.stringify(answer);
  assert.ok(!text.includes(SECRET) && !text.includes('openai.'));
  for (const { url, project } of heard)
    assert.equal(project, PROJECT, `${url} goes to one library`);
});

test('the page hears that the app has paused the work of Lumen’s own', async (t) => {
  const { call, say } = await aModelsApp(t);
  const read = async () => (await call('models.state')).value.isPaused;
  assert.equal(await read(), false);
  say.meta = { background: true };
  assert.equal(await read(), false);
  say.meta = { background: false };
  assert.equal(await read(), true);
  // Not to be read is not the same as not paused.
  say.meta = { background: 'no' };
  assert.deepEqual(await call('models.state'), { code: 'failed' });
});

test('a key that is gone, refused or not deleted for sure is said to be so', async (t) => {
  const { call, say } = await aModelsApp(t);
  const read = async () => (await call('models.state')).value.providers[0];
  say.openai.slots = [
    { ...FIRST, pending: true },
    { ...SECOND, set: false },
  ];
  const { active, keys } = await read();
  assert.equal(active, null);
  assert.deepEqual(
    keys.map(({ state }: any) => state),
    ['removing', 'gone']
  );
  say.openai.slots = [FIRST];
  say.openai.access = 'denied';
  assert.equal((await read()).refused, true);
  say.slots = 'damaged';
  assert.equal((await call('models.state')).value.providers, null);
});

test('a model whose place nobody knows is not said to be on this Mac', async (t) => {
  const { call, say } = await aModelsApp(t);
  const near = { provider: 'lmstudio', label: 'LM Studio', model: 'mid' };
  say.models = [{ ...near, place: 'device', sizeBytes: 1 }];
  say.usual.suggest = { ...near, place: 'device' };
  const read = async () => {
    const { models, jobs } = (await call('models.state')).value;
    return [models[0].place, jobs.suggest.place];
  };
  assert.deepEqual(await read(), ['device', 'device']);
  for (const link of ['on', 'unknown', undefined]) {
    say.link = link;
    assert.deepEqual(await read(), ['unsure', 'unsure'], String(link));
  }
});

/** The three cases of the review. In none does work without a question move. */
for (const [name, usual, ai] of [
  ['a model on this Mac so far', { ask: local, suggest: local }, true],
  ['no model so far', {}, true],
  ['an earlier yes to the same service', { ask: cloud, connect: cloud }, true],
] as const)
  test(`a cloud model for Chat changes nothing in Lumen: ${name}`, async (t) => {
    const { call, changesSent, now, say } = await aModelsApp(t);
    Object.assign(say.usual, usual);
    say.ai = ai;
    const before = (await call('models.state')).value;
    assert.deepEqual(await call('models.choose', { chosen: CLOUD }), {
      value: null,
    });
    assert.deepEqual(now.chosen, CLOUD);
    assert.equal(now.changes, 1);
    const after = (await call('models.state')).value;
    assert.deepEqual(after.jobs, before.jobs);
    assert.deepEqual({ ...after, chat: null }, before);
    assert.deepEqual(changesSent(), []);
  });

test('only a model of the list can be chosen, and it is kept or not', async (t) => {
  const { call, now, say } = await aModelsApp(t);
  const choose = (chosen: unknown) => call('models.choose', { chosen });
  // The same name at another service is another model.
  const other = { provider: 'anthropic', model: 'small' };
  assert.deepEqual(await choose(other), { code: 'model_gone' });
  for (const wrong of [
    { ...CLOUD, place: 'device' },
    { provider: 'OpenAI!', model: 'large' },
    'large',
    undefined,
  ])
    assert.deepEqual(await choose(wrong), { code: 'invalid_request' });
  assert.equal(now.chosen, null);
  await choose(LOCAL);
  now.canKeep = false;
  assert.deepEqual(await choose(CLOUD), { code: 'not_kept' });
  assert.deepEqual(now.chosen, LOCAL);
  now.canKeep = true;
  say.ask = 'off';
  assert.deepEqual(await choose(CLOUD), { code: 'turned_off' });
  assert.deepEqual(await choose(null), { value: null });
  assert.equal(now.chosen, null);
});

test('AI that is off is turned on without any model', async (t) => {
  const { call, changesSent, say } = await aModelsApp(t);
  assert.deepEqual(await call('models.turnOn'), { value: null });
  assert.deepEqual(changesSent(), []);
  say.ask = 'off';
  assert.equal((await call('models.state')).value.isOff, true);
  assert.deepEqual(await call('models.turnOn'), { value: null });
  assert.deepEqual(
    changesSent().map(({ method, url, body }) => [
      ...[method, url, JSON.parse(body)],
    ]),
    [
      [
        ...['PUT', '/api/settings'],
        {
          values: { 'default.ask.provider': null, 'default.ask.model': null },
        },
      ],
    ]
  );
});

test('a key goes from its window to the engine, and to nobody else', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  const answer = await call('keys.add', ADD);
  assert.deepEqual(answer, { value: { id: '89abcdef' } });
  assert.deepEqual(now.windows, [{ service: 'OpenAI', works: false }]);
  const [sent, ...rest] = changesSent();
  assert.deepEqual(rest, []);
  assert.equal(sent?.url, '/api/keys/openai/slots');
  assert.deepEqual(JSON.parse(sent?.body ?? ''), { label: 'Shop', value: KEY });
  assert.ok(now.looks >= 3);
  assert.equal(now.changes, 1);
});

test('a new key takes the place of the old one only after it was saved', async (t) => {
  const { call, changesSent, now, say } = await aModelsApp(t);
  const replace = { ...ADD, id: SECOND.id };
  const sent = () => changesSent().map(({ method, url }) => [method, url]);
  const slots = '/api/keys/openai/slots';
  // The window was closed, or the engine said no: the old key stays as it is.
  now.typed = null;
  assert.deepEqual(await call('keys.replace', replace), { code: 'cancelled' });
  assert.deepEqual(sent(), []);
  now.typed = { key: KEY };
  const path = `POST ${slots}`;
  say.other.set(path, { status: 409, body: { error: 'key_not_saved' } });
  assert.deepEqual(await call('keys.replace', replace), {
    code: 'key_not_saved',
  });
  assert.deepEqual(sent(), [['POST', slots]]);
  say.other.delete(path);
  say.openai.active = SECOND.id;
  say.during = (asked) => {
    if (asked === `DELETE ${slots}/${SECOND.id}`) say.openai.slots = [FIRST];
  };
  assert.deepEqual(await call('keys.replace', replace), {
    value: { id: '89abcdef', isUsed: true, removed: true },
  });
  const all = changesSent();
  assert.deepEqual(
    all.slice(1).map(({ method, url }) => [method, url]),
    [
      ['POST', slots],
      ['PUT', '/api/keys/openai/active'],
      ['DELETE', `${slots}/${SECOND.id}`],
    ]
  );
  assert.deepEqual(JSON.parse(all[2]?.body ?? ''), { slot: '89abcdef' });
  // The window may go now, and nothing asked for a removal.
  await now.until;
  assert.deepEqual(now.removals, []);
});

test('the list of keys is kept as names, and shown before the engine is there', async (t) => {
  const { call, kept, now } = await aModelsApp(t);
  await call('models.local');
  assert.equal(kept.length, 1);
  assert.match(JSON.stringify(kept), /Bakery/);
  assert.ok(!JSON.stringify(kept).includes(SECRET));
  now.engine = null;
  assert.deepEqual(await call('models.local'), { value: { waiting: true } });
  assert.equal(now.starts, 0);
  // Without the engine nothing about a key can be done.
  assert.deepEqual(await call('keys.add', ADD), { code: 'offline' });
  assert.deepEqual(now.windows, []);
});

test('a page can’t hand in a key, and gets none', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  for (const more of [{ value: KEY }, { key: KEY }])
    for (const name of [
      ...['keys.add', 'keys.replace', 'keys.rename'],
      ...['keys.use', 'keys.remove'],
    ])
      assert.deepEqual(await call(name, { ...ADD, ...ONE, ...more }), {
        code: 'invalid_request',
      });
  for (const provider of ['ollama', 'own-web-1', '../openai', 'OPENAI'])
    assert.deepEqual(await call('keys.add', { ...ADD, provider }), {
      code: 'invalid_request',
    });
  for (const label of ['', '  ', 'a\nb', 'a\u202eb', 'x'.repeat(41)])
    assert.deepEqual(await call('keys.add', { ...ADD, label }), {
      code: 'invalid_request',
    });
  assert.deepEqual([now.windows, changesSent()], [[], []]);
});

test('nothing about keys happens without a click', async (t) => {
  const { call, changesSent, now, table } = await aModelsApp(t);
  now.clicked = false;
  const free = ['models.local', 'models.state'];
  for (const name of table.names.filter((one) => !free.includes(one)))
    assert.equal(await call(name, ADD), 'failed', name);
  assert.deepEqual([now.windows, now.removals, changesSent()], [[], [], []]);
  assert.deepEqual(table.asks, [
    ...['keys.add', 'keys.replace', 'keys.remove', 'keys.check'],
  ]);
});

test('no window opens unless the key would go into the keychain', async (t) => {
  const { call, changesSent, now, say } = await aModelsApp(t);
  for (const place of ['file', null] as const) {
    now.places = [place];
    now.looks = 0;
    assert.deepEqual(await call('keys.add', ADD), { code: 'keys_refused' });
  }
  now.places = ['keychain'];
  // The engine itself says that it uses a file.
  say.store = 'file';
  assert.equal((await call('models.state')).value.keys, 'file');
  assert.deepEqual(await call('keys.add', ADD), { code: 'keys_refused' });
  assert.deepEqual([now.windows, changesSent()], [[], []]);
});

test('without a keychain of macOS no key is asked for, sent or removed', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  const code = 'keychain_missing';
  now.keychains = [false];
  assert.deepEqual(await call('keys.add', ADD), { code });
  const old = { provider: 'openai', id: 'default' };
  assert.deepEqual(await call('keys.replace', { ...ADD, ...old }), { code });
  assert.deepEqual(await call('keys.remove', old), { code });
  assert.deepEqual([now.windows, now.removals, changesSent()], [[], [], []]);
  // It went away while somebody was typing or reading the question.
  now.keychains = [true, false];
  assert.deepEqual(await call('keys.add', ADD), { code });
  now.keychains = [true, false];
  assert.deepEqual(await call('keys.remove', old), { code });
  assert.deepEqual([now.windows.length, now.removals.length], [1, 1]);
  assert.deepEqual(changesSent(), []);
});

test('no answer about the keychain is not called a missing one', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  const code = 'keychain_unclear';
  now.keychains = [null];
  assert.deepEqual(await call('keys.add', ADD), { code });
  const old = { provider: 'openai', id: 'default' };
  assert.deepEqual(await call('keys.remove', old), { code });
  assert.deepEqual([now.windows, now.removals, changesSent()], [[], [], []]);
});

test('what may be sent is asked after macOS has told of the keychain', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  // The yes ends while macOS looks for the keychain a second time.
  let asked = 0;
  Object.defineProperty(now, 'keychains', {
    get() {
      asked += 1;
      // The stand-in reads the list twice for each question.
      if (asked === 4) now.filesForKey = false;
      return [true];
    },
  });
  assert.deepEqual(await call('keys.add', ADD), { code: 'app_unconfirmed' });
  assert.equal(asked, 4);
  assert.deepEqual(changesSent(), []);
});

test('a key counts as removed only if the keychain has it no more', async (t) => {
  const { call, changesSent, now, say } = await aModelsApp(t);
  say.during = (asked) => {
    if (asked.startsWith('DELETE ')) say.openai.slots = [FIRST];
  };
  now.isGone = false;
  const id = SECOND.id;
  const left = { value: { removed: false } };
  const old = { provider: 'openai', id };
  const replaced = {
    value: { id: '89abcdef', isUsed: true, removed: false },
  };
  assert.deepEqual(await call('keys.remove', old), left);
  say.openai.slots = [FIRST, SECOND];
  assert.deepEqual(await call('keys.replace', { ...ADD, ...old }), replaced);
  assert.deepEqual(now.watched, [`openai ${id}`, `openai ${id}`]);

  // The keychain went away after the new key was saved: the old one stays.
  say.openai.slots = [FIRST, SECOND];
  now.isGone = true;
  const before = changesSent().length;
  for (const last of [false, null]) {
    now.keychains = [true, true, last];
    assert.deepEqual(await call('keys.replace', { ...ADD, ...old }), replaced);
  }
  const sent = changesSent().slice(before);
  assert.ok(sent.every(({ method }) => method !== 'DELETE'));
  assert.equal(sent.filter(({ method }) => method === 'POST').length, 2);

  // A key in a file is in no keychain.
  now.places = ['file'];
  now.isGone = false;
  assert.deepEqual(await call('keys.remove', old), {
    value: { removed: true },
  });
  assert.equal(now.watched.length, 2);
});

test('the place is looked at again right before the key goes, and after it', async (t) => {
  for (const second of ['file', null] as const) {
    const { call, changesSent, now } = await aModelsApp(t);
    now.places = ['keychain', second];
    assert.deepEqual(await call('keys.add', ADD), {
      code: 'key_place_changed',
    });
    assert.equal(now.windows.length, 1);
    assert.deepEqual(changesSent(), []);
  }
  for (const third of ['file', null] as const) {
    const { call, changesSent, now } = await aModelsApp(t);
    now.places = ['keychain', 'keychain', third];
    assert.deepEqual(await call('keys.add', ADD), {
      code: 'key_maybe_in_file',
    });
    assert.equal(changesSent().length, 1);
    assert.equal(now.changes, 1);
  }
});

test('a key is let go after a no, a lock, a restart or an unclear app', async (t) => {
  const cases: [string, (now: any) => void, unknown][] = [
    ['closed', (now) => (now.typed = null), { code: 'cancelled' }],
    ['gone', (now) => (now.during = () => (now.isThere = false)), 'failed'],
    [
      ...([
        'restart',
        (now: any) => {
          now.during = () => {
            now.engine = { ...now.engine, secret: 'another' };
          };
        },
      ] as const),
      { code: 'offline' },
    ],
    ['files', (now) => (now.files = false), { code: 'app_unconfirmed' }],
    [
      'unclear',
      (now) => (now.filesForKey = false),
      { code: 'app_unconfirmed' },
    ],
  ];
  for (const [name, prepare, expected] of cases) {
    const { call, changesSent, now } = await aModelsApp(t);
    prepare(now);
    assert.deepEqual(await call('keys.add', ADD), expected, name);
    assert.deepEqual(changesSent(), [], name);
  }
});

test('locked and open again before it was sent, a key is gone', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  let looked = 0;
  Object.defineProperty(now, 'filesForKey', {
    get() {
      looked += 1;
      now.turn += 1;
      return true;
    },
  });
  assert.deepEqual(await call('keys.add', ADD), { code: 'cancelled' });
  assert.equal(looked, 1);
  assert.deepEqual(changesSent(), []);
});

test('only the engine’s own no says that no key was saved', async (t) => {
  const path = 'POST /api/keys/openai/slots';
  for (const [reply, code] of [
    [{ status: 409, body: { error: 'key_not_saved' } }, 'key_not_saved'],
    [
      { status: 400, body: { error: 'invalid_key_label' } },
      'invalid_key_label',
    ],
    // A code that nobody here knows is not shown.
    [{ status: 400, body: { error: 'about_harbour' } }, 'failed'],
    [{ status: 500, body: { error: 'internal_error' } }, 'unknown'],
    [{ body: { id: 'not one of ours' } }, 'unknown'],
  ] as const) {
    const { call, now, say } = await aModelsApp(t);
    say.other.set(path, reply);
    assert.deepEqual(await call('keys.add', ADD), { code });
    assert.equal(now.changes, code === 'unknown' ? 1 : 0, code);
  }
});

test('the window says when background work goes on with the new key', async (t) => {
  const { call, now, say } = await aModelsApp(t);
  const works = async () => {
    await call('keys.add', ADD);
    const question = now.windows.at(-1);
    return question && 'works' in question ? question.works : null;
  };
  say.openai.active = null;
  say.usual.ask = cloud;
  say.ai = true;
  assert.equal(await works(), true);
  // The yes was taken back, or never given.
  say.first = [{ provider: 'openai', model: 'large', place: 'cloud' }];
  assert.equal(await works(), false);
  say.first = [];
  say.ai = false;
  assert.equal(await works(), false);
  say.ai = true;
  say.usual.ask = local;
  assert.equal(await works(), false);
  say.usual.ask = cloud;
  // Another key is used already, so nothing waited.
  say.openai.active = 'default';
  assert.equal(await works(), false);
  const page = (language: 'en' | 'vi', works: boolean) =>
    keyPage({ service: '<OpenAI>', works }, true, language, {
      look: { '--background': '#fff' },
      isDark: false,
    });
  assert.match(page('en', true), /may also use this key for background work/);
  assert.doesNotMatch(page('en', false), /background work/);
  assert.match(page('vi', true), /cho việc chạy nền/);
  assert.ok(!page('en', true).includes('<OpenAI>'));
  assert.ok(!page('en', true).includes('id="remove"'));
  // The list of keys behind the window says this already.
  assert.doesNotMatch(page('en', true) + page('vi', true), /Keychain/);
  // Before anything is typed, with or without the sentence about background work.
  for (const works of [false, true]) {
    for (const words of [
      'requests can cost money.',
      'another program running under your Mac account could read it.',
      'Use a key with a low spending limit:',
    ])
      assert.ok(page('en', works).split('<input')[0]?.includes(words), words);
    for (const words of [
      'có thể tốn tiền.',
      'một chương trình khác chạy dưới tài khoản Mac của bạn có thể đọc được khóa.',
      'Hãy dùng khóa có hạn mức chi tiêu thấp:',
    ])
      assert.ok(page('vi', works).split('<input')[0]?.includes(words), words);
  }
});

test('a key is used, renamed and removed by its id, one at a time', async (t) => {
  const { call, changesSent, now, say } = await aModelsApp(t);
  const last = () => {
    const { method, url, body } = changesSent().at(-1) ?? assert.fail();
    return [method, url, body && JSON.parse(body)];
  };
  assert.deepEqual(await call('keys.use', ONE), { value: null });
  assert.deepEqual(last(), [
    ...['PUT', '/api/keys/openai/active'],
    { slot: SECOND.id },
  ]);
  const path = `/api/keys/openai/slots/${SECOND.id}`;
  await call('keys.rename', { ...ONE, label: 'Oven' });
  assert.deepEqual(last(), ['PUT', path, { label: 'Oven' }]);
  // The first key has no name to change.
  const first = { provider: 'openai', id: 'default' };
  assert.deepEqual(await call('keys.rename', { ...first, label: 'Oven' }), {
    code: 'invalid_request',
  });
  const before = changesSent().length;
  now.says = false;
  assert.deepEqual(await call('keys.remove', ONE), { code: 'cancelled' });
  assert.equal(changesSent().length, before);
  now.says = true;
  assert.deepEqual(await call('keys.remove', ONE), {
    value: { removed: false },
  });
  assert.deepEqual(last(), ['DELETE', path, '']);
  say.during = (asked) => {
    if (asked.startsWith('DELETE ')) say.openai.slots = [FIRST];
  };
  assert.deepEqual(await call('keys.remove', ONE), {
    value: { removed: true },
  });
  assert.deepEqual(now.removals.at(-1), {
    ...{ service: 'OpenAI', label: 'Bakery', isUsed: false },
    others: ['', 'Bakery'],
  });
  // Gone meanwhile, so nobody is asked about it.
  const asked = now.removals.length;
  assert.deepEqual(await call('keys.remove', ONE), {
    code: 'key_slot_changed',
  });
  assert.equal(now.removals.length, asked);
});

test('a key that isn’t there is not put in use', async (t) => {
  const { call, changesSent, say } = await aModelsApp(t);
  say.openai.slots = [FIRST, { ...SECOND, set: false }];
  assert.deepEqual(await call('keys.use', ONE), { code: 'key_not_set' });
  assert.deepEqual(changesSent(), []);
});

test('an app that saves no keys changes none either', async (t) => {
  const { call, changesSent, now } = await aModelsApp(t);
  now.hasKeys = false;
  assert.equal((await call('models.state')).value.keys, 'never');
  for (const [name, values] of [
    ['keys.add', ADD],
    ['keys.use', ONE],
    ['keys.rename', { ...ONE, label: 'Oven' }],
    ['keys.remove', ONE],
  ] as const)
    assert.deepEqual(await call(name, values), { code: 'keys_never' }, name);
  assert.deepEqual([now.windows, now.removals, changesSent()], [[], [], []]);
});

test('only opening the page starts Lumen, and another version gets nothing', async (t) => {
  const { call, heard, now } = await aModelsApp(t);
  const { engine } = now;
  now.engine = null;
  assert.deepEqual(await call('models.choose', { chosen: null }), {
    code: 'offline',
  });
  assert.equal(now.starts, 0);
  assert.deepEqual(await call('models.state'), { code: 'offline' });
  assert.equal(now.starts, 1);
  now.engine = engine && { ...engine, contract: {} };
  assert.deepEqual(await call('models.state'), { code: 'other_version' });
  assert.deepEqual(heard, []);
});

test('the question before a key goes says what it does, and Return says no', () => {
  const used = {
    ...{ service: 'OpenAI', label: 'Bakery', isUsed: true },
    others: ['Bakery', '', 'Khóa 1'],
  };
  const en = removalQuestion(used, 'en');
  assert.match(en.detail, /every Lumen project that uses it/);
  assert.match(en.message, /Remove this OpenAI key\?/);
  assert.match(en.detail, /“Bakery”[\s\S]*can’t be used until/);
  assert.deepEqual([en.defaultId, en.cancelId], [1, 1]);
  const vi = removalQuestion({ ...used, isUsed: false, label: '' }, 'vi');
  assert.match(vi.message, /Gỡ khóa OpenAI/);
  assert.match(vi.detail, /Khóa 2/);
  assert.match(vi.detail, /mọi dự án Lumen dùng khóa đó/);
  assert.doesNotMatch(vi.detail, /chưa dùng được/);
});

test('passive model metadata never discovers providers or opens a key', async (t) => {
  const { call, heard, now } = await aModelsApp(t);
  now.clicked = false;
  const { value } = await call('models.local');
  assert.equal(value.discoveryPending, true);
  assert.deepEqual(value.models, []);
  assert.equal(value.providers[0].keys[0].state, 'saved');
  // Discovery only while Settings is in front.
  now.behind = true;
  assert.equal(await call('models.state'), 'failed');
  assert.deepEqual(heard.map(({ url }) => url).sort(), [
    '/api/keys',
    '/api/meta',
    '/api/mind/status',
    '/api/settings',
  ]);
  assert.deepEqual(now.windows, []);
  assert.equal(now.starts, 0);
});

test('Models checks by itself, also after a choice has used up the click', async (t) => {
  const { call, now } = await aModelsApp(t);
  now.clicked = false;
  assert.ok((await call('models.state')).value.models.length > 0);
  now.clicked = true;
  assert.deepEqual(await call('models.choose', { chosen: LOCAL }), {
    value: null,
  });
  now.clicked = false;
  assert.deepEqual((await call('models.state')).value.chat, LOCAL);
  assert.equal(await call('models.choose', { chosen: null }), 'failed');
  assert.deepEqual(now.chosen, LOCAL);
});

test('even a deliberate check skips discovery when AI is off', async (t) => {
  const { call, heard, say } = await aModelsApp(t);
  say.ask = 'off';
  assert.equal((await call('models.state')).value.isOff, true);
  assert.ok(!heard.some(({ url }) => url === '/api/models/choices'));
});

test('adding a first key while off does not discover providers', async (t) => {
  const { call, heard, now, say } = await aModelsApp(t);
  say.ask = 'off';
  say.openai.active = null;
  assert.deepEqual(await call('keys.add', ADD), { code: 'turned_off' });
  assert.ok(!heard.some(({ url }) => url === '/api/models/choices'));
  assert.deepEqual(now.windows, []);
});
