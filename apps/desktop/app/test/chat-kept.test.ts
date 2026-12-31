import assert from 'node:assert/strict';
import fs from 'node:fs';
import { syncBuiltinESMExports } from 'node:module';
import test from 'node:test';
import { mayAsk } from '../src/main/pages/apart.ts';
import type { Page } from '../src/main/pages/bridge.ts';
import type { Named } from '../src/shared/apps/apart.ts';
import {
  aChatApp,
  CHAT,
  CLOUD,
  detail,
  OTHER,
  PROJECT,
  until,
} from './chat-help.ts';

type App = Awaited<ReturnType<typeof aChatApp>>;
type Read = { text: string; whose: string };

const read = async (app: App, page?: Page, chat: string | null = CHAT) => {
  const answer = await app.call('unsent', { chat }, page);
  assert.ok(answer?.value, JSON.stringify(answer));
  return answer.value as Read;
};
const type = async (
  app: App,
  text: string,
  page?: Page,
  chat: string | null = CHAT
) => {
  const { whose } = await read(app, page, chat);
  return app.call('keepUnsent', { chat, text, whose }, page);
};
const HALF = 'Can you find the rec';

test('switch to another app and back: the unsent text is there again', async (t) => {
  const app = await aChatApp(t);
  const chat = app.aPage();
  assert.deepEqual(await type(app, HALF, chat), { value: true });
  // Docs and Sheets load as a page of their own, and Chat's page is gone.
  chat.there = false;
  assert.equal((await read(app, app.aPage())).text, HALF);
});

test('change the planner with a half-written message: it is there again', async (t) => {
  const app = await aChatApp(t);
  const before = app.aPage();
  await type(app, HALF, before);
  await type(app, 'A new one', before, null);
  // The app closes its page then, and opens another one.
  before.there = false;
  const after = app.aPage();
  assert.equal((await read(app, after)).text, HALF);
  assert.equal((await read(app, after, null)).text, 'A new one');
});

test('each chat, each project and each account has its own unsent text', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'Nobody is signed in');
  assert.equal((await read(app, app.page, null)).text, '');
  assert.equal((await read(app, app.page, OTHER)).text, '');

  app.now.person = 'anna';
  assert.equal((await read(app)).text, '');
  await type(app, 'Of Anna');
  app.now.person = 'binh';
  assert.equal((await read(app)).text, '');
  await type(app, 'Of Binh');
  // The sign-in only changed for a moment, and nobody has left.
  app.now.person = 'anna';
  assert.equal((await read(app)).text, 'Of Anna');
  app.now.person = null;
  assert.equal((await read(app)).text, 'Nobody is signed in');

  // The same chat, asked for from another project.
  app.say.opens = OTHER;
  assert.equal((await read(app, app.aPage())).text, '');
  app.say.opens = PROJECT;
  assert.equal((await read(app, app.aPage())).text, 'Nobody is signed in');
});

test('signing out takes the texts of the account away, also for the same one later', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'Nobody is signed in');
  app.now.person = 'anna';
  const { whose } = await read(app);
  await type(app, 'Of Anna');
  // While the sign-in changes, nobody has left yet.
  app.now.person = undefined;
  app.kept.follow();
  app.now.person = 'anna';
  app.kept.follow();
  assert.equal((await read(app)).text, 'Of Anna');

  app.now.person = null;
  app.kept.follow();
  assert.equal((await read(app)).text, 'Nobody is signed in');
  // Her page comes too late.
  const late = { chat: CHAT, text: 'Of Anna', whose };
  assert.deepEqual(await app.call('keepUnsent', late), {
    code: 'other_account',
  });
  app.now.person = 'anna';
  app.kept.follow();
  assert.equal((await read(app)).text, '');
  assert.notEqual((await read(app)).whose, whose);
});

