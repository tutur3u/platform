import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import { existsSync, mkdirSync, readdirSync, readFileSync } from 'node:fs';
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from 'node:http';
import type { AddressInfo } from 'node:net';
import { basename, dirname, join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import Database from 'better-sqlite3-multiple-ciphers';
import {
  ownPort,
  type Session,
  startEngine,
  surroundings,
} from '../src/main/lumen/engine.ts';
import { isUnused } from '../src/main/takeover/databases.ts';
import { REAL_ENGINE, until } from './lumen-help.ts';
import { aHome, aTakeover, pictureOf, valueIn } from './takeover-help.ts';

/**
 * Programs of the separate Lumen, one for each version, with ":" between them.
 * Each lies in a folder that is named after its version.
 */
const OLD_ENGINES = (process.env.LUMEN_OLD_ENGINES ?? REAL_ENGINE ?? '')
  .split(':')
  .filter(Boolean);
const withReal = {
  skip: REAL_ENGINE ? false : 'LUMEN_ENGINE names no program',
  timeout: 300_000,
};
const QUESTION = 'How much rice is in stock?';

async function ask(
  { origin, secret }: Session,
  path: string,
  {
    body,
    project,
    method = body ? 'POST' : 'GET',
  }: { body?: object; project?: string; method?: string } = {}
): Promise<Buffer> {
  const response = await fetch(`${origin}/api/${path}`, {
    method,
    headers: {
      'x-lumen-token': secret,
      'content-type': 'application/json',
      ...(project && { 'x-lumen-project': project }),
    },
    ...(body && { body: JSON.stringify(body) }),
  });
  const bytes = Buffer.from(await response.arrayBuffer());
  assert.ok(response.ok, `${path}: ${response.status} ${bytes}`);
  return bytes;
}
const statusOf = async ({ origin, secret }: Session, path: string) =>
  (
    await fetch(`${origin}/api/${path}`, {
      headers: { 'x-lumen-token': secret },
    })
  ).status;
const answerOf = async (...given: Parameters<typeof ask>): Promise<any> =>
  JSON.parse((await ask(...given)).toString());

/** Starts any version as its own app does, without the keychain. */
async function useOld<T>(
  folder: string,
  program: string,
  work: (session: Session) => Promise<T>
): Promise<T> {
  const data = join(folder, 'data');
  for (const path of [folder, data, join(folder, 'tmp')])
    mkdirSync(path, { recursive: true, mode: 0o700 });
  const port = await ownPort(folder);
  const engine = spawn(program, ['start', '--port', `${port}`, '--no-open'], {
    cwd: '/',
    detached: true,
    // Said here too: only a guardian could tell the engine in another way.
    env: {
      ...surroundings({ folder, keychain: false }),
      PATH: '/usr/bin:/bin:/usr/sbin:/sbin',
      LUMEN_HOME: data,
      LUMEN_KEYCHAIN: 'off',
    },
    stdio: 'ignore',
  });
  const gone = once(engine, 'exit');
  const isOpen = () => {
    try {
      const text = readFileSync(join(data, 'lumen.pid'), 'utf8');
      return JSON.parse(text).pid === engine.pid;
    } catch {
      return false;
    }
  };
  try {
    assert.ok(await until(isOpen, 120_000), 'The old Lumen did not start');
    const secret = readFileSync(join(data, 'session-token'), 'utf8').trim();
    return await work({ origin: `http://127.0.0.1:${port}`, secret });
  } finally {
    const end = (signal: NodeJS.Signals) => {
      try {
        process.kill(-(engine.pid ?? 0), signal);
      } catch {
        // Gone already.
      }
    };
    end('SIGTERM');
    const late = setTimeout(end, 10_000, 'SIGKILL');
    await gone;
    clearTimeout(late);
  }
}

/** This app's own way. */
async function useHere<T>(
  folder: string,
  work: (session: Session) => Promise<T>
): Promise<T> {
  const program = REAL_ENGINE ?? '';
  const engine = await startEngine({ folder, program, keychain: false });
  try {
    return await work(await engine.ready);
  } finally {
    await engine.stop();
  }
}

interface Made {
  lists: { id: string; project?: string }[];
  /** A project in Lumen's bin, and one that was erased from there. */
  bin: { id: string; list: string };
  erased: string;
}

/**
 * Two projects with records and files, and one chat with an answer. Two more
 * projects were deleted.
 */
async function fill(session: Session): Promise<Made> {
  // Without types, and only here: the check of the signed app uses it too.
  const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
  const { addRecord, answersFromIt } = await import(path);
  const { list } = await addRecord(session);
  assert.ok(list);
  const { passed, code } = await answersFromIt(session);
  assert.ok(passed, `The chat has no answer: ${code}`);

  const { id: project, workspaceId } = await answerOf(session, 'workspaces', {
    body: { name: 'Nhà bếp', project: 'Bếp ăn' },
  });
  const other = await answerOf(session, 'collections', {
    project,
    body: {
      name: 'Việc cần làm',
      fields: [{ key: 'title', label: 'Title', type: 'text' }],
    },
  });
  const lists = [{ id: list as string }, { id: other.id as string, project }];
  for (const { id, project } of lists) {
    for (const title of ['Gọi cho Mai', 'Tide table 🌊'])
      await ask(session, `collections/${id}/records`, {
        project,
        body: { data: { title } },
      });
    for (const [name, text] of [
      ['Ghi chú.txt', `Mua gạo cho ${id}`],
      ['prices.csv', `item,price\nrice,${id.length}\n`],
    ] as const)
      await ask(session, 'data/raw', {
        project,
        body: {
          collectionId: id,
          source: 'file',
          name,
          value: Buffer.from(text).toString('base64'),
        },
      });
  }
  const deleted = async (name: string) => {
    const { id } = await answerOf(session, 'workspaces', {
      body: { workspaceId, name },
    });
    const { list } = await addRecord(session, id);
    assert.ok(list, name);
    await ask(session, `workspaces/${id}/delete`, { body: { name } });
    return { id: id as string, list: list as string };
  };
  const bin = await deleted('Kho cũ');
  const { id: erased } = await deleted('Bản nháp');
  await ask(session, `deleted-projects/${erased}`, { method: 'DELETE' });
  return { lists, bin, erased };
}

/** What a person finds, in words that all versions share. */
async function look(session: Session, { lists }: Made) {
  const { workspaces } = await answerOf(session, 'workspaces');
  const found: unknown[] = [
    workspaces.map((one: any) => [
      one.name,
      one.projects.map(({ id, name }: any) => [id, name]),
    ]),
  ];
  const bin = await answerOf(session, 'deleted-projects');
  found.push(bin.projects.map(({ id, name }: any) => [id, name]));
  for (const { id, project } of lists) {
    const { records } = await answerOf(session, `collections/${id}/records`, {
      project,
    });
    found.push(records.map((one: any) => [one.id, one.data]));
    const { items } = await answerOf(session, `data/raw?collection=${id}`, {
      project,
    });
    for (const item of items) {
      const bytes = await ask(session, `data/raw/${item.id}/download`, {
        project,
      });
      const sum = createHash('sha256').update(bytes).digest('hex');
      const { text } = await answerOf(session, `data/raw/${item.id}`, {
        project,
      });
      found.push([item.id, item.title, sum, text]);
    }
  }
  const chats = JSON.stringify(await answerOf(session, 'chat'));
  for (const id of new Set(
    chats.match(/[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}/g)
  )) {
    const chat = await answerOf(session, `chat/${id}`).catch(() => null);
    if (!chat) continue;
    for (const { question, answer } of chat.turns)
      found.push([id, question, answer]);
  }
  return found;
}

const INDEX = { provider: 'google', model: 'gemini-embedding-001' };

/** As if a person had chosen this model on the internet for the search. */
function agreeToSend(folder: string): void {
  const db = new Database(join(folder, 'lumen.db'));
  const set = db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)');
  set.run('setting.embeddings.provider', INDEX.provider);
  set.run('setting.embeddings.model', INDEX.model);
  const agreed = JSON.stringify({ ...INDEX, at: Date.now() });
  set.run('setting.embeddings.cloud', agreed);
  db.close();
}

