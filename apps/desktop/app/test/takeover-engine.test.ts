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
const NOT_AGREED = 'embeddings_consent_required';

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

/** Why the search sends no record, for the first project and the other. */
async function whyNothingIsSent(session: Session, { lists }: Made) {
  const found: unknown[] = [];
  for (const { project } of lists) {
    const now = await answerOf(session, 'embeddings/status', { project });
    assert.equal(now.provider, INDEX.provider);
    found.push(now.reason);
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
      const reasons = await useHere(folder, (session) =>
        whyNothingIsSent(session, made)
      );
      assert.deepEqual(reasons, [NOT_AGREED, NOT_AGREED]);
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

const ELSEWHERE = { ask: 'made-up:1b', index: 'made-up-embed' };

/**
 * Stands in for Ollama under a name that Lumen counts as another computer in
 * the network. Everything stays on this one: macOS leads each name below
 * localhost to it.
 */
async function aModelElsewhere(t: test.TestContext) {
  const heard: string[] = [];
  const answers: Record<string, object> = {
    '/api/tags': {
      models: Object.values(ELSEWHERE).map((name) => ({ name, size: 1_000 })),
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
    if (['/api/embed', '/api/chat'].includes(path)) heard.push(path + body);
    if (path === '/api/embed') {
      const texts = [JSON.parse(body).input].flat();
      const embeddings = texts.map(() => [1, 2]);
      return response.end(JSON.stringify({ embeddings }));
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
  return { heard, baseURL: `http://model.localhost:${port}/v1` };
}

for (const program of OLD_ENGINES)
  test(
    `real engine: no model elsewhere reads in the copy before a new yes (${basename(dirname(program))})`,
    withReal,
    async (t) => {
      const home = aHome(t);
      const old = join(home, 'Library/Application Support/Lumen');
      const { heard, baseURL } = await aModelElsewhere(t);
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
      await useHere(folder, async (session) => {
        const add = (title: string) =>
          ask(session, `collections/${list}/records`, {
            body: { data: { title } },
          });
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
