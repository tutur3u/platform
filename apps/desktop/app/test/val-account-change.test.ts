import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { registerHooks } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setTimeout as sleep } from 'node:timers/promises';
import { signInEndsAt } from '../src/main/identity.ts';
import { SideLists } from '../src/main/side/lists.ts';
import { NOTICE_VERSION, type ValSwitch } from '../src/shared/val/notice.ts';
import {
  app,
  type FakeContents,
  own,
  session,
  website,
} from './fake-electron.ts';
import { typed } from './fake-val-options.ts';
import { mockValHttps, replyTo } from './val-help.ts';

const at = (file: string) => new URL(file, import.meta.url).href;
registerHooks({
  resolve(specifier, context, next) {
    const url =
      specifier === 'electron'
        ? at('./fake-electron.ts')
        : specifier === './options.ts' &&
            context.parentURL?.endsWith('/main/val/account.ts')
          ? at('./fake-val-options.ts')
          : null;
    return url
      ? { url, format: 'module-typescript', shortCircuit: true }
      : next(specifier, context);
  },
});
const { fromPartition } = session;
session.fromPartition = (name) =>
  name === 'persist:tuturuuu-pages' ? own : fromPartition(name);
const { accountPages } = await import('../src/main/account-pages.ts');
const { accountServices } = await import('../src/main/val/account.ts');
const { createOwnCalls } = await import('../src/main/pages/own-calls.ts');
const { createOwnPages } = await import('../src/main/pages/own-pages.ts');
const { createSettingsPages } =
  await import('../src/main/pages/settings-pages.ts');

const COOKIE = 'sb-test-auth-token';
const cookieOf = (person: string, exp?: unknown) => {
  const part = (value: object) =>
    Buffer.from(JSON.stringify(value)).toString('base64url');
  const claims = { sub: person, session_id: person, aal: 'aal1', exp };
  return `base64-${part({ access_token: `x.${part(claims)}.x` })}`;
};
const later = (ms: number) => (Date.now() + ms) / 1000;

test('an end that the cookie does not say is neither valid nor over', () => {
  const ends = (exp?: unknown) =>
    signInEndsAt([{ name: COOKIE, value: cookieOf('anna', exp) }]);
  assert.equal(ends(1_700_000_000), 1_700_000_000_000);
  for (const exp of [undefined, null, 'soon', '1700000000', 1e300])
    assert.ok(Number.isNaN(ends(exp)), String(exp));
  assert.ok(Number.isNaN(signInEndsAt([])));
  assert.ok(Number.isNaN(signInEndsAt([{ name: COOKIE, value: 'damaged' }])));
});