/** What the search uses, for the first project and the other. */
async function searchOf(session: Session, { lists }: Made) {
  const found: unknown[] = [];
  for (const { project } of lists) {
    const now = await answerOf(session, 'embeddings/status', { project });
    found.push([now.provider, now.state]);
  }
  return found;
}

for (const program of OLD_ENGINES)
  test(
    `real engine: data of Lumen opens here, and there again (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const made = await useOld(old, program, fill);
      const first = await useOld(old, program, (session) =>
        look(session, made)
      );
      // Nothing of the test itself is missing from the comparison.
      const said = JSON.stringify(first);
      for (const word of [
        ...['Bếp ăn', 'Gọi cho Mai', 'Ghi chú.txt', QUESTION],
        ...['Kho cũ', made.bin.id],
      ])
        assert.ok(said.includes(word), word);
      assert.ok(!said.includes(made.erased));
      const parts = ['', join('projects', made.lists[1]?.project ?? '')];
      for (const part of parts) agreeToSend(join(old, 'data', part));
      const before = pictureOf(join(old, 'data'));

      const { takeover, run, folder } = aTakeover(home);
      // This app's Lumen was opened once, and nothing was put into it. Its page
      // sends these by itself, the last two after a look at Chat.
      await useHere(folder, async (session) => {
        const body = { locale: 'vi' };
        await ask(session, 'mind/settings', { method: 'PUT', body });
        const { id } = await answerOf(session, 'chat/open', {
          body: { resume: false, last: null, blank: null },
        });
        await ask(session, `chat/${id}/draft`, { method: 'DELETE' });
      });
      assert.equal(isUnused(join(folder, 'data/lumen.db')), true);

      // A disk that is full leaves everything as it was.
      const full = aTakeover(home, { free: 0 });
      assert.equal(await full.run(), 'full');
      assert.deepEqual(pictureOf(join(old, 'data')), before);

      assert.equal(await run(), null);
      // Before Lumen opens, which ends this too where no key is.
      const agreed =
        "SELECT count(*) FROM meta WHERE key = 'setting.embeddings.cloud'";
      for (const part of parts) {
        assert.equal(valueIn(join(old, 'data', part), agreed), 1);
        assert.equal(valueIn(join(folder, 'data', part), agreed), 0);
      }
      const here = await useHere(folder, (session) => look(session, made));
      assert.deepEqual(here, first);
      const search = await useHere(folder, (session) =>
        searchOf(session, made)
      );
      const off = ['off', 'off'];
      assert.deepEqual(search, [off, off]);
      const told = takeover.opened()?.detail ?? '';
      assert.match(told, /projects 2, records \d+/);
      assert.match(told, /came along: 1\. They stay here for 30 days/);
      // A version may keep something under a name that the copy doesn't know yet.
      assert.doesNotMatch(told, /doesn’t know|missing/);
      const paused =
        "SELECT value FROM meta WHERE key = 'setting.mind.running'";
      for (const part of parts)
        assert.equal(valueIn(join(folder, 'data', part), paused), 'false');
      assert.deepEqual(pictureOf(join(old, 'data')), before);

      // The way back: what is new here is not there, and the rest is.
      await useHere(folder, async (session) => {
        await ask(session, `collections/${made.lists[0]?.id}/records`, {
          body: { data: { title: 'Only here' } },
        });
        // A project in the bin can be restored here too, with what is in it.
        const { id: project, list } = made.bin;
        await ask(session, `deleted-projects/${project}/restore`, { body: {} });
        const { records } = await answerOf(
          session,
          `collections/${list}/records`,
          { project }
        );
        assert.equal(records.length, 1);
      });
      assert.ok(!existsSync(join(folder, 'data/projects', made.erased)));
      assert.deepEqual(pictureOf(join(old, 'data')), before);
      const there = await useOld(old, program, (session) =>
        look(session, made)
      );
      assert.deepEqual(there, first);
    }
  );

for (const program of OLD_ENGINES)
  test(
    `real engine: a project that was deleted long ago is still in the bin of the copy (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const { bin } = await useOld(old, program, fill);
      const db = new Database(join(old, 'data/lumen.db'));
      const key = 'setting.projects.deleted';
      const read = db.prepare('SELECT value FROM meta WHERE key = ?').pluck();
      const projects = JSON.parse(read.get(key) as string);
      assert.deepEqual(
        projects.map(({ id }: any) => id),
        [bin.id]
      );
      projects[0].deletedAt -= 40 * 86_400_000;
      db.prepare('UPDATE meta SET value = ? WHERE key = ?').run(
        JSON.stringify(projects),
        key
      );
      db.close();
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      // Lumen erases what has waited long enough at a start, without a sign.
      await useHere(folder, () => sleep(5_000));
      await useHere(folder, async (session) => {
        const { projects } = await answerOf(session, 'deleted-projects');
        assert.deepEqual(
          projects.map(({ id }: any) => id),
          [bin.id]
        );
        const path = `deleted-projects/${bin.id}/restore`;
        await ask(session, path, { body: {} });
        const { records } = await answerOf(
          session,
          `collections/${bin.list}/records`,
          { project: bin.id }
        );
        assert.equal(records.length, 1);
      });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

for (const program of OLD_ENGINES)
  test(
    `real engine: a project that nobody has opened can be opened in the copy (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord } = await import(path);
      const ids = await useOld(old, program, async (session) => {
        assert.ok((await addRecord(session)).list);
        const made: string[] = [];
        for (const name of ['Open me', 'Delete me', 'In the bin']) {
          const body = { name, project: name };
          const { id } = await answerOf(session, 'workspaces', { body });
          made.push(id);
        }
        const body = { name: 'In the bin' };
        await ask(session, `workspaces/${made[2]}/delete`, { body });
        return made;
      });
      const projects = join(old, 'data/projects');
      for (const id of ids)
        assert.deepEqual(readdirSync(join(projects, id)), [], id);
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      await useHere(folder, () => sleep(5_000));
      await useHere(folder, async (session) => {
        const [first, second, third] = ids as [string, string, string];
        const { projects } = await answerOf(session, 'deleted-projects');
        assert.deepEqual(
          projects.map(({ id }: any) => id),
          [third]
        );
        await ask(session, `deleted-projects/${third}/restore`, { body: {} });
        for (const id of [first, third])
          assert.ok((await addRecord(session, id)).list, id);
        const body = { name: 'Delete me' };
        await ask(session, `workspaces/${second}/delete`, { body });
      });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

const UNFINISHED = 'Still being written';
const ELSEWHERE = { ask: 'made-up:1b', index: 'made-up-embed' };
/** Ollama's and LM Studio's ways to give a model words. */
const WITH_WORDS = [
  ...['/api/embed', '/api/chat', '/v1/embeddings'],
  ...['/v1/chat/completions', '/api/v1/chat'],
];

/**
 * Stands in for Ollama under a name that Lumen counts as another computer in
 * the network. Everything stays on this one: macOS leads each name below
 * localhost to it.
 */
async function aModelElsewhere(
  t: test.TestContext,
  name = 'model.localhost',
  models = Object.values(ELSEWHERE)
) {
  const heard: string[] = [];
  /** Every request, also one that only asks whether the server runs. */
  const seen: string[] = [];
  const answers: Record<string, object> = {
    '/api/tags': {
      models: models.map((name) => ({ name, size: 1_000 })),
    },
    '/api/version': { version: '0.14.0' },
    '/api/ps': { models: [] },
    '/api/show': { capabilities: ['completion'] },
    '/api/generate': { response: '', done: true },
    '/api/chat': {
      message: { role: 'assistant', content: 'Nothing.' },
      done: true,
      done_reason: 'stop',
    },
  };
  const answer = async (request: IncomingMessage, response: ServerResponse) => {
    let body = '';
    for await (const part of request) body += part;
    const path = request.url ?? '';
    seen.push(path);
    if (WITH_WORDS.includes(path)) heard.push(path + body);
    // An answer that never comes.
    if (path === '/api/chat' && body.includes(UNFINISHED)) return;
    if (path === '/api/embed') {
      const texts = [JSON.parse(body).input].flat();
      const embeddings = texts.map(() => [1, 2]);
      return response.end(JSON.stringify({ embeddings }));
    }
    if (path === '/v1/embeddings') {
      const texts = [JSON.parse(body).input].flat();
      const data = texts.map((_, index) => ({ index, embedding: [1, 2] }));
      return response.end(JSON.stringify({ data }));
    }
    // As Ollama itself does. It never takes another model instead.
    if (path === '/api/chat' && !models.includes(JSON.parse(body).model)) {
      const error = `model '${JSON.parse(body).model}' not found`;
      return response.writeHead(404).end(JSON.stringify({ error }));
    }
    if (!answers[path]) response.writeHead(404);
    return response.end(JSON.stringify(answers[path] ?? {}));
  };
  let port = 0;
  // The name leads to both, and nobody says which one is tried first.
  for (const host of ['127.0.0.1', '::1']) {
    const server = createServer(answer);
    server.listen(port, host);
    await once(server, 'listening');
    ({ port } = server.address() as AddressInfo);
    t.after(() => {
      server.closeAllConnections();
      server.close();
    });
  }
  return { heard, seen, baseURL: `http://${name}:${port}/v1` };
}

for (const program of OLD_ENGINES)
  test(
    `real engine: no model elsewhere reads in the copy before a new yes (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const { heard, seen, baseURL } = await aModelElsewhere(t);
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord, call, codeOf } = await import(path);

      // The person let this server read, for the search and in the background.
      const list = await useOld(old, program, async (session) => {
        const { list } = await addRecord(session);
        assert.ok(list);
        const change = (path: string, body: object) =>
          ask(session, path, { method: 'PUT', body });
        await change('local-providers/ollama', { baseURL });
        await change('settings', {
          values: {
            'embeddings.provider': 'ollama',
            'embeddings.model': ELSEWHERE.index,
            'default.ask.provider': 'ollama',
            'default.ask.model': ELSEWHERE.ask,
          },
        });
        await change('mind/settings', { ai: true });
        await ask(session, 'embeddings/index', { body: {} });
        // From here on Lumen sends each new record by itself.
        heard.length = 0;
        await ask(session, `collections/${list}/records`, {
          body: { data: { title: 'Sent by itself' } },
        });
        const isSent = () => heard.some((it) => it.includes('Sent by itself'));
        assert.ok(await until(isSent, 60_000), 'The old Lumen sent nothing');
        return list as string;
      });
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      heard.length = 0;
      seen.length = 0;
      await useHere(folder, async (session) => {
        const add = (title: string) =>
          ask(session, `collections/${list}/records`, {
            body: { data: { title } },
          });
        // Not even asked whether it runs, which the page does at each start.
        await add('Before any choice');
        for (const path of ['meta', 'local-providers', 'embeddings/status'])
          await ask(session, path);
        await sleep(15_000);
        assert.deepEqual(seen, [] as string[]);

        // Entering the server and choosing the same models again is no yes to
        // reading.
        await ask(session, 'local-providers/ollama', {
          method: 'PUT',
          body: { baseURL },
        });
        const values = {
          'embeddings.provider': 'ollama',
          'embeddings.model': ELSEWHERE.index,
          'default.ask.provider': 'ollama',
          'default.ask.model': ELSEWHERE.ask,
        };
        await ask(session, 'settings', { method: 'PUT', body: { values } });
        await add('Waits for a yes');
        const { id: project } = await answerOf(session, 'workspaces', {
          body: { name: 'New', project: 'Made in the copy' },
        });
        assert.ok((await addRecord(session, project)).list);
        for (const one of [undefined, project]) {
          const { ai } = await answerOf(session, 'mind/status', {
            project: one,
          });
          assert.equal(ai.needsYes, true);
        }
        // Lumen looks every five seconds.
        await sleep(15_000);
        assert.deepEqual(heard, [] as string[]);

        // Only a yes counts, not that the page has shown the line.
        const { ai } = await answerOf(session, 'mind/status', { project });
        const models = ai.first.map(
          ({ provider, model, place, address }: any) => ({
            provider,
            model,
            place,
            address,
          })
        );
        const tell = async (more: object) => {
          const body = { models, ...more };
          const path = 'mind/told';
          return codeOf(
            await call(session, 'POST', path, body, undefined, project)
          );
        };
        assert.equal(await tell({}), '409 suggest_model_changed');
        assert.equal(await tell({ yes: true }), '200');

        // "Index now", and from then on again without a click.
        await ask(session, 'embeddings/index', { body: {} });
        const isSent = (title: string) => () =>
          heard.some((it) => it.startsWith('/api/embed') && it.includes(title));
        assert.ok(isSent('Waits for a yes')());
        await add('Goes on by itself');
        assert.ok(await until(isSent('Goes on by itself'), 60_000));
      });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

const HERE = { 'default.ask.provider': 'ollama', 'default.ask.model': 'mine' };
const ONLINE = {
  'default.ask.provider': 'openai',
  'default.ask.model': 'gpt-6-luna',
  'default.generate.provider': 'openai',
  'default.generate.model': 'gpt-6-luna',
};
const LIMIT = JSON.stringify({ maxCostUsd: 0.5 });
const limitFor = (folder: string) =>
  `lumen.populate.settings.${createHash('sha256').update(folder).digest('hex')}`;

for (const program of OLD_ENGINES)
  test(
    `real engine: a copy has no model elsewhere, and keeps the limit (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord } = await import(path);
      const choose = (session: Session, values: object, project?: string) =>
        ask(session, 'settings', { method: 'PUT', body: { values }, project });
      /** The page asks for its limit under the folder that Lumen names. */
      const limitOf = async (session: Session, project?: string) => {
        const { dataDir } = await answerOf(session, 'meta', { project });
        return (project ? `project.${project}.` : '') + limitFor(dataDir);
      };
      const made = await useOld(old, program, async (session) => {
        assert.ok((await addRecord(session)).list);
        await choose(session, ONLINE);
        const ids: string[] = [];
        for (const name of ['Follows', 'Has its own', 'Stays here']) {
          const body = { name, project: name };
          const { id } = await answerOf(session, 'workspaces', { body });
          assert.ok((await addRecord(session, id)).list);
          ids.push(id);
        }
        await choose(session, { ...ONLINE, 'default.ask.model': 'b' }, ids[1]);
        const body = {
          [await limitOf(session)]: LIMIT,
          [await limitOf(session, ids[0])]: LIMIT,
          'lumen.review': 'off',
        };
        await ask(session, 'preferences', { method: 'PATCH', body });
        return { ids, name: await limitOf(session) };
      });
      // As an older Lumen left it: a project with rows of its own.
      const { ids, name: limit } = made;
      const [, , third] = ids as [string, string, string];
      const db = new Database(join(old, 'data/projects', third, 'lumen.db'));
      const set = db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)');
      for (const [key, value] of Object.entries(HERE))
        set.run(`setting.${key}`, value);
      set.run('setting.ai.scope.models', 'own');
      db.close();
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      const settings = async (session: Session, project?: string) => {
        const { values } = await answerOf(session, 'settings', { project });
        return ['ask', 'generate'].map((job) => [
          values[`default.${job}.provider`],
          values[`default.${job}.model`],
        ]);
      };
      const none = ['off', null];
      // Again after a restart: Lumen compares each project with the first one.
      for (const name of ['New', 'After a restart'])
        await useHere(folder, async (session) => {
          for (const project of [undefined, ids[0], ids[1]])
            assert.deepEqual(await settings(session, project), [none, none]);
          assert.deepEqual(await settings(session, third), [
            ['ollama', 'mine'],
            none,
          ]);
          const { id } = await answerOf(session, 'workspaces', {
            body: { name, project: name },
          });
          assert.deepEqual(await settings(session, id), [none, none]);

          const page = await answerOf(session, 'preferences');
          assert.equal(page['lumen.review'], 'on');
          assert.equal(page[limit], undefined);
          for (const project of [undefined, ids[0]])
            assert.equal(page[await limitOf(session, project)], LIMIT);
        });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

for (const program of OLD_ENGINES)
  test(
    `real engine: a copy without any model ever chosen suggests none (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord } = await import(path);
      const second = await useOld(old, program, async (session) => {
        assert.ok((await addRecord(session)).list);
        const { id } = await answerOf(session, 'workspaces', {
          body: { name: 'Second', project: 'Second' },
        });
        assert.ok((await addRecord(session, id)).list);
        return id as string;
      });
      // Lumen settles what counts for all at a start.
      await useOld(old, program, () => sleep(1_000));
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      for (const name of ['New', 'After a restart'])
        await useHere(folder, async (session) => {
          const { id } = await answerOf(session, 'workspaces', {
            body: { name, project: name },
          });
          for (const project of [undefined, second, id]) {
            const { values } = await answerOf(session, 'settings', { project });
            for (const job of ['ask', 'generate'])
              assert.equal(values[`default.${job}.provider`], 'off', job);
          }
        });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

/** Sends as the page does. The answer comes piece by piece. */
async function write(session: Session, id: string, question: string) {
  const { thread, studio, turns } = await answerOf(session, `chat/${id}`);
  const last = turns.at(-1);
  const latest = last ? { id: last.id, createdAt: last.createdAt } : null;
  const response = await fetch(`${session.origin}/api/chat/${id}/send`, {
    method: 'POST',
    headers: {
      'x-lumen-token': session.secret,
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      question,
      provider: 'ollama',
      model: ELSEWHERE.ask,
      observed: {
        scope: thread.scope,
        ...(thread.linked !== undefined && { linked: thread.linked }),
        studio,
        latest,
      },
    }),
  });
  assert.ok(response.ok, `${response.status} ${id}`);
  return response;
}

for (const program of OLD_ENGINES)
  test(
    `real engine: nothing in an earlier chat goes on by itself (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const { heard, seen, baseURL } = await aModelElsewhere(t);
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord, call, codeOf } = await import(path);
      const MODEL = { provider: 'ollama', model: ELSEWHERE.ask };
      const isAsked = (text: string) => () =>
        heard.some((it) => it.startsWith('/api/chat') && it.includes(text));

      // One chat with an answer, and in another one Lumen ends before it comes.
      const chat = await useOld(old, program, async (session) => {
        assert.ok((await addRecord(session)).list);
        await ask(session, 'local-providers/ollama', {
          method: 'PUT',
          body: { baseURL },
        });
        const { id } = await answerOf(session, 'chat', { body: MODEL });
        // Before 0.6.5 an answer ended with the page that waited for it.
        await (await write(session, id, QUESTION)).text();
        const { turns } = await answerOf(session, `chat/${id}`);
        assert.equal(turns.length, 1, 'The old chat has no answer');
        const { id: other } = await answerOf(session, 'chat', { body: MODEL });
        await write(session, other, UNFINISHED);
        assert.ok(await until(isAsked(UNFINISHED), 30_000));
        return id as string;
      });
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      heard.length = 0;
      seen.length = 0;
      await useHere(folder, async (session) => {
        // What the page asks for when it opens, and when a chat is looked at.
        for (const path of ['meta', 'local-providers', 'models/choices'])
          await ask(session, path);
        assert.deepEqual(await answerOf(session, 'answers'), []);
        await ask(session, 'chat');
        const { thread, turns } = await answerOf(session, `chat/${chat}`);
        assert.equal(thread.provider, MODEL.provider);
        assert.equal(thread.model, MODEL.model);
        /** Neither a new chat nor the choice for questions, which the small window goes by. */
        const nothingElse = async () => {
          const { id } = await answerOf(session, 'chat', { body: {} });
          const { thread } = await answerOf(session, `chat/${id}`);
          const { values } = await answerOf(session, 'settings');
          assert.deepEqual(
            [thread.provider, thread.model, values['default.ask.provider']],
            [null, null, 'off']
          );
        };
        await nothingElse();
        // No new name either, not even for a click.
        const named = await call(session, 'POST', `chat/${chat}/title`, {
          locale: 'en',
          ...MODEL,
        });
        assert.equal(codeOf(named), '409 suggest_no_model');
        // A chat started from this one waits as well.
        const [{ id, createdAt }] = turns;
        await ask(session, `chat/${chat}/copy`, { body: { id, createdAt } });
        await sleep(15_000);
        assert.deepEqual(seen, [] as string[]);

        // This Mac has another model. The chat says that its own is missing.
        const near = await aModelElsewhere(t, '127.0.0.1', ['another:1b']);
        await ask(session, 'local-providers/ollama', {
          method: 'PUT',
          body: { baseURL: near.baseURL },
        });
        const answer = await (await write(session, chat, 'And flour?')).text();
        assert.match(answer, /provider_model_not_found/);
        assert.ok(near.heard.every((it) => !it.includes('another:1b')));
        const still = await answerOf(session, `chat/${chat}`);
        assert.equal(still.thread.model, MODEL.model);
        assert.deepEqual(seen, [] as string[]);

        // Once the person has entered that computer again, only what they write
        // in this chat goes there.
        await ask(session, 'local-providers/ollama', {
          method: 'PUT',
          body: { baseURL },
        });
        await nothingElse();
        assert.deepEqual(heard, [] as string[]);
        const next = 'And how much tea?';
        await (await write(session, chat, next)).text();
        assert.ok(isAsked(next)());
        await nothingElse();
      });
      assert.deepEqual(pictureOf(join(old, 'data')), before);
    }
  );

const SEARCH = {
  'embeddings.provider': 'lmstudio',
  'embeddings.model': 'made-up-embed',
};
const ASIDE = Object.fromEntries(
  ['suggest', 'connect'].flatMap((job) => [
    [`default.${job}.provider`, 'lmstudio'],
    [`default.${job}.model`, 'made-up:1b'],
  ])
);

for (const program of OLD_ENGINES)
  test(
    `real engine: LM Studio, which can be linked with another computer, gets nothing by itself (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      // At an address of this Mac, as LM Studio always is.
      const { heard, baseURL } = await aModelElsewhere(t, '127.0.0.1');
      const path = '../../../../scripts/desktop-nightly/lumen-use.mjs';
      const { addRecord } = await import(path);
      const second = await useOld(old, program, async (session) => {
        assert.ok((await addRecord(session)).list);
        const { id } = await answerOf(session, 'workspaces', {
          body: { name: 'Second', project: 'Second' },
        });
        assert.ok((await addRecord(session, id)).list);
        return id as string;
      });
      // Chosen, and Lumen ended before a single entry was in the index.
      for (const part of ['', join('projects', second)]) {
        const db = new Database(join(old, 'data', part, 'lumen.db'));
        const set = db.prepare('INSERT OR REPLACE INTO meta VALUES (?, ?)');
        const rows = { ...HERE, ...ASIDE, ...SEARCH };
        for (const [key, value] of Object.entries(rows))
          set.run(`setting.${key}`, value);
        set.run('setting.local.lmstudio.baseURL', baseURL);
        for (const group of ['models', 'index'])
          set.run(`setting.ai.scope.${group}`, 'own');
        set.run('setting.web.enabled', 'true');
        db.close();
      }
      const before = pictureOf(join(old, 'data'));

      const { run, folder } = aTakeover(home);
      assert.equal(await run(), null);
      // Again after a restart: Lumen compares each project with the first one.
      for (const _ of ['at first', 'after a restart'])
        await useHere(folder, async (session) => {
          for (const project of [undefined, second]) {
            await ask(session, 'mind/settings', {
              method: 'PUT',
              body: { running: true, ai: true },
              project,
            });
          }
          await sleep(15_000);
          assert.deepEqual(heard, [] as string[]);
          for (const project of [undefined, second]) {
            const { values } = await answerOf(session, 'settings', { project });
            assert.equal(values['embeddings.provider'], 'off');
            assert.equal(values['default.ask.provider'], 'ollama');
            const web = await answerOf(session, 'web', { project });
            assert.equal(web.on, false);
            for (const job of ['suggest', 'connect'])
              assert.equal(values[`default.${job}.provider`], null, job);
          }
        });
      assert.deepEqual(pictureOf(join(old, 'data')), before);

      // The control: where a person chooses it, all entries go there at once.
      await useHere(folder, async (session) => {
        const body = { values: SEARCH };
        await ask(session, 'settings', { method: 'PUT', body });
        const isSent = () =>
          heard.some((it) => it.startsWith('/v1/embeddings'));
        assert.ok(await until(isSent, 60_000), 'The count hears nothing');
      });
    }
  );

/**
 * What the copy does with each setting that this Lumen names. A new one without
 * a rule turns this test red, so that nobody forgets to ask what it can send.
 */
const RULES: Record<string, 'only on this Mac' | 'None' | 'ends' | 'stays'> = {
  'default.ask.provider': 'only on this Mac',
  'default.ask.model': 'only on this Mac',
  'default.generate.provider': 'None',
  'default.generate.model': 'None',
  'default.suggest.provider': 'only on this Mac',
  'default.suggest.model': 'only on this Mac',
  'default.connect.provider': 'only on this Mac',
  'default.connect.model': 'only on this Mac',
  'embeddings.provider': 'only on this Mac',
  'embeddings.model': 'only on this Mac',
  'web.enabled': 'ends',
  // None of these sends anything.
  'web.dailyCredits': 'stays',
  'retrieval.method': 'stays',
  'chat.page': 'stays',
  'chat.opening': 'stays',
  'ui.density': 'stays',
  'updates.channel': 'stays',
  // A finished Lumen has no way to look for updates itself.
  'updates.autoCheck': 'stays',
  'logs.retentionDays': 'stays',
  'logs.verbose': 'stays',
  // Lumen refuses to turn it on.
  'privacy.telemetry': 'stays',
};

test(
  'real engine: every setting of this Lumen has a rule in the copy',
  withReal,
  async (t) => {
    const { folder } = aTakeover(aHome(t));
    await useHere(folder, async (session) => {
      const { values } = await answerOf(session, 'settings');
      assert.deepEqual(Object.keys(values).sort(), Object.keys(RULES).sort());
      // Lumen's own servers and services, each of which the rules above know.
      const { providers } = await answerOf(session, 'meta');
      assert.deepEqual(
        providers.map(({ id }: any) => id).sort(),
        [
          ...['anthropic', 'google', 'lmstudio', 'ollama', 'openai'],
          ...['sample', 'tuturuuu-ai'],
        ].sort()
      );
      const update = await statusOf(session, 'update/status?auto=1');
      assert.equal(update, 404);
    });
  }
);
