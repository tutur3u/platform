import assert from 'node:assert/strict';
import test from 'node:test';
import type { Session } from '../src/main/lumen/engine.ts';
import { aChatApp, CHAT, CLOUD, line, PROJECT, until } from './chat-help.ts';

test('cold Chat opens history and stops only its own run', async (t) => {
  let starts = 0;
  let online = false;
  let session: Session | null = null;
  const app = await aChatApp(t, {
    engine: () => (online ? session : null),
    async start() {
      starts += 1;
      online = true;
      return true;
    },
  });
  session = app.now.engine;
  app.now.isOpen = false;
  await app.call('chats');
  assert.equal(starts, 0);
  assert.equal(app.heard.length, 0);
  app.now.isOpen = true;
  const [list, open] = await Promise.all([
    app.call('chats'),
    app.call('chat', { chat: CHAT }),
  ]);
  assert.equal(starts, 1);
  const reads = app.heard.filter((one) => one.url.startsWith('/api/chat'));
  assert.equal(reads.length, 2);
  for (const read of reads)
    assert.equal(read.headers['x-lumen-project'], PROJECT);
  assert.equal((list!.value as { id: string }[])[0]?.id, CHAT);
  const saved = open!.value as { turns: { answer: string }[] };
  assert.equal(saved.turns[0]?.answer, 'At noon.');
  const visible = JSON.stringify([list, open]);
  assert.doesNotMatch(visible, /127\.0\.0\.1|x-lumen-token/);

  const { run } = (await app.ask())!.value as { run: string };
  const stream = app.streams[0];
  assert.ok(stream);
  stream.write(line({ type: 'delta', text: 'Fresh bread' }));
  const progress = await app.call('next', { run, after: 0 });
  assert.equal((progress!.value as { text: string }).text, 'Fresh bread');
  const stop = { chat: CHAT, run };
  const stops = () => app.heard.filter((one) => one.url.endsWith('/stop'));
  assert.deepEqual(await app.call('stop', stop, app.aPage()), {
    code: 'not_found',
  });
  assert.equal(stops().length, 0);
  assert.deepEqual(await app.call('stop', stop), { value: null });
  assert.equal(stops().length, 1);
  assert.deepEqual(JSON.parse(stops()[0]!.body), { run });
  stream.end(line({ type: 'done' }));
});

test('a late cloud yes never authorizes another account', async (t) => {
  const app = await aChatApp(t);
  app.now.person = 'anna';
  let release: (() => void) | undefined;
  app.now.onAsk = () =>
    new Promise<void>((resolve) => {
      release = resolve;
    });
  const pending = app.ask(CLOUD);
  await until(() => !!release);
  app.now.person = 'binh';
  app.kept.follow();
  assert.ok(release);
  release();
  assert.deepEqual(await pending, { code: 'cancelled' });
  app.now.onAsk = async () => {};
  app.now.button = 0;
  assert.deepEqual(await app.ask(CLOUD), { code: 'cancelled' });
  assert.equal(app.now.asked.length, 2);
  assert.equal(app.sent().length, 0);
});

test('a switch during the last file check prevents sending', async (t) => {
  let release: ((allowed: boolean) => void) | undefined;
  const app = await aChatApp(t, {
    maySend: () =>
      new Promise<boolean>((resolve) => {
        release = resolve;
      }),
  });
  app.now.person = 'anna';
  const pending = app.ask(CLOUD);
  await until(() => !!release);
  assert.equal(app.now.asked.length, 1);
  app.now.person = 'binh';
  app.kept.follow();
  assert.ok(release);
  release(true);
  assert.deepEqual(await pending, { code: 'cancelled' });
  assert.equal(app.sent().length, 0);
});

test('native consent explains extra requests and limits', async (t) => {
  for (const language of ['en', 'vi'] as const) {
    const { ask, now, sent } = await aChatApp(t, { language });
    now.button = 0;
    assert.deepEqual(await ask(CLOUD), { code: 'cancelled' });
    const prompt = now.asked[0];
    assert.ok(prompt);
    assert.doesNotMatch(prompt.detail, /Settings|Cài đặt/i);
    if (language === 'en') {
      assert.match(prompt.detail, /four more requests[^]*cost money/);
      assert.match(prompt.detail, /can’t review the findings/);
      assert.match(prompt.detail, /turn this off here/);
      assert.match(prompt.detail, /switch accounts/);
    } else {
      assert.match(prompt.detail, /bốn lượt nữa[^]*tốn tiền/);
      assert.match(prompt.detail, /chưa thể xem kết quả hoặc tắt/);
      assert.match(prompt.detail, /đổi tài khoản/);
    }
    assert.ok(prompt.detail.includes(prompt.buttons[0]!));
    assert.equal(sent().length, 0);
  }
});

test('a replacement session during consent cannot receive the question', async (t) => {
  const { now, ask, sent } = await aChatApp(t);
  now.onAsk = async () => {
    if (now.engine) now.engine = { ...now.engine };
  };
  assert.deepEqual(await ask(CLOUD), { code: 'offline' });
  assert.equal(sent().length, 0);
});
