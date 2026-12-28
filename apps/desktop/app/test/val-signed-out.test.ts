import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { EventEmitter } from 'node:events';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import https from 'node:https';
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

function fakeCrypto(name: string) {
  return {
    isEncryptionAvailable: () => true,
    encryptStringAsync: async (clear: string) =>
      Buffer.from(`sealed:${name}:${Buffer.from(clear).toString('base64')}`),
    decryptStringAsync: async (sealed: Buffer) => {
      const prefix = `sealed:${name}:`;
      const text = sealed.toString('utf8');
      assert.ok(text.startsWith(prefix), 'unexpected ciphertext');
      return {
        result: Buffer.from(text.slice(prefix.length), 'base64').toString('utf8'),
      };
    },
  };
}

function makeHarness(
  t: test.TestContext,
  root: string,
  options: {
    keys: Record<string, string>;
    onRetry?: () => void;
    onRequest?: (
      options: https.RequestOptions,
      body: string | undefined,
      respond: (
        list: boolean,
        send: (chunk: string) => void,
        done: () => void
      ) => void
    ) => void;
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
    prepare: async () => true,
    allowed: () => true,
    admit: async () => true,
    enter: async (_parent, signal) => {
      entries++;
      if (signal.aborted) return null;
      return Buffer.from(activeKey);
    },
    onExpired() {
      valRef?.follow(null);
      changes++;
    },
  });
  const val = startVal(accountConsent, () => void (changes++), personal.api, {
    localPath: localConsent,
    onRetry: options.onRetry,
  });
  valRef = val;
  const actions = valActions(val, () => void (changes++), {
    confirm: async () => true,
    permitted: () => personal.api.permitted(),
    generation: () => personal.api.generation(),
    readKeyStatus: (s, sig) => personal.api.readKeyStatus(s, sig),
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
  const currentRound = async () => {
    const res = await call('val.switch');
    assert.ok(res.ok);
    const state = res.value as { is: string; round?: number };
    assert.notEqual(state.is, 'unavailable');
    assert.notEqual(state.is, 'signed-out');
    return state.round!;
  };
  return {
    ownerKey,
    localKey,
    accountConsent,
    localConsent,
    personal,
    val,
    call,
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
        ?.signal.addEventListener('abort', () => void (abortCount++)),
    close() {
      route.abort();
      personal.stop();
      val.dispose();
    },
  };
}

function mockValHttps(
  t: test.TestContext,
  model: string,
  seenAuth: string[],
  hooks?: {
    onPostStart?: (finish: (text: string) => void, req: EventEmitter) => void;
  }
) {
  t.mock.method(https, 'request', (options: https.RequestOptions) => {
    assert.equal(options.hostname, 'val.rmit.edu.au');
    const auth = String(Reflect.get(options.headers!, 'Authorization'));
    seenAuth.push(auth);
    let destroyed = false;
    const req = Object.assign(new EventEmitter(), {
      destroy() {
        destroyed = true;
        req.emit('close');
      },
      end(body?: string) {
        const list = options.method === 'GET';
        const res = Object.assign(new EventEmitter(), {
          destroy() {
            destroyed = true;
          },
          statusCode: 200,
          headers: {
            'content-type': list ? 'application/json' : 'text/event-stream',
          },
        });
        req.emit('response', res);
        if (list) {
          assert.equal(body, undefined);
          res.emit(
            'data',
            Buffer.from(
              JSON.stringify({
                data: [{ id: model, info: { base_model_id: null } }],
              })
            )
          );
          res.emit('end');
          return;
        }
        assert.equal(JSON.parse(body!).model, model);
        const send = (text: string) => {
          if (destroyed) return;
          res.emit(
            'data',
            Buffer.from(
              'data: ' +
                JSON.stringify({
                  choices: [{ delta: { content: text }, finish_reason: 'stop' }],
                }) +
                '\n\ndata: [DONE]\n\n'
            )
          );
        };
        if (hooks?.onPostStart) {
          hooks.onPostStart(send, req);
          return;
        }
        send(`reply:${auth.slice(7)}`);
      },
    });
    return req;
  });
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
    value: { kind: 'done' },
  });
  assert.ok(existsSync(first.localConsent));
  assert.ok(existsSync(first.localKey));
  assert.equal(existsSync(first.accountConsent), false);
  assert.equal(existsSync(first.ownerKey), false);
  assert.deepEqual(await first.call('val.list', { round: r2 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const sent = await first.call('val.review', {
    round: r2,
    model,
    text: 'hello signed out',
  });
  assert.ok(sent.ok);
  assert.equal((sent.value as { text: string }).text, `reply:${localSecret}`);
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
  const sentAgain = await second.call('val.review', {
    round: r3,
    model,
    text: 'after restart',
  });
  assert.ok(sentAgain.ok);
  assert.equal(
    (sentAgain.value as { text: string }).text,
    `reply:${localSecret}`
  );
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
    value: { kind: 'done' },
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
    value: { kind: 'done' },
  });
  assert.deepEqual(await h.call('val.list', { round: roundA1 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const replyA = await h.call('val.review', {
    round: roundA1,
    model,
    text: 'from A',
  });
  assert.ok(replyA.ok);
  assert.equal((replyA.value as { text: string }).text, `reply:${accountASecret}`);
  const localConsentBefore = readFileSync(h.localConsent, 'utf8');
  const localKeyBefore = readFileSync(h.localKey);

  // Already-expired session for Account A routes to signed-out profile and clears val.json.
  h.val.follow(h.personal.follow('account-a', Date.now() - 10));
  const stateLocalAfterExpiry = await h.call('val.switch');
  assert.ok(stateLocalAfterExpiry.ok);
  assert.equal((stateLocalAfterExpiry.value as { is: string }).is, 'on');
  assert.equal(
    (stateLocalAfterExpiry.value as { is: string; hasKey: boolean }).hasKey,
    true
  );
  // Existing account cleanup rule preserved: val.json cleared, owner.key kept.
  assert.equal(existsSync(h.accountConsent), false);
  assert.equal(existsSync(h.ownerKey), true);
  // Signed-out profile survives untouched and uses its own key only.
  assert.equal(readFileSync(h.localConsent, 'utf8'), localConsentBefore);
  assert.deepEqual(readFileSync(h.localKey), localKeyBefore);
  const localRound2 = await h.currentRound();
  assert.deepEqual(await h.call('val.list', { round: localRound2 }), {
    ok: true,
    value: { kind: 'done' },
  });
  const replyLocal = await h.call('val.review', {
    round: localRound2,
    model,
    text: 'from local',
  });
  assert.ok(replyLocal.ok);
  assert.equal(
    (replyLocal.value as { text: string }).text,
    `reply:${localSecret}`
  );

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
  assert.equal(existsSync(h.accountConsent), false);
  h.close();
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
    value: { kind: 'done' },
  });
  assert.deepEqual(await h.call('val.list', { round: r1 }), {
    ok: true,
    value: { kind: 'done' },
  });
  h.watchSignal();
  const inFlight = h.call('val.review', {
    round: r1,
    model,
    text: 'before sign-in',
  });
  await postStarted;
  // Switch to Account A while the signed-out request is streaming.
  h.val.follow(h.personal.follow('account-a', Date.now() + 60_000));
  finishStream('leaked reply from signed-out');
  const result = await inFlight;
  assert.ok(result.ok);
  assert.equal((result.value as { kind: string }).kind, 'uncertain');
  assert.equal(h.aborts(), 1);
  assert.equal(
    (await h.call('val.catalogue')).ok ? (await h.call('val.catalogue')).value : null,
    null
  );
  h.close();
});
