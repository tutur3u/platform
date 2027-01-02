import assert from 'node:assert/strict';
import { existsSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import test from 'node:test';
import { KeptDownloads } from '../src/main/local-models/kept-downloads.ts';
import { deleteQuestion, yesQuestion } from '../src/main/local-models/words.ts';
import { aLocalApp, CLOUD, SECRET, SMALL } from './local-models-help.ts';

const done = { value: null };
const reader = (place: string, provider = 'openai') => ({
  ...{ provider, label: 'OpenAI', model: 'large', place },
});

test('a page gets what it shows, and no address, place or other app', async (t) => {
  const { call, say, sent } = await aLocalApp(t);
  say.loaded = ['small:latest'];
  const { value } = await call('state');
  assert.deepEqual(
    value.services.map(({ id, state }: any) => [id, state]),
    [
      ['ollama', 'running'],
      ['lmstudio', 'missing'],
    ]
  );
  assert.deepEqual(value.services[0].models, [
    { id: 'small:latest', sizeBytes: 5_000_000_000, isOn: true },
  ]);
  assert.deepEqual(value.background, {
    running: false,
    ai: false,
    waits: false,
    held: null,
  });
  const text = JSON.stringify(value);
  for (const word of [SECRET, 'http', 'localhost', 'apps', 'digest'])
    assert.ok(!text.includes(word), word);
  assert.deepEqual(sent(), []);
});

test('reading needs Settings in front, and everything else a click', async (t) => {
  const { call, now, sent, table } = await aLocalApp(t);
  now.clicked = false;
  assert.ok('value' in (await call('state')));
  for (const name of table.afterClick ?? [])
    assert.equal(
      await call(name.slice('localModels.'.length), SMALL),
      'failed'
    );
  assert.equal(table.afterClick?.length, table.names.length - 2);
  Object.assign(now, { clicked: true, behind: true });
  assert.equal(await call('state'), 'failed');
  assert.equal(await call('jobs'), 'failed');
  assert.equal(await call('delete', SMALL), 'failed');
  assert.deepEqual([sent(), now.deletions], [[], []]);
});

test('no other field, service, name or path passes', async (t) => {
  const { call, heard, now } = await aLocalApp(t);
  const bad = { code: 'invalid_request' };
  for (const value of [
    ...[{}, { ...SMALL, path: '/x' }, { ...SMALL, baseURL: 'http://x' }],
    ...[
      { ...SMALL, service: 'openai' },
      { ...SMALL, service: '../keys' },
    ],
    ...['../a', 'a/../b', '/a', 'a b', 'big:cloud', 'x-cloud', '', 'a\n'].map(
      (model) => ({ ...SMALL, model })
    ),
    ...[7, null, ['small:latest']].map((model) => ({ ...SMALL, model })),
  ])
    for (const name of ['delete', 'download', 'load', 'forget', 'pause'])
      assert.deepEqual(await call(name, value), bad, JSON.stringify(value));
  assert.deepEqual(await call('start', { service: 'x' }), bad);
  assert.deepEqual(
    await call('assign', { job: 'generate', chosen: null }),
    bad
  );
  assert.deepEqual(
    await call('background', { part: 'autonomy', on: true }),
    bad
  );
  assert.deepEqual([heard, now.deletions], [[], []]);
});

test('a model is deleted once, after the question of the app', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  now.chosen = { provider: 'ollama', model: 'small:latest' };
  assert.deepEqual(await call('delete', SMALL), done);
  assert.deepEqual(now.deletions, [
    {
      ...{ name: 'small:latest', model: 'small:latest', service: 'Ollama' },
      ...{ sizeBytes: 5_000_000_000, isUsed: true },
    },
  ]);
  const body = { provider: 'ollama', model: 'small:latest', consent: true };
  const asked = 'POST /api/local-ai/delete';
  assert.deepEqual(sent(), [{ asked, body }]);
  assert.equal(now.changes, 1);
  // What the engine refused was not done, and what it did not answer may be.
  say.no.set(asked, { status: 409, error: 'local_job_busy' });
  assert.deepEqual(await call('delete', SMALL), { code: 'local_job_busy' });
  say.no.set(asked, { status: 502, error: 'local_runtime_unavailable' });
  assert.deepEqual(await call('delete', SMALL), { code: 'unknown' });
});

