import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { setLocked } from '../src/main/lock/state.ts';
import { createOwnCalls } from '../src/main/pages/own-calls.ts';
import { watchSignIn } from '../src/main/sign-in-watch.ts';
import { valActions } from '../src/main/val/actions.ts';
import { enrollment } from '../src/main/val/enroll.ts';
import { personalVal } from '../src/main/val/personal.ts';
import { startVal } from '../src/main/val/start.ts';
import { NOTICE_VERSION } from '../src/shared/val/notice.ts';
import { fakeCrypto, mockValHttps, replyTo } from './val-help.ts';

function makeHarness(
  t: test.TestContext,
  root: string,
  options: {
    keys: Record<string, string>;
    onRetry?: () => void;
    /** What happens while the window for the key is open. */
    whileEntering?: (signal: AbortSignal) => void;
  }
) {
  const ownerKey = join(root, 'val-private', 'owner.key');
  const localKey = join(root, 'val-private', 'local.key');
  const accountConsent = join(root, 'val.json');
  const localConsent = join(root, 'val-signed-out.json');
  let activeKey = '';
  let entries = 0;
  let changes = 0;
  let abortCount = 0;
  const route = new AbortController();
  let valRef: ReturnType<typeof startVal> | undefined;
  const personal = personalVal(ownerKey, {
    localPath: localKey,
    encryption: fakeCrypto('test'),
    async prepare(folder) {
      mkdirSync(folder, { recursive: true, mode: 0o700 });
      return true;
    },
    allowed: () => true,
    admit: async () => true,
    enter: async (_parent, signal) => {
      entries++;
      if (signal.aborted) return null;
      const typed = Buffer.from(activeKey);
      options.whileEntering?.(signal);
      return typed;
    },
    moved(profile) {
      if (valRef?.follow(profile)) changes++;
    },
  });
  const val = startVal(accountConsent, () => void changes++, personal.api, {
    localPath: localConsent,
    onRetry: options.onRetry,
  });
  valRef = val;
  const actions = valActions(val, () => void changes++, {
    confirm: async () => true,
    permitted: () => personal.api.permitted(),
    generation: () => personal.api.generation(),
    readKeyStatus: personal.api.readKeyStatus,
    keys: personal.api.keys,
    use: personal.api.use,
    rename: personal.api.rename,
    enroll: enrollment(() => ({}) as never, personal.api),
    verify: personal.api.verify,
    exchange: personal.api.exchange,
  });
  const ask = createOwnCalls([val.table, actions], () => true);
  const call = (name: string, value: Record<string, unknown> = {}) =>
    ask(name, value, {
      wasClicked: () => true,
      page: { route: route.signal, project: null, isCurrent: () => true },
    });
  const send = (model: string, text: string) =>
    actions.chat.ask(
      { model, text, history: [] },
      () => true,
      new AbortController().signal,
      () => {}
    );
  const currentRound = async () => {
    const res = await call('val.switch');
    assert.ok(res.ok);
    const state = res.value as { is: string; round?: number };
    assert.notEqual(state.is, 'unavailable');
    assert.notEqual(state.is, 'signed-out');
    return state.round!;
  };
  /** Agrees in the profile that is in use, and adds this key to it. */
  const setUp = async (label: string) => {
    const given = { round: await currentRound(), version: NOTICE_VERSION };
    assert.ok((await call('val.accept', { ...given, agreed: true })).ok);
    activeKey = options.keys[label] ?? label;
    return call('val.enroll', { round: await currentRound() });
  };
  return {
    setUp,
    ownerKey,
    localKey,
    accountConsent,
    localConsent,
    personal,
    val,
    call,
    send,
    currentRound,
    setKey: (label: string) => {
      activeKey = options.keys[label] ?? label;
    },
    entries: () => entries,
    changes: () => changes,
    aborts: () => abortCount,
    watchSignal: () =>
      personal.api
        .session()
        ?.signal.addEventListener('abort', () => void abortCount++),
    close() {
      route.abort();
      personal.stop();
      val.dispose();
    },
  };
}