test('Settings and Chat follow each change of the Val profile, from an unreadable sign-in on', async (t) => {
  const folder = mkdtempSync(join(tmpdir(), 'val-account-change-'));
  t.after(() => rmSync(folder, { recursive: true, force: true }));
  Object.assign(app, { getPath: () => folder });
  const model = randomUUID();
  const seenAuth: string[] = [];
  mockValHttps(t, model, seenAuth);
  const { cookies } = website;
  const read = cookies.get;
  t.after(() => Object.assign(cookies, { get: read, value: '' }));
  const failing = async () => {
    throw new Error('The cookies cannot be read');
  };
  cookies.get = failing;

  const over = {
    calls: async () => ({ ok: true as const, value: null }),
    openLink() {},
    changed() {},
    opened() {},
  };
  const settings = createSettingsPages(over);
  const pages = createOwnPages({
    ...over,
    side: new SideLists(),
    apps: ['chat'],
    colour: '#ffffff',
    leaves: () => false,
    closes: async () => false,
  });
  t.after(() => {
    settings.close();
    return pages.close();
  });
  const tell = (reason?: 'account') => {
    pages.changed(reason);
    settings.changed(reason);
  };
  const {
    val,
    chat: { val: valChat },
  } = accountServices(
    () => null,
    () => {},
    tell,
    () => ({ window: {} }) as never,
    true,
    accountPages({ pages: () => pages, settings: () => settings, tell }),
    'dev'
  );
  const route = new AbortController();
  const run = createOwnCalls(val, () => true);
  const call = (name: string, value: object = {}) =>
    run(name, value, {
      wasClicked: () => true,
      page: { project: null, route: route.signal, isCurrent: () => true },
    });
  const state = async () => {
    const answer = await call('val.switch');
    assert.ok(answer.ok, JSON.stringify(answer));
    return answer.value as ValSwitch;
  };
  const round = async () => {
    const now = await state();
    assert.ok(now.is === 'on' || now.is === 'off', now.is);
    return now.round;
  };
  const done = { ok: true, value: { kind: 'done' } };
  const accept = async () => {
    const given = { round: await round(), version: NOTICE_VERSION };
    assert.ok((await call('val.accept', { ...given, agreed: true })).ok);
  };
  /** The website writes its cookie, and the app has time to believe it. */
  const write = async (value: string, wait = 160) => {
    cookies.value = value;
    cookies.emit('changed', {}, { name: COOKIE });
    await sleep(wait);
  };
  await sleep(20);

  // The cookies cannot be read, and nothing announces a change. Settings opens.
  settings.open('/settings/labs');
  await sleep(20);
  const settingsPage = settings.view?.webContents as unknown as FakeContents;
  assert.ok(settingsPage, 'Settings has to open');
  assert.deepEqual(await state(), { is: 'unavailable' });
  assert.equal((await call('val.keyState')).ok, false);

  // Retry fails: the page stays and asks again, so it can offer Retry again.
  settingsPage.told.length = 0;
  assert.ok((await call('val.retry')).ok);
  await sleep(20);
  assert.equal(settingsPage.told.at(-1), 'pages:change');
  assert.deepEqual(await state(), { is: 'unavailable' });

  // Neither does a read that never ends keep Settings away for good.
  cookies.get = () => new Promise<never>(() => {});
  settingsPage.told.length = 0;
  assert.ok((await call('val.retry')).ok);
  await sleep(20);
  assert.equal(settingsPage.told.at(-1), 'pages:clear');
  await sleep(2_050);
  assert.equal(settingsPage.told.at(-1), 'pages:change');
  assert.deepEqual(await state(), { is: 'unavailable' });
  cookies.get = read;
  settingsPage.told.length = 0;
  assert.ok((await call('val.retry')).ok);
  await sleep(20);
  assert.equal(settingsPage.told.at(-1), 'pages:change');
  assert.equal((await state()).is, 'off');

  // Nobody is signed in: accept, add the key, choose a model, send.
  pages.go('/chat');
  await pages.open();
  const chat = pages.view?.webContents as unknown as FakeContents;
  assert.ok(chat);
  typed.key = randomUUID();
  const localKey = typed.key;
  await accept();
  assert.deepEqual(await call('val.enroll', { round: await round() }), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.deepEqual(await call('val.list', { round: await round() }), done);
  const catalogue = await call('val.catalogue');
  assert.deepEqual(catalogue, {
    ok: true,
    value: { ids: [model], round: await round() },
  });
  assert.ok(valChat);
  const sent = await valChat.ask(
    { model, text: 'example', history: [] },
    () => true,
    new AbortController().signal,
    () => {}
  );
  assert.equal((sent as { text: string }).text, replyTo(localKey));

  /** Runs a change, and says whether Chat had to drop what stands in it. */
  const clears = async (change: () => Promise<void>) => {
    chat.told.length = 0;
    chat.last.delete('pages:clear');
    await change();
    const reason = chat.last.get('pages:clear');
    if (reason) assert.deepEqual(reason, ['account']);
    return reason !== undefined;
  };
  const consent = join(folder, 'val.json');

  // Anna signs in: another profile, without the model or the key from before.
  const ends = later(3000);
  assert.ok(await clears(() => write(cookieOf('anna', ends))));
  assert.equal((await state()).is, 'off');
  assert.deepEqual(await call('val.catalogue'), { ok: true, value: null });
  await accept();
  const accepted = readFileSync(consent, 'utf8');

  // Her session ends by itself, and later the same account returns.
  assert.ok(await clears(() => sleep(ends * 1000 - Date.now() + 60)));
  const local = await state();
  assert.ok(local.is === 'on' && local.hasKey);
  assert.equal(readFileSync(consent, 'utf8'), accepted);
  assert.ok(await clears(() => write(cookieOf('anna', later(60_000)))));
  const anna = await state();
  assert.ok(anna.is === 'on' && !anna.hasKey);
  assert.equal(readFileSync(consent, 'utf8'), accepted);

  // An ordinary renewal changes no profile, so Chat keeps what stands in it.
  const before = await round();
  assert.equal(
    await clears(() => write(cookieOf('anna', later(120_000)))),
    false
  );
  assert.equal(await round(), before);

  // Without a known end nobody's key or consent is used, and nothing is lost.
  assert.ok(await clears(() => write(cookieOf('anna'))));
  assert.deepEqual(await state(), { is: 'unavailable' });
  assert.equal(readFileSync(consent, 'utf8'), accepted);

  // A sign-out ends her consent, but not the one of the signed-out profile.
  assert.ok(await clears(() => write('', 760)));
  assert.equal(existsSync(consent), false);
  const again = await state();
  assert.ok(again.is === 'on' && again.hasKey);
  assert.deepEqual(new Set(seenAuth), new Set([`Bearer ${localKey}`]));
});