test('a model in memory is not deleted, also when it was loaded meanwhile', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  const loaded = { code: 'local_model_loaded' };
  say.loaded = ['small:latest'];
  assert.deepEqual(await call('delete', SMALL), loaded);
  assert.equal(now.deletions.length, 0);
  say.loaded = [];
  now.during = () => void (say.loaded = ['small:latest']);
  assert.deepEqual(await call('delete', SMALL), loaded);
  assert.equal(now.deletions.length, 1);
  assert.deepEqual(sent(), []);
});

test('nothing is deleted after a no, elsewhere, or once something changed', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  now.says = false;
  assert.deepEqual(await call('delete', SMALL), { code: 'cancelled' });
  now.says = true;
  now.files = false;
  assert.deepEqual(await call('delete', SMALL), { code: 'failed' });
  now.files = true;
  const { engine } = now;
  now.during = () => void (now.engine = { ...engine! });
  assert.deepEqual(await call('delete', SMALL), { code: 'offline' });
  now.engine = engine;
  now.during = () => void (now.isThere = false);
  assert.equal(await call('delete', SMALL), 'failed');
  now.isThere = true;
  now.during = () => {};
  const before = now.deletions.length;
  const gone = { ...SMALL, model: 'gone:latest' };
  assert.deepEqual(await call('delete', gone), {
    code: 'local_model_not_found',
  });
  const studio = { service: 'lmstudio', model: 'small' };
  for (const name of ['delete', 'pause'])
    assert.deepEqual(await call(name, studio), {
      code: 'local_settings_unsupported',
    });
  say.jobs = { ollama: { state: 'working', progress: { completed: 0 } } };
  assert.deepEqual(await call('delete', SMALL), { code: 'local_job_busy' });
  say.jobs = {};
  for (const baseURL of [
    'http://192.168.1.5:11434',
    'http://localhost.example.com',
    'not an address',
  ]) {
    say.ollama.baseURL = baseURL;
    for (const name of ['delete', 'load', 'unload'])
      assert.deepEqual(await call(name, SMALL), {
        code: 'local_loopback_required',
      });
  }
  assert.equal(now.deletions.length, before);
  assert.deepEqual(sent(), []);
});

test('a download changes no default, waits when paused and is kept over a restart', async (t) => {
  const { call, file, say, sent } = await aLocalApp(t);
  const pick = { service: 'ollama', model: 'big:4b' };
  assert.deepEqual(await call('download', pick), done);
  const path = 'POST /api/local-ai/runtime/ollama';
  assert.deepEqual(sent(), [
    {
      asked: path,
      body: {
        ...{ action: 'pull', model: 'big:4b', purpose: 'ask' },
        ...{ consent: true, use: false },
      },
    },
  ]);
  const progress = {
    ...{ completed: 40, total: 100, phase: 'downloading' },
    ...{ model: 'big:4b', secondsLeft: 9.4, server: SECRET },
  };
  say.jobs = { ollama: { state: 'working', progress } };
  const under = {
    ...{ ...pick, completed: 40, total: 100, state: 'working' },
    ...{ phase: 'downloading', secondsLeft: 9 },
  };
  assert.deepEqual(await call('jobs'), {
    value: { downloads: [under], loads: [], busy: ['ollama'] },
  });
  assert.deepEqual(await call('pause', pick), done);
  assert.equal(sent().at(-1)?.asked, 'DELETE /api/local-ai/jobs/ollama');
  say.jobs = { ollama: { state: 'cancelled' } };
  const paused = { ...pick, completed: 40, total: 100, state: 'paused' };
  const { value } = await call('jobs');
  assert.deepEqual(value.downloads, [paused]);
  assert.equal(statSync(file).mode & 0o777, 0o600);
  // The engine knows nothing of it after a restart, and nothing goes on alone.
  const count = sent().length;
  assert.deepEqual(new KeptDownloads(file).work({}).downloads, [paused]);
  assert.equal(sent().length, count);
  say.installed.push('big:4b');
  assert.deepEqual((await call('state')).value.downloads, []);
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), []);
});