test('signed-out profile works end to end and persists across restart', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-signed-out-'));
  t.after(() => {
    setLocked(false);
    rmSync(root, { recursive: true, force: true });
  });
  const model = randomUUID();
  const localSecret = randomUUID();
  const seenAuth: string[] = [];
  mockValHttps(t, model, seenAuth);

  // First launch signed out: off by default, accept, enroll, list, send.
  const first = makeHarness(t, root, { keys: { local: localSecret } });
  first.setKey('local');
  first.val.follow(first.personal.follow(null, 0));
  const initial = await first.call('val.switch');
  assert.ok(initial.ok);
  assert.equal((initial.value as { is: string }).is, 'off');
  const r1 = await first.currentRound();
  assert.ok(
    (
      await first.call('val.accept', {
        round: r1,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok
  );
  const r2 = await first.currentRound();
  assert.deepEqual(await first.call('val.enroll', { round: r2 }), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.ok(existsSync(first.localConsent));
  assert.ok(existsSync(first.localKey));
  assert.equal(existsSync(first.accountConsent), false);
  assert.equal(existsSync(first.ownerKey), false);
  assert.deepEqual(await first.call('val.list', { round: r2 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const sent = await first.send(model, 'hello signed out');
  assert.equal((sent as { text: string }).text, replyTo(localSecret));
  first.close();

  // Restart while signed out: consent and key survive, no re-entry needed.
  const second = makeHarness(t, root, { keys: { local: localSecret } });
  second.val.follow(second.personal.follow(null, 0));
  const state = await second.call('val.switch');
  assert.ok(state.ok);
  assert.equal((state.value as { is: string; hasKey: boolean }).is, 'on');
  assert.equal((state.value as { is: string; hasKey: boolean }).hasKey, true);
  const r3 = await second.currentRound();
  assert.deepEqual(await second.call('val.verify', { round: r3 }), {
    ok: true,
    value: { kind: 'done' },
  });
  assert.deepEqual(await second.call('val.list', { round: r3 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const sentAgain = await second.send(model, 'after restart');
  assert.equal((sentAgain as { text: string }).text, replyTo(localSecret));
  assert.equal(second.entries(), 0);
  // Explicit withdrawal deletes only the signed-out files.
  assert.deepEqual(
    await second.call('val.withdraw', { round: r3, withKey: true }),
    { ok: true, value: 'done' }
  );
  assert.equal(existsSync(second.localConsent), false);
  assert.equal(existsSync(second.localKey), false);
  second.close();
});

test('signed-out profile stays isolated across sign-in, sign-out, expiry and account switch', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-isolation-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const model = randomUUID();
  const localSecret = randomUUID();
  const accountASecret = randomUUID();
  const seenAuth: string[] = [];
  mockValHttps(t, model, seenAuth);

  const h = makeHarness(t, root, {
    keys: { local: localSecret, a: accountASecret },
  });
  // Set up signed-out profile.
  h.setKey('local');
  h.val.follow(h.personal.follow(null, 0));
  const localRound0 = await h.currentRound();
  assert.ok(
    (
      await h.call('val.accept', {
        round: localRound0,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok
  );
  const localRound1 = await h.currentRound();
  assert.deepEqual(await h.call('val.enroll', { round: localRound1 }), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });

  // Sign in to Account A: must start off with no key; stale signed-out round refused.
  const future = Date.now() + 60_000;
  h.val.follow(h.personal.follow('account-a', future));
  const stateA0 = await h.call('val.switch');
  assert.ok(stateA0.ok);
  assert.equal((stateA0.value as { is: string }).is, 'off');
  assert.equal((await h.call('val.list', { round: localRound1 })).ok, false);
  const roundA0 = await h.currentRound();
  assert.notEqual(roundA0, localRound1);
  assert.ok(
    (
      await h.call('val.accept', {
        round: roundA0,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok
  );
  h.setKey('a');
  const roundA1 = await h.currentRound();
  assert.deepEqual(await h.call('val.enroll', { round: roundA1 }), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.deepEqual(await h.call('val.list', { round: roundA1 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const replyA = await h.send(model, 'from A');
  assert.equal((replyA as { text: string }).text, replyTo(accountASecret));
  const localConsentBefore = readFileSync(h.localConsent, 'utf8');
  const localKeyBefore = readFileSync(h.localKey);

  const accountConsentBefore = readFileSync(h.accountConsent, 'utf8');
  const ownerKeyBefore = readFileSync(h.ownerKey);

  // The ended session of Account A leads to the signed-out profile and deletes nothing.
  h.val.follow(h.personal.follow('account-a', Date.now() - 10));
  const stateLocalAfterExpiry = await h.call('val.switch');
  assert.ok(stateLocalAfterExpiry.ok);
  assert.equal((stateLocalAfterExpiry.value as { is: string }).is, 'on');
  assert.equal(
    (stateLocalAfterExpiry.value as { is: string; hasKey: boolean }).hasKey,
    true
  );
  assert.equal(readFileSync(h.accountConsent, 'utf8'), accountConsentBefore);
  assert.deepEqual(readFileSync(h.ownerKey), ownerKeyBefore);
  // Signed-out profile survives untouched and uses its own key only.
  assert.equal(readFileSync(h.localConsent, 'utf8'), localConsentBefore);
  assert.deepEqual(readFileSync(h.localKey), localKeyBefore);
  const localRound2 = await h.currentRound();
  assert.deepEqual(await h.call('val.list', { round: localRound2 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const replyLocal = await h.send(model, 'from local');
  assert.equal((replyLocal as { text: string }).text, replyTo(localSecret));

  // Account A renews its session: its own consent and key count again.
  h.val.follow(h.personal.follow('account-a', Date.now() + 60_000));
  assert.ok(h.val.mayUse());
  assert.equal((await h.call('val.list', { round: localRound2 })).ok, false);
  const roundA3 = await h.currentRound();
  assert.deepEqual(await h.call('val.list', { round: roundA3 }), {
    ok: true,
    value: { kind: 'done' },
  });
  assert.equal(seenAuth.at(-1), `Bearer ${accountASecret}`);

  // An end that nobody can tell is not an ended session: both profiles rest.
  h.val.follow(h.personal.follow('account-a', Number.NaN));
  assert.deepEqual(await h.call('val.switch'), {
    ok: true,
    value: { is: 'unavailable' },
  });
  assert.equal(h.val.mayUse(), false);
  assert.equal(h.val.context(), null);
  assert.equal(readFileSync(h.accountConsent, 'utf8'), accountConsentBefore);
  assert.deepEqual(readFileSync(h.ownerKey), ownerKeyBefore);
  assert.equal(readFileSync(h.localConsent, 'utf8'), localConsentBefore);
  assert.deepEqual(readFileSync(h.localKey), localKeyBefore);

  // Signing out after the session had ended still ends the consent of A, and
  // does not disturb the signed-out profile, which is in use already.
  h.val.follow(h.personal.follow('account-a', Date.now() - 10));
  assert.ok(existsSync(h.accountConsent));
  const localRound3 = await h.currentRound();
  h.val.follow(h.personal.follow(null, Number.NaN));
  assert.equal(existsSync(h.accountConsent), false);
  assert.ok(existsSync(h.ownerKey));
  assert.equal(await h.currentRound(), localRound3);
  assert.ok(h.val.mayUse());

  // Switching to Account B removes Account A's owner.key but leaves signed-out files intact.
  h.val.follow(h.personal.follow('account-b', Date.now() + 60_000));
  assert.equal(existsSync(h.ownerKey), false);
  assert.equal(readFileSync(h.localConsent, 'utf8'), localConsentBefore);
  assert.deepEqual(readFileSync(h.localKey), localKeyBefore);
  const stateB = await h.call('val.switch');
  assert.ok(stateB.ok);
  assert.equal((stateB.value as { is: string }).is, 'off');

  // Active Account A expiry timer switches cleanly to signed-out profile.
  const soon = Date.now() + 80;
  h.val.follow(h.personal.follow('account-a', soon));
  const roundA2 = await h.currentRound();
  assert.ok(
    (
      await h.call('val.accept', {
        round: roundA2,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok
  );
  await new Promise((resolve) => setTimeout(resolve, 140));
  const afterTimer = await h.call('val.switch');
  assert.ok(afterTimer.ok);
  assert.equal((afterTimer.value as { is: string }).is, 'on');
  assert.equal(h.val.context()?.saved, true);
  assert.equal(existsSync(h.accountConsent), true);
  h.close();
});

test('a session that ends while it is being followed never mixes two profiles', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-boundary-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const accountASecret = randomUUID();
  const seenAuth: string[] = [];
  mockValHttps(t, randomUUID(), seenAuth);
  const h = makeHarness(t, root, { keys: { a: accountASecret } });
  t.after(() => h.close());
  const accept = async () => {
    const given = { round: await h.currentRound(), version: NOTICE_VERSION };
    assert.ok((await h.call('val.accept', { ...given, agreed: true })).ok);
  };
  // Both profiles have accepted, and only the account has a key.
  h.val.follow(h.personal.follow(null, Number.NaN));
  await accept();
  h.val.follow(h.personal.follow('account-a', Date.now() + 60_000));
  await accept();
  h.setKey('a');
  assert.deepEqual(
    await h.call('val.enroll', { round: await h.currentRound() }),
    { ok: true, value: { kind: 'done', answer: 'accepted', connected: true } }
  );
  assert.deepEqual(seenAuth.splice(0), [`Bearer ${accountASecret}`]);
  h.val.follow(h.personal.follow(null, Number.NaN));
  const ownerKey = readFileSync(h.ownerKey);

  // The first look at the clock comes before the end, and each later one after it.
  const until = Date.now() + 1000;
  let looks = 0;
  const clock = t.mock.method(Date, 'now', () =>
    looks++ ? until + 1 : until - 1
  );
  const followed = h.personal.follow('account-a', until);
  h.val.follow(followed);
  assert.ok(looks > 0);
  // Whatever counts now, the agreement and the key are of the same profile.
  assert.equal(followed, 'account-a');
  assert.equal(h.val.context(), null);
  assert.equal(h.val.mayUse(), false);
  assert.equal(h.personal.api.hasKey(null), false);
  await new Promise((resolve) => setTimeout(resolve, 20));
  clock.mock.restore();
  const local = h.val.context();
  assert.ok(local?.on);
  assert.equal(local.saved, false);
  assert.equal(h.personal.api.hasKey('account-a'), false);
  assert.deepEqual(readFileSync(h.ownerKey), ownerKey);
  assert.deepEqual(seenAuth, []);
});

test('an ended session is noticed within a minute when its timer comes late', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-late-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const h = makeHarness(t, root, { keys: {} });
  t.after(() => h.close());
  const start = Date.now();
  let now = start;
  t.mock.method(Date, 'now', () => now);
  t.mock.timers.enable({ apis: ['setTimeout'] });
  h.val.follow(h.personal.follow('account-a', start + 3_600_000));
  assert.ok(h.personal.api.session());
  t.mock.timers.tick(60_000);
  assert.ok(h.personal.api.session());
  // The clock passes the end, and the timers know nothing of it.
  now = start + 3_600_001;
  assert.equal(h.personal.api.session(), null);
  const before = h.changes();
  t.mock.timers.tick(60_000);
  assert.ok(h.personal.api.session());
  assert.equal(h.val.context()?.saved, false);
  assert.ok(h.changes() > before);
});

test('a key typed for one profile is saved for no other', async (t) => {
  for (const [from, to] of [
    [null, 'account-a'],
    ['account-a', null],
  ] as const) {
    const root = mkdtempSync(join(tmpdir(), 'val-entering-'));
    t.after(() => rmSync(root, { recursive: true, force: true }));
    const until = Date.now() + 60_000;
    let wasClosed = false;
    const h = makeHarness(t, root, {
      keys: {},
      whileEntering(signal) {
        h.val.follow(h.personal.follow(to, until));
        wasClosed = signal.aborted;
      },
    });
    t.after(() => h.close());
    h.val.follow(h.personal.follow(from, until));
    const answer = await h.setUp(randomUUID());
    assert.notDeepEqual(answer, { ok: true, value: { kind: 'done' } });
    assert.equal(h.entries(), 1);
    assert.ok(wasClosed);
    assert.equal(existsSync(h.localKey), false);
    assert.equal(existsSync(h.ownerKey), false);
    assert.equal(h.personal.api.hasKey(to), false);
  }
});

test('a restart keeps all four files apart, also when the key files were exchanged', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-restart-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const keys = { local: randomUUID(), a: randomUUID() };
  const seenAuth: string[] = [];
  mockValHttps(t, randomUUID(), seenAuth);
  const done = { ok: true, value: { kind: 'done' } };
  const connected = {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  };
  const until = Date.now() + 60_000;
  const start = (person: string | null | undefined, end: number) => {
    const h = makeHarness(t, root, { keys });
    t.after(() => h.close());
    h.val.follow(h.personal.follow(person, end));
    return h;
  };
  const list = async (h: ReturnType<typeof start>) =>
    h.call('val.list', { round: await h.currentRound() });

  const first = start(null, 0);
  assert.deepEqual(await first.setUp('local'), connected);
  first.val.follow(first.personal.follow('account-a', until));
  assert.deepEqual(await first.setUp('a'), connected);
  assert.deepEqual(seenAuth.splice(0), [
    `Bearer ${keys.local}`,
    `Bearer ${keys.a}`,
  ]);
  first.close();
  const files = () =>
    [
      first.accountConsent,
      first.ownerKey,
      first.localConsent,
      first.localKey,
    ].map((path) => readFileSync(path, 'base64'));
  const before = files();

  // The session ended while the app was closed: the signed-out profile counts.
  const ended = start('account-a', Date.now() - 1);
  assert.deepEqual(await list(ended), done);
  assert.deepEqual(seenAuth, [`Bearer ${keys.local}`]);
  ended.close();
  // The sign-in cannot be read: neither counts.
  const unread = start(undefined, 0);
  assert.equal(unread.val.context(), null);
  assert.equal((await unread.call('val.list', { round: 0 })).ok, false);
  unread.close();
  assert.deepEqual(files(), before);

  // Each key file stands in the place of the other, and is used by nobody.
  renameSync(first.ownerKey, `${first.ownerKey}.x`);
  renameSync(first.localKey, first.ownerKey);
  renameSync(`${first.ownerKey}.x`, first.localKey);
  for (const [person, end] of [
    ['account-a', until],
    ['account-a', Date.now() - 1],
  ] as const) {
    const h = start(person, end);
    assert.notDeepEqual(await list(h), done);
    h.close();
  }
  assert.equal(seenAuth.length, 1);
});

test('lasting cookie read error pauses Val with unavailable state until retry succeeds', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-read-error-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  let failRead = true;
  let retryCalls = 0;
  let watcher: ReturnType<typeof watchSignIn> | undefined;
  let nextSettle = Promise.withResolvers<void>();
  const waitSettle = () => {
    const p = nextSettle.promise;
    return p;
  };
  const h = makeHarness(t, root, {
    keys: { local: randomUUID() },
    onRetry: () => {
      retryCalls++;
      watcher?.retry();
    },
  });
  watcher = watchSignIn({
    read: async () => {
      if (failRead) throw new Error('cookie store unavailable');
      return [];
    },
    onChanging() {
      h.personal.changing();
    },
    onSettled(next) {
      h.val.follow(h.personal.follow(next ? next.person : next, 0));
      const done = nextSettle;
      nextSettle = Promise.withResolvers<void>();
      done.resolve();
    },
  });
  await waitSettle();
  const unavailable = await h.call('val.switch');
  assert.deepEqual(unavailable, { ok: true, value: { is: 'unavailable' } });
  assert.equal(
    (
      await h.call('val.accept', {
        round: 0,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok,
    false
  );
  assert.equal(existsSync(h.localKey), false);
  assert.equal(existsSync(h.ownerKey), false);

  // Retrying while read still fails stays unavailable.
  const firstRetry = waitSettle();
  const retryStillBad = await h.call('val.retry');
  assert.deepEqual(retryStillBad, { ok: true, value: { is: 'unavailable' } });
  await firstRetry;
  assert.equal(retryCalls, 1);
  assert.deepEqual(await h.call('val.switch'), {
    ok: true,
    value: { is: 'unavailable' },
  });

  // Once the cookie store responds with no cookies, retry enters signed-out profile.
  failRead = false;
  const secondRetry = waitSettle();
  await h.call('val.retry');
  await secondRetry;
  const recovered = await h.call('val.switch');
  assert.ok(recovered.ok);
  assert.equal((recovered.value as { is: string }).is, 'off');
  h.close();
});

test('profile switch cancels an in-flight request and never delivers its reply to the new profile', async (t) => {
  const root = mkdtempSync(join(tmpdir(), 'val-inflight-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const model = randomUUID();
  const localSecret = randomUUID();
  const seenAuth: string[] = [];
  let finishStream!: (text: string) => void;
  let started!: () => void;
  const postStarted = new Promise<void>((resolve) => {
    started = resolve;
  });
  mockValHttps(t, model, seenAuth, {
    onPostStart(send) {
      finishStream = send;
      started();
    },
  });
  const h = makeHarness(t, root, { keys: { local: localSecret } });
  h.setKey('local');
  h.val.follow(h.personal.follow(null, 0));
  const r0 = await h.currentRound();
  assert.ok(
    (
      await h.call('val.accept', {
        round: r0,
        version: NOTICE_VERSION,
        agreed: true,
      })
    ).ok
  );
  const r1 = await h.currentRound();
  assert.deepEqual(await h.call('val.enroll', { round: r1 }), {
    ok: true,
    value: { kind: 'done', answer: 'accepted', connected: true },
  });
  assert.deepEqual(await h.call('val.list', { round: r1 }), {
    ok: true,
    value: { kind: 'done' },
  });
  h.watchSignal();
  const inFlight = h.send(model, 'before sign-in');
  await postStarted;
  // Switch to Account A while the signed-out request is streaming.
  h.val.follow(h.personal.follow('account-a', Date.now() + 60_000));
  finishStream('leaked reply from signed-out');
  const result = await inFlight;
  assert.equal(result.kind, 'uncertain');
  assert.equal(h.aborts(), 1);
  assert.deepEqual(await h.call('val.catalogue'), { ok: true, value: null });
  h.close();
});
