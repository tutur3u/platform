import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type TestContext, test } from 'node:test';
import { createEngineHost } from '../src/main/engine/host.ts';
import { setLocked } from '../src/main/lock/state.ts';
import type { LumenService } from '../src/main/lumen/service.ts';
import { mayAsk } from '../src/main/pages/apart.ts';
import { APART_APPS, SHARED_APPS } from '../src/shared/apps/apart.ts';

const ONE = '11111111-1111-4111-8111-111111111111';
const TWO = '22222222-2222-4222-8222-222222222222';

async function aHost(t: TestContext) {
  const now = {
    opens: ONE as string,
    listed: [ONE, TWO] as string[],
    actor: 'first' as string | undefined,
    accounts: 0,
    asked: 0,
    /** Runs when the engine is asked and hasn't answered yet. */
    onAsk: () => {},
    starts: 0,
    files: true,
  };
  const server = createServer((request, response) => {
    assert.equal(request.url, '/api/workspaces');
    assert.equal(request.headers['x-lumen-project'], undefined);
    now.asked += 1;
    now.onAsk();
    response.end(
      JSON.stringify({
        root: ONE,
        current: ONE,
        opens: now.opens,
        workspaces: [
          {
            id: ONE,
            name: 'Bakery',
            projects: now.listed.map((id) => ({
              id,
              name: id,
              workspaceId: ONE,
            })),
          },
        ],
      })
    );
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => {
    setLocked(false);
    server.closeAllConnections();
    server.close();
  });
  const { port } = server.address() as AddressInfo;
  const service = {
    session: {
      origin: `http://127.0.0.1:${port}`,
      secret: 'made-up',
      version: '0.7.0',
    } as LumenService['session'],
    async open() {
      now.starts += 1;
      return true;
    },
    maySend: async () => now.files,
    mayClose: async () => true,
    close: async () => {},
  };
  const host = createEngineHost({
    service: () => service as unknown as LumenService,
    account: {
      actor: () => now.actor,
      get accounts() {
        return now.accounts;
      },
    },
  });
  const page = () => {
    const state = { isHere: true };
    return { state, project: null, isCurrent: () => state.isHere };
  };
  const engine = () => {
    const found = host.engine();
    assert.ok(found);
    return found;
  };
  return { now, service, host, page, engine };
}

const code = (message: string) => ({ message });

test('a page keeps the project that the engine named first', async (t) => {
  const { now, host, page, engine } = await aHost(t);
  const mine = page();
  now.opens = TWO;
  assert.equal(await host.project(mine, engine()), TWO);
  now.opens = ONE;
  assert.equal(await host.project(mine, engine()), TWO);
  assert.equal(now.asked, 1);
  assert.equal(await host.project(page(), engine()), ONE);
});

test('a project that is gone is never replaced by another one', async (t) => {
  const { now, host, page, engine } = await aHost(t);
  now.opens = TWO;
  now.listed = [ONE];
  await assert.rejects(
    host.project(page(), engine()),
    code('workspace_deleted')
  );
});

test('another account, page, engine or a lock in between ends it', async (t) => {
  const { now, service, host, page, engine } = await aHost(t);
  const mine = page();
  const asked = engine();
  now.onAsk = () => {
    now.actor = 'second';
  };
  await assert.rejects(host.project(mine, asked), code('cancelled'));
  // Signed out and in again as the same person counts as well.
  now.onAsk = () => {
    now.accounts += 2;
  };
  await assert.rejects(host.project(mine, asked), code('cancelled'));
  now.onAsk = () => {
    mine.state.isHere = false;
  };
  await assert.rejects(host.project(mine, asked), code('cancelled'));
  now.onAsk = () => setLocked(true);
  await assert.rejects(host.project(page(), asked), code('locked'));
  setLocked(false);
  now.onAsk = () => {
    service.session = null;
  };
  await assert.rejects(host.project(page(), asked), code('offline'));
});

test('while nobody can tell who is signed in, nothing is read', async (t) => {
  const { now, host, page, engine } = await aHost(t);
  now.actor = undefined;
  assert.equal(host.turn()(), false);
  await assert.rejects(host.project(page(), engine()), code('cancelled'));
  assert.equal(now.asked, 0);
  now.actor = 'first';
  const isSame = host.turn();
  assert.equal(isSame(), true);
  now.accounts += 1;
  assert.equal(isSame(), false);
});

test('behind the lock nothing starts and nothing may be changed', async (t) => {
  const { now, host } = await aHost(t);
  setLocked(true);
  assert.equal(host.isOpen(), false);
  assert.equal(await host.start(), false);
  assert.equal(await host.maySend(), false);
  assert.equal(now.starts, 0);
  setLocked(false);
  assert.equal(await host.start(), true);
  assert.equal(await host.maySend(), true);
  now.files = false;
  assert.equal(await host.maySend(), false);
});

test("only Chat's page reaches Lumen's data", () => {
  const names = ['records.list', 'graph.map', 'remembered.notes'];
  for (const name of names) {
    // Notes, Tools and Contacts share a document with Chat, but not its place.
    for (const app of SHARED_APPS) {
      assert.equal(mayAsk('apps', app, name, {}, 'chat'), true, name);
      for (const at of ['', 'apps', 'notes', 'tools', 'contacts'] as const)
        assert.equal(mayAsk('apps', app, name, {}, at), false, `${app} ${at}`);
    }
    for (const app of [...APART_APPS, 'home', 'notifications', 'team'] as const)
      assert.equal(mayAsk('apps', app, name, {}, 'chat'), false, app);
    assert.equal(mayAsk('settings', 'settings', name, {}), false, name);
    assert.equal(mayAsk('search', 'search', name, {}), false, name);
  }
});

test('project lookup cannot move to a replacement session with identical credentials', async (t) => {
  const { now, service, host, page, engine } = await aHost(t);
  const asked = engine();
  now.onAsk = () => {
    service.session = { ...asked };
  };
  await assert.rejects(host.project(page(), asked), code('offline'));
});