test('nothing of an unsent text is written to the disk', async (t) => {
  const app = await aChatApp(t);
  const writes: string[] = [];
  const names =
    /^(?:append|copy|cp|create|link|mkd|mkt|open|rename|symlink|truncate|write)/;
  for (const [at, all] of [
    ['fs', fs],
    ['promises', fs.promises],
  ] as const) {
    const there = all as unknown as Record<string, unknown>;
    for (const name of Object.keys(there).filter((one) => names.test(one))) {
      const real = there[name];
      if (typeof real !== 'function') continue;
      t.mock.method(
        there,
        name as never,
        function (this: unknown, ...given: unknown[]) {
          writes.push(`${at}.${name}`);
          return Reflect.apply(real, this, given);
        } as never
      );
    }
  }
  syncBuiltinESMExports();
  t.after(() => {
    t.mock.restoreAll();
    syncBuiltinESMExports();
  });
  await type(app, HALF);
  await read(app);
  assert.ok((await app.ask())?.value);
  app.now.isOpen = false;
  await app.call('unsent', { chat: CHAT });
  app.now.isOpen = true;
  app.now.person = 'anna';
  app.kept.follow();
  await type(app, 'Of Anna');
  app.now.person = null;
  app.kept.follow();
  assert.equal(writes.length, 0);
  // The count itself works, for both ways to import it.
  const { openSync, closeSync } = await import('node:fs');
  const { open } = await import('node:fs/promises');
  closeSync(openSync('/dev/null', 'w'));
  await (await open('/dev/zero', 'w')).close();
  assert.ok(writes.includes('fs.openSync'));
  assert.ok(writes.includes('promises.open'));
});

test('a late text goes to the account it was typed for, never to the next one', async (t) => {
  const app = await aChatApp(t);
  app.now.person = 'anna';
  const { whose } = await read(app);
  app.now.person = 'binh';
  const late = { chat: CHAT, text: 'Of Anna', whose };
  assert.deepEqual(await app.call('keepUnsent', late), { value: true });
  assert.equal((await read(app)).text, '');
  app.now.person = 'anna';
  assert.equal((await read(app)).text, 'Of Anna');
  // Nobody can make up such a name for an account.
  const madeUp = { ...late, whose: CHAT };
  assert.deepEqual(await app.call('keepUnsent', madeUp), {
    code: 'other_account',
  });
});

test('while nobody can tell who is signed in, no text is shown', async (t) => {
  const app = await aChatApp(t);
  await type(app, HALF);
  app.now.person = undefined;
  assert.deepEqual(await app.call('unsent', { chat: CHAT }), {
    code: 'no_account',
  });
});

test('while the app is locked, a page gets no text and leaves none', async (t) => {
  const app = await aChatApp(t);
  const { whose } = await read(app);
  await type(app, HALF);
  app.now.isOpen = false;
  assert.equal(await app.call('unsent', { chat: CHAT }), null);
  const more = { chat: CHAT, text: 'Another', whose };
  assert.equal(await app.call('keepUnsent', more), null);
  app.now.isOpen = true;
  assert.equal((await read(app)).text, HALF);
});

test('a question that Lumen has taken is no longer unsent', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'And the rolls?\n');
  assert.ok((await app.ask())?.value);
  assert.equal((await read(app)).text, '');

  // What was typed while it went out stays, without the question.
  app.streams.at(-1)?.end();
  await type(app, 'And the rolls?\n\nAnd the cake');
  assert.ok((await app.ask())?.value);
  assert.equal((await read(app)).text, 'And the cake');
});

test('a question that Lumen has refused stays as an unsent text', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'And the rolls?');
  app.say.other.set(`POST /api/chat/${CHAT}/send`, (to) => {
    to.statusCode = 409;
    to.end(JSON.stringify({ error: 'chat_stale' }));
  });
  assert.deepEqual(await app.ask(), { code: 'stale' });
  assert.equal((await read(app)).text, 'And the rolls?');
  // The same after a no to the question over the window.
  app.now.button = 0;
  const far = { provider: 'google', model: 'large', place: 'cloud' };
  assert.deepEqual(await app.ask(far), { code: 'cancelled' });
  assert.equal((await read(app)).text, 'And the rolls?');
});