test('pausing one model stops no other one', async (t) => {
  const { call, say, sent } = await aLocalApp(t);
  const progress = { completed: 1, phase: 'downloading', model: 'other:1b' };
  say.jobs = { ollama: { state: 'working', progress } };
  assert.deepEqual(await call('pause', SMALL), done);
  assert.deepEqual(await call('forget', SMALL), {
    code: 'local_model_not_found',
  });
  assert.deepEqual(sent(), []);
});

test('a failed download says why, and one that the engine refused is not kept', async (t) => {
  const { call, say } = await aLocalApp(t);
  const path = 'POST /api/local-ai/runtime/ollama';
  say.no.set(path, { status: 409, error: 'local_job_busy' });
  assert.deepEqual(await call('download', SMALL), { code: 'local_job_busy' });
  assert.deepEqual((await call('jobs')).value.downloads, []);
  say.no.clear();
  await call('download', { ...SMALL, model: 'big:4b' });
  for (const [error, code] of [
    ['local_disk', 'local_disk'],
    [SECRET, 'failed'],
  ]) {
    say.jobs = { ollama: { state: 'failed', error } };
    const [one] = (await call('jobs')).value.downloads;
    assert.deepEqual([one.state, one.code], ['failed', code]);
  }
});

test('a damaged list of downloads is an empty one', (t) => {
  return aLocalApp(t).then(({ file }) => {
    assert.equal(existsSync(file), false);
    for (const text of ['{', '[{"service":"x"}]', '[{"model":"../a"}]']) {
      writeFileSync(file, text);
      assert.deepEqual(new KeptDownloads(file).work({}).downloads, []);
    }
  });
});

test('a model is turned on without becoming a default, and a failure stays at it', async (t) => {
  const { call, say, sent } = await aLocalApp(t);
  assert.deepEqual(await call('load', SMALL), done);
  assert.deepEqual(sent()[0]?.body, {
    ...{ action: 'load', model: 'small:latest', purpose: 'ask' },
  });
  say.jobs = { ollama: { state: 'failed', error: 'local_guard' } };
  assert.deepEqual((await call('jobs')).value.loads, [
    { ...SMALL, state: 'failed', code: 'local_guard' },
  ]);
  assert.deepEqual(await call('unload', SMALL), done);
  assert.deepEqual(sent().at(-1), {
    asked: 'POST /api/local-ai/unload',
    body: { provider: 'ollama', model: 'small:latest' },
  });
});

test('a job takes only a model of the list, and its two settings change', async (t) => {
  const { call, say, sent } = await aLocalApp(t);
  const made = { provider: 'openai', model: 'made up' };
  assert.deepEqual(await call('assign', { job: 'ask', chosen: made }), {
    code: 'model_gone',
  });
  say.off = true;
  assert.deepEqual(await call('assign', { job: 'ask', chosen: CLOUD }), {
    code: 'turned_off',
  });
  say.off = false;
  assert.deepEqual(sent(), []);
  assert.deepEqual(
    await call('assign', { job: 'connect', chosen: CLOUD }),
    done
  );
  assert.deepEqual(
    await call('assign', { job: 'suggest', chosen: null }),
    done
  );
  assert.deepEqual(
    sent().map(({ body }) => body.values),
    [
      {
        ...{ 'default.connect.provider': 'openai' },
        'default.connect.model': 'large',
      },
      { 'default.suggest.provider': null, 'default.suggest.model': null },
    ]
  );
});

