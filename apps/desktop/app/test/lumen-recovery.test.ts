import assert from 'node:assert/strict';
import {
  mkdirSync,
  readFileSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { send } from '../src/main/engine/calls.ts';
import { nativeContract } from '../src/main/engine/contract.ts';
import {
  recoveryCopies,
  type Tell,
  refusals,
} from '../src/main/lumen/recovery.ts';
import { createLumenService } from '../src/main/lumen/service.ts';
import { aFolder, aProgram, later, letSay, until } from './lumen-help.ts';

const projectId = '11111111-1111-4111-8111-111111111111';
const copyId = '2026-01-02T03-04-05.006Z-abcdef';
const child = { projectId, copyId };
const noWindows = { skip: process.platform === 'win32', timeout: 60000 };
function pair(home: string) {
  const dir = join(home, 'crash-copies', copyId);
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  for (const name of ['lumen.db', 'lumen.db-wal'])
    writeFileSync(join(dir, name), 'sample', { mode: 0o600 });
  return dir;
}

test(
  'only complete, unchanged pairs in the named project can be revealed',
  noWindows,
  (t) => {
    const home = aFolder(t);
    const root = pair(home);
    const nested = pair(join(home, 'projects', projectId));
    const entries = [
      child,
      { projectId: null, copyId },
      child,
      {},
      null,
      { projectId: '../..', copyId },
      { projectId, copyId: '../' + copyId },
    ];
    const actions = recoveryCopies(home, entries);
    assert.deepEqual(
      actions.map((action) => action()),
      [nested, root]
    );
    renameSync(nested, nested + '.old');
    pair(join(home, 'projects', projectId));
    assert.equal(actions[0]?.(), null);
    const wal = join(root, 'lumen.db-wal');
    renameSync(wal, wal + '.old');
    assert.equal(actions[1]?.(), null);
    symlinkSync(wal + '.old', wal);
    assert.deepEqual(recoveryCopies(home, [{ projectId: null, copyId }]), []);
    renameSync(join(home, 'projects'), join(home, 'other'));
    symlinkSync(join(home, 'other'), join(home, 'projects'));
    assert.deepEqual(recoveryCopies(home, entries), []);
  }
);

function fixture(t: test.TestContext, engine = aProgram(t), display?: Tell) {
  const folder = join(aFolder(t), 'Lumen');
  const data = join(folder, 'data');
  const notices: Parameters<Tell>[] = [];
  let starts = 0;
  const service = createLumenService({
    folder,
    engine,
    offline: true,
    keychain: false,
    language: 'en',
    nativeChatOnly: true,
    async refused() {
      starts++;
      return null;
    },
    async ask() {
      return assert.fail('blocking dialog');
    },
    notifyRecovery(...args) {
      if (display) return display(...args);
      notices.push(args);
      return true;
    },
  });
  t.after(() => service.close());
  const meta = (extra: object) =>
    letSay(data, 'meta.json', {
      contract: nativeContract,
      features: ['keys', 'offline'],
      ...extra,
    });
  return { service, notices, data, meta, starts: () => starts };
}

test(
  'a service exit refused twice in a row explains the next step once and stops the restarts',
  noWindows,
  async (t) => {
    for (const [code, kind] of [
      [74, 'data-missing-or-damaged'],
      [75, 'no-earlier-records'],
      [76, 'copy-failed'],
    ] as const) {
      const { service, notices, starts } = fixture(
        t,
        aProgram(t, 'process.exit(' + code + ');')
      );
      assert.equal(await service.open(), false);
      assert.equal(await service.open(), false);
      assert.equal(await service.open(() => true, true), false);
      assert.equal(starts(), 2);
      assert.deepEqual(
        notices.map(([why, list]) => [why, list.length]),
        [[kind, 0]]
      );
      assert.ok(refusals[kind].en && refusals[kind].vi);
    }
  }
);

/** Refuses so many starts with this code, and then runs. */
const refusesFirst = (times: number, code = 74) => `{
  const { dirname, join } = require('node:path');
  const fs = require('node:fs');
  const note = join(dirname(process.env.LUMEN_HOME), 'refused');
  const so = fs.existsSync(note) ? Number(fs.readFileSync(note, 'utf8')) : 0;
  fs.writeFileSync(note, String(so + 1));
  if (so < ${times}) process.exit(${code});
}`;

test(
  'one refused start that passes is no message: the engine runs',
  noWindows,
  async (t) => {
    for (const code of [74, 75, 76]) {
      const { service, notices, meta, starts } = fixture(
        t,
        aProgram(t, undefined, refusesFirst(1, code))
      );
      meta({});
      assert.equal(await service.open(() => true, true), true);
      assert.ok(service.session);
      assert.equal(starts() >= 2, true);
      assert.deepEqual(notices, []);
    }
  }
);

test(
  'after a proven refusal a page starts the engine again in the same run',
  noWindows,
  async (t) => {
    const { service, notices, data, meta } = fixture(
      t,
      aProgram(t, undefined, refusesFirst(2))
    );
    meta({});
    const refused = () =>
      Number(readFileSync(join(data, '../refused'), 'utf8'));
    assert.equal(await service.open(() => true, true), false);
    assert.equal(notices.length, 1);
    // Neither the app itself nor a burst of questions from one page starts it.
    assert.equal(await service.open(), false);
    later(t, 3_000);
    assert.equal(await service.open(() => true, true), false);
    assert.equal(refused(), 2);
    assert.equal(await service.open(), true);
    assert.equal(notices.length, 1);
    assert.equal(notices[0]?.[2](), false);
  }
);

test(
  'each proven refusal that a page meets is said, with its own reason',
  noWindows,
  async (t) => {
    const { service, notices, data } = fixture(
      t,
      aProgram(
        t,
        "process.exit(Number(require('node:fs').readFileSync(process.env.LUMEN_HOME + '/../code', 'utf8')));"
      )
    );
    mkdirSync(data, { recursive: true });
    const code = (is: number) =>
      writeFileSync(join(data, '../code'), String(is));
    const said = () => notices.map(([why]) => why);
    code(76);
    assert.equal(await service.open(), false);
    assert.deepEqual(said(), ['copy-failed']);
    // One page's questions share a refusal, and the app's own starts say nothing.
    assert.equal(await service.open(), false);
    later(t, 3_000);
    assert.equal(await service.open(() => true, true), false);
    assert.deepEqual(said(), ['copy-failed']);
    assert.equal(await service.open(), false);
    assert.deepEqual(said(), ['copy-failed', 'copy-failed']);
    code(74);
    later(t, 3_000);
    assert.equal(await service.open(), false);
    assert.deepEqual(said().slice(2), ['data-missing-or-damaged']);
    assert.equal(notices[2]?.[2](), true);
  }
);

test(
  'opening a child after startup triggers one notice, never a guess at the root',
  noWindows,
  async (t) => {
    const { service, notices, data, meta } = fixture(t);
    meta({});
    assert.equal(await service.open(), true);
    const session = service.session;
    assert.ok(session);
    const dir = pair(join(data, 'projects', projectId));
    meta({ recovery: 'copy_kept', recoveries: [child] });
    const open = () =>
      send(
        session,
        { method: 'GET', path: '/api/chat/sample' },
        projectId,
        { sends: 128, takes: 65536 },
        AbortSignal.timeout(3000)
      );
    await Promise.all([open(), open()]);
    assert.ok(await until(() => notices.length === 1));
    assert.equal(notices[0]?.[0], 'copy_kept');
    assert.equal(notices[0]?.[1][0]?.(), dir);
    await open();
    await service.close();
    assert.equal(notices[0]?.[2](), false);
    assert.equal(notices.length, 1);
    meta({ recovery: 'copy_kept' });
    assert.equal(await service.open(), true);
    assert.ok(await until(() => notices.length === 2));
    assert.deepEqual(notices[1]?.[1], []);
  }
);

test('both languages distinguish the three stops and only offer known copies', async (t) => {
  const { registerHooks } = await import('node:module');
  const hooks = registerHooks({
    resolve(name, context, next) {
      if (name === 'electron')
        return {
          url: new URL('./fake-electron.ts', import.meta.url).href,
          format: 'module-typescript',
          shortCircuit: true,
        };
      return next(name, context);
    },
  });
  t.after(() => hooks.deregister());
  const { noticePage } = await import('../src/main/lumen/recovery-window.ts');
  for (const language of ['en', 'vi'] as const) {
    assert.match(
      noticePage('data-missing-or-damaged', language, 0),
      /missing or damaged|bị thiếu hoặc hỏng/
    );
    assert.match(
      noticePage('no-earlier-records', language, 0),
      /lumen\.db .*lumen\.db-wal/
    );
    assert.match(
      noticePage('copy-failed', language, 0),
      /free space and folder permissions|dung lượng trống và quyền/
    );
    const warning = noticePage('copy_kept', language, 0);
    assert.match(warning, /last change before the crash|Thay đổi cuối cùng/);
    assert.match(warning, /Dismiss|Đóng/);
    assert.doesNotMatch(warning, /Show the copy|Xem bản sao/);
    const several = noticePage('copy_kept', language, 2);
    assert.match(several, /Show the copy 2|Xem bản sao 2/);
    assert.doesNotMatch(several, /lumen\.db|crash-copies|<script/);
  }
});

test('a lock before display keeps the authenticated notice pending until unlock', async (t) => {
  const { setLocked, isLocked } = await import('../src/main/lock/state.ts');
  const { watchRecovery } = await import('../src/main/lumen/recovery.ts');
  const end = new AbortController();
  t.after(() => {
    end.abort();
    setLocked(false);
  });
  const first = Promise.withResolvers<boolean>();
  let attempts = 0;
  watchRecovery(
    { origin: '', secret: '' },
    aFolder(t),
    true,
    () => !isLocked(),
    () => (++attempts === 1 ? first.promise : true),
    end.signal,
    {}
  );
  assert.equal(attempts, 1);
  setLocked(true);
  first.resolve(false);
  await first.promise;
  assert.equal(attempts, 1);
  setLocked(false);
  await Promise.resolve();
  assert.equal(attempts, 2);
  setLocked(true);
  setLocked(false);
  assert.equal(attempts, 2);
});

test('a missing chat can still open a child and keep a copy', async (t) => {
  const { watchRecovery } = await import('../src/main/lumen/recovery.ts');
  const home = aFolder(t);
  const engine = { origin: 'http://127.0.0.1:50000', secret: 'synthetic' };
  const end = new AbortController();
  t.after(() => end.abort());
  let opens = 0,
    notices = 0;
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, options: RequestInit) => {
      if (url.endsWith('/api/meta')) {
        if (new Headers(options.headers).has('x-lumen-project'))
          return Response.json({});
        return Response.json({
          desktopService: 1,
          format: 23,
          features: ['keys', 'offline'],
          background: false,
          contract: nativeContract,
          dataDir: home,
          ...(opens ? { recovery: 'copy_kept' } : {}),
        });
      }
      opens++;
      return Response.json({ error: 'not_found' }, { status: 404 });
    }
  );
  watchRecovery(
    engine,
    home,
    true,
    () => true,
    () => {
      notices++;
      return true;
    },
    end.signal
  );
  const ask = (path: string) =>
    send(
      engine,
      { method: 'GET', path },
      projectId,
      { sends: 128, takes: 65536 },
      AbortSignal.timeout(3000)
    );
  await ask('/api/meta');
  await assert.rejects(ask('/api/chat/missing'));
  assert.ok(await until(() => notices === 1));
  assert.equal(opens, 1);
});