test('the first question of a chat stood in the new one, and leaves it too', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'And the rolls?', app.page, null);
  // In a chat with messages, the same words are not that question.
  assert.ok((await app.ask())?.value);
  assert.equal((await read(app, app.page, null)).text, 'And the rolls?');
  app.streams.at(-1)?.end();
  app.say.detail = { ...detail(), turns: [] };
  assert.ok((await app.ask())?.value);
  assert.equal((await read(app, app.page, null)).text, '');
});

test('a deleted chat takes its unsent text along, also a late one', async (t) => {
  const app = await aChatApp(t);
  const { whose } = await read(app);
  await type(app, HALF);
  app.now.button = 0;
  app.now.clicks = 1;
  assert.deepEqual(await app.call('deleteChat', { chat: CHAT }), {
    code: 'cancelled',
  });
  assert.equal((await read(app)).text, HALF);
  app.now.button = 1;
  app.now.clicks = 1;
  assert.deepEqual(await app.call('deleteChat', { chat: CHAT }), {
    value: null,
  });
  assert.equal((await read(app)).text, '');
  await app.call('keepUnsent', { chat: CHAT, text: 'Late', whose });
  assert.equal((await read(app)).text, '');
});

test('only the shared Apps document can ask for a draft, one chat at a time', async (t) => {
  const app = await aChatApp(t);
  const { whose } = await read(app);
  for (const wrong of [
    {},
    { chat: 'all' },
    { chat: [CHAT] },
    { chat: CHAT, project: OTHER },
    { chat: CHAT, person: 'anna' },
  ])
    assert.deepEqual(await app.call('unsent', wrong), {
      code: 'invalid_request',
    });
  for (const wrong of [
    { chat: CHAT, text: HALF },
    { chat: CHAT, text: 'x'.repeat(100_001), whose },
    { chat: CHAT, text: HALF, whose, project: OTHER },
  ])
    assert.deepEqual(await app.call('keepUnsent', wrong), {
      code: 'invalid_request',
    });
  for (const name of ['chat.unsent', 'chat.keepUnsent']) {
    // These routes share a document and the same bridge privileges.
    const shared = ['apps', 'chat', 'tools', ''] as const;
    for (const route of shared)
      assert.equal(mayAsk('apps', route, name, { chat: CHAT }), true);
    assert.equal(mayAsk('search', 'search', name, { chat: CHAT }), false);
    assert.equal(mayAsk('settings', 'settings', name, { chat: CHAT }), false);
    const others: Named[] = ['docs', 'notes', 'contacts', 'home', 'team'];
    for (const apart of [...others, 'notifications'] as const)
      assert.equal(mayAsk('apps', apart, name, { chat: CHAT }), false);
  }
});

test('there is room for a hundred texts, and none gives way to another', async (t) => {
  const app = await aChatApp(t);
  const idOf = (at: number) =>
    `${String(at).padStart(8, '0')}-0000-4000-8000-000000000000`;
  for (let at = 0; at < 100; at += 1)
    assert.ok((await type(app, `Text ${at}`, app.page, idOf(at)))?.value);
  assert.deepEqual(await type(app, 'One more', app.page, idOf(100)), {
    code: 'unsent_full',
  });
  assert.equal((await read(app, app.page, idOf(0))).text, 'Text 0');
  await type(app, '', app.page, idOf(0));
  assert.ok((await type(app, 'One more', app.page, idOf(100)))?.value);
});

test('Lumen hears nothing of a text, and it needs no Lumen once a page is there', async (t) => {
  const app = await aChatApp(t);
  await read(app);
  app.heard.length = 0;
  await type(app, HALF);
  app.now.engine = null;
  assert.equal((await read(app)).text, HALF);
  assert.deepEqual(app.heard, []);
});