test('a model elsewhere works by itself only after the yes to exactly that one', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  const on = { part: 'ai', on: true };
  assert.deepEqual(await call('background', on), { code: 'no_model' });
  say.mind.ai.models.other = reader('cloud');
  now.says = false;
  assert.deepEqual(await call('background', on), { code: 'cancelled' });
  assert.deepEqual(now.yes, [
    {
      models: [{ model: 'large', service: 'OpenAI' }],
      daily: 10,
    },
  ]);
  assert.deepEqual(sent(), []);
  now.says = true;
  assert.deepEqual(await call('background', on), done);
  const terms = { aiChats: false, aiDaily: 10, aiDailyUsd: null };
  const readers = [{ provider: 'openai', model: 'large', place: 'cloud' }];
  assert.deepEqual(sent(), [
    {
      asked: 'PUT /api/mind/settings',
      body: { ai: true, seen: { readers, ...terms } },
    },
  ]);
});

test('LM Studio works by itself only while it has no link, and no yes changes that', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  const on = { part: 'ai', on: true };
  say.mind.ai.models.other = reader('device', 'lmstudio');
  assert.deepEqual(await call('background', on), done);
  assert.equal(sent().length, 1);
  for (const [link, code] of [
    ['on', 'local_link_on'],
    ['unknown', 'local_link_unknown'],
    ['later', 'local_link_unknown'],
    [undefined, 'local_link_unknown'],
  ]) {
    say.link = link;
    for (const place of ['device', 'network']) {
      say.mind.ai.models.other = reader(place, 'lmstudio');
      assert.deepEqual(await call('background', on), { code });
    }
    // Also where it does only a part of the work.
    say.mind.ai.models.other = reader('device', 'ollama');
    say.mind.ai.models.links = reader('device', 'lmstudio');
    assert.deepEqual(await call('background', on), { code });
    say.mind.ai.models.links = null;
  }
  assert.deepEqual([sent().length, now.yes], [1, []]);
});

test('Settings says why nothing goes to LM Studio once its link is on', async (t) => {
  const { call, say } = await aLocalApp(t);
  const held = async () => (await call('state')).value.background.held;
  say.link = 'on';
  say.mind.ai.models.other = reader('device', 'lmstudio');
  assert.equal(await held(), null);
  Object.assign(say.mind.settings, { running: true, ai: true });
  assert.equal(await held(), 'local_link_on');
  say.link = undefined;
  assert.equal(await held(), 'local_link_unknown');
  say.link = 'off';
  assert.equal(await held(), null);
  say.link = 'on';
  say.mind.ai.models.other = reader('device', 'ollama');
  assert.equal(await held(), null);
});

test('turning it off asks nothing, and a paused engine is told nothing', async (t) => {
  const { call, now, say, sent } = await aLocalApp(t);
  for (const part of ['ai', 'running'])
    assert.deepEqual(await call('background', { part, on: false }), done);
  assert.deepEqual(
    sent().map(({ body }) => body),
    [{ ai: false }, { running: false }]
  );
  say.isPaused = true;
  assert.deepEqual(await call('background', { part: 'running', on: true }), {
    code: 'paused',
  });
  assert.equal(sent().length, 2);
  assert.equal(now.yes.length, 0);
});

test('both questions answer no to the Return key, in both languages', () => {
  for (const language of ['en', 'vi'] as const) {
    const model = { name: 'Small', model: 'small:4b', service: 'Ollama' };
    const about = { ...model, sizeBytes: 5e9, isUsed: true };
    const removal = deleteQuestion(about, language);
    assert.match(removal.message, /Small/);
    assert.match(removal.detail, /^Ollama · small:4b · 5\sGB\n/);
    const unknown = { ...about, sizeBytes: undefined };
    assert.match(
      deleteQuestion(unknown, language).detail,
      /^Ollama · small:4b · (size unknown|không rõ dung lượng)\n/
    );
    const models = [{ model: 'large', service: 'OpenAI' }];
    const yes = yesQuestion({ models, daily: 10 }, language);
    assert.match(yes.detail, /OpenAI · large[^]*10/);
    for (const { defaultId, cancelId } of [removal, yes])
      assert.deepEqual([defaultId, cancelId], [1, 1]);
  }
});