test(
  'a proven refusal survives lock or window closure until first visible display',
  noWindows,
  async (t) => {
    const { setLocked } = await import('../src/main/lock/state.ts');
    t.after(() => setLocked(false));
    for (const timing of ['before-lock', 'before-close']) {
      const first = Promise.withResolvers<boolean>();
      const visible: string[] = [];
      let attempts = 0;
      const { service, data, meta, starts } = fixture(
        t,
        aProgram(
          t,
          undefined,
          "if (require('node:fs').existsSync(process.env.LUMEN_HOME + '/../refuse')) process.exit(75);"
        ),
        (kind) => {
          attempts++;
          if (attempts === 1) return first.promise;
          visible.push(kind);
          return true;
        }
      );
      meta({});
      assert.ok(await service.open());
      const session = service.session!;
      await assert.rejects(
        send(
          session,
          { method: 'GET', path: '/fixture/exit75' },
          null,
          { sends: 128, takes: 128 },
          AbortSignal.timeout(3000)
        )
      );
      assert.ok(await until(() => !service.session));
      // One refusal proves nothing. The next start gives the same one.
      assert.equal(attempts, 0);
      writeFileSync(join(data, '../refuse'), '');
      assert.equal(await service.open(() => true, true), false);
      assert.equal(attempts, 1);
      const count = starts();
      if (timing === 'before-close') await service.close();
      else setLocked(true);
      first.resolve(false);
      await first.promise;
      setLocked(false);
      assert.equal(await service.open(), false);
      assert.equal(await service.open(), false);
      setLocked(true);
      setLocked(false);
      assert.deepEqual(visible, ['no-earlier-records']);
      assert.equal(starts(), count);
      await service.close();
    }
  }
);