test('late acceptance leaves identical drafts of the next account alone', async (t) => {
  const app = await aChatApp(t);
  app.say.detail = { ...detail(), turns: [] };
  const question = 'And the rolls?';
  app.now.person = 'anna';
  await type(app, question);
  await type(app, question, app.page, null);
  let accept: (() => void) | undefined;
  app.say.other.set(`POST /api/chat/${CHAT}/send`, (to) => {
    accept = () => {
      to.writeHead(200, { 'content-type': 'application/x-ndjson' });
      to.flushHeaders();
      app.streams.push(to);
    };
  });
  const pending = app.ask();
  await until(() => !!accept);
  app.now.person = 'binh';
  app.kept.follow();
  await type(app, question);
  await type(app, question, app.page, null);
  assert.ok(accept);
  accept();
  assert.ok((await pending)?.value);
  for (const chat of [CHAT, null])
    assert.equal((await read(app, app.page, chat)).text, question);
});

test('cold draft calls share one workspace lookup and respect the call limit', async (t) => {
  const app = await aChatApp(t);
  const calls = Array.from({ length: 32 }, () =>
    app.call('unsent', { chat: CHAT })
  );
  const answers = await Promise.all(calls);
  const lookups = app.heard.filter(({ url }) => url === '/api/workspaces');
  assert.equal(lookups.length, 1);
  assert.equal(answers.filter((one) => one?.value).length, 16);
  assert.equal(answers.filter((one) => one?.code === 'busy').length, 16);
  assert.equal((await read(app)).text, '');
});

test('a failed cold lookup can be retried without losing the first owner', async (t) => {
  const app = await aChatApp(t);
  app.now.person = 'anna';
  app.say.other.set('GET /api/workspaces', (to) => {
    to.statusCode = 503;
    to.end();
  });
  assert.ok((await app.call('unsent', { chat: CHAT }))?.code);
  app.say.other.clear();
  app.now.person = 'binh';
  app.kept.follow();
  const reply = await app.call('unsent', { chat: CHAT });
  const draft = reply?.value as { since: number; accounts: number };
  assert.ok(draft.accounts > draft.since);
});

test('an uncertain first identity cannot own early typing after sign-in', async (t) => {
  const app = await aChatApp(t);
  app.now.person = undefined;
  assert.deepEqual(await app.call('unsent', { chat: CHAT }), {
    code: 'no_account',
  });
  app.now.person = 'binh';
  app.kept.follow();
  const reply = await app.call('unsent', { chat: CHAT });
  const draft = reply?.value as { since: number; accounts: number };
  assert.ok(draft.accounts > draft.since);
});

test('a switch during the cloud question sends nothing', async (t) => {
  const app = await aChatApp(t);
  app.now.person = 'anna';
  app.now.onAsk = async () => {
    app.now.person = 'binh';
    app.kept.follow();
  };
  assert.deepEqual(await app.ask(CLOUD), { code: 'cancelled' });
  assert.equal(app.now.asked.length, 1);
  assert.equal(app.sent().length, 0);
});

test('a cloud yes belongs to one sign-in', async (t) => {
  const app = await aChatApp(t);
  app.now.person = 'anna';
  assert.ok((await app.ask(CLOUD))?.value);
  app.now.button = 0;
  for (const person of ['binh', 'anna']) {
    app.now.person = person;
    app.kept.follow();
    assert.deepEqual(await app.ask(CLOUD), { code: 'cancelled' });
  }
  assert.equal(app.now.asked.length, 3);
  assert.equal(app.sent().length, 1);
});

test('no cloud yes is taken while sign-in is uncertain', async (t) => {
  const app = await aChatApp(t);
  app.now.person = undefined;
  assert.deepEqual(await app.ask(CLOUD), { code: 'cancelled' });
  assert.equal(app.now.asked.length, 0);
  assert.equal(app.sent().length, 0);
});

test('a 409 after web search preserves the question and the reason', async (t) => {
  const app = await aChatApp(t);
  await type(app, 'And the rolls?');
  app.say.other.set(`POST /api/chat/${CHAT}/send`, (to) => {
    to.statusCode = 409;
    to.end(JSON.stringify({ error: 'web_ours' }));
  });
  assert.deepEqual(await app.ask(), { code: 'web_ours' });
  assert.equal((await read(app)).text, 'And the rolls?');
  assert.equal(app.sent().length, 1);
});