test('a reset after dispatch preserves the error and checks metadata without replay', async (t) => {
  const { watchRecovery } = await import('../src/main/lumen/recovery.ts');
  const home = aFolder(t),
    engine = { origin: 'http://127.0.0.1:50000', secret: 'synthetic' };
  const end = new AbortController();
  t.after(() => end.abort());
  const error = new Error('reset');
  const calls: string[] = [];
  const shown = Promise.withResolvers<void>();
  t.mock.method(
    globalThis,
    'fetch',
    async (url: string, options: RequestInit) => {
      calls.push(new URL(url).pathname);
      if (!url.endsWith('/api/meta')) throw error;
      assert.equal(
        new Headers(options.headers).get('x-lumen-token'),
        engine.secret
      );
      return Response.json({
        desktopService: 1,
        format: 23,
        features: ['keys', 'offline'],
        background: false,
        contract: nativeContract,
        dataDir: home,
        recovery: 'copy_kept',
      });
    }
  );
  watchRecovery(
    engine,
    home,
    true,
    () => true,
    () => {
      shown.resolve();
      return true;
    },
    end.signal
  );
  await assert.rejects(
    send(
      engine,
      { method: 'GET', path: '/api/chat/example' },
      projectId,
      { sends: 128, takes: 128 },
      AbortSignal.timeout(3000)
    ),
    (e) => e === error
  );
  await shown.promise;
  assert.deepEqual(calls, ['/api/chat/example', '/api/meta']);
});

test(
  'Show the copy reveals only the original child folder and explains a stale link',
  noWindows,
  async (t) => {
    const { registerHooks } = await import('node:module');
    const { BaseWindow, BrowserWindow, seen } =
      await import('./fake-electron.ts');
    const hooks = registerHooks({
      resolve(name, context, next) {
        return name === 'electron'
          ? {
              url: new URL('./fake-electron.ts', import.meta.url).href,
              format: 'module-typescript',
              shortCircuit: true,
            }
          : next(name, context);
      },
    });
    t.after(() => hooks.deregister());
    const { recoveryWindow } =
      await import('../src/main/lumen/recovery-window.ts');
    const parent = new BaseWindow();
    t.after(() => parent.destroy());
    const show = recoveryWindow(
      () => parent as unknown as import('electron').BaseWindow,
      () => 'en'
    );
    const home = aFolder(t);
    const project = join(home, 'projects', projectId);
    const path = pair(project);
    for (const change of ['replace', 'remove', 'link']) {
      const copies = recoveryCopies(home, [child]);
      assert.equal(await show('copy_kept', copies, () => true), true);
      const win = seen.windows.at(-1);
      assert.ok(win instanceof BrowserWindow);
      const page = win.webContents;
      const href = decodeURIComponent(page.url).match(
        /href="([^"]+)">Show the copy</
      )?.[1];
      assert.ok(href);
      seen.folder = '';
      page.click(href);
      assert.equal(seen.folder, path);
      seen.folder = '';
      const saved = path + '.' + change;
      renameSync(path, saved);
      if (change === 'replace') pair(project);
      if (change === 'link') symlinkSync(saved, path);
      page.click(href);
      await new Promise((resolve) => setImmediate(resolve));
      assert.equal(seen.folder, '');
      assert.match(decodeURIComponent(page.url), /no longer available/);
      assert.ok(!decodeURIComponent(page.url).includes(projectId));
      page.click('https://recovery.invalid/dismiss');
      assert.equal(win.isDestroyed(), true);
      if (change === 'remove') renameSync(saved, path);
    }
  }
);
