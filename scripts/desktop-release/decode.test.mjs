import { fixtureTools } from './fixture-tools.mjs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import { ledger } from './ledger.mjs';
import { generateKeyPairSync, sign } from 'node:crypto';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mkdtempSync, writeFileSync, rmSync } from 'node:fs';
import { nativeContract } from '../../apps/desktop/app/src/main/engine/contract.ts';
import { digest } from './stable-checkpoint.mjs';
import { memoryStore } from './producer.mjs';
test('synthetic age decode and spend', async (t) => {
  const tools = fixtureTools(t);
  if (!tools) return;
  const folder = mkdtempSync(join(tmpdir(), 'canary-fixture-'));
  t.after(() => rmSync(folder, { recursive: true }));
  const bytes = Buffer.from('synthetic-only');
  const record = {
    commit: 'a'.repeat(40),
    target: 'darwin-arm64',
    size: bytes.length,
    sha256: digest(bytes),
    contract: nativeContract,
  };
  const path = folder + '/lumen-darwin-arm64';
  writeFileSync(path, bytes);
  writeFileSync(path + '.json', JSON.stringify(record));
  const { contract, ...pin } = record;
  const selection = {
    channel: 'canary',
    checkpointSha256: 'b'.repeat(64),
    source: 'c'.repeat(40),
    tree: 'd'.repeat(40),
    parentSha256: 'e'.repeat(64),
    engine: { ...pin, lumenFormat: '23' },
  };
  const { agePath, ageDigest, keygen } = tools;
  const opts = {
    stdio: ['pipe', 'pipe', 'pipe'],
    env: { PATH: '/usr/bin:/bin' },
    timeout: 10000,
  };
  const exec = cp.execFileSync;
  const identity = exec(keygen, [], opts);
  t.after(() => identity.fill(0));
  const recipient = exec(keygen, ['-y'], { ...opts, input: identity })
    .toString()
    .trim();
  const policy = {
    folder,
    recipient,
    recipientSha256: digest(recipient),
    agePath,
    ageDigest,
  };
  const git = (...a) =>
    exec('/usr/bin/git', ['-C', folder, ...a], opts)
      .toString()
      .trim();
  git('init', '-q');
  selection.tree = git('mktree');
  selection.source = selection.tree;
  const stub = {
    target: {
      target: record.target,
      sha: selection.source,
      tree: selection.tree,
      reviewedSource: selection.tree,
      engineSource: record.commit,
      engineBytes: bytes.length,
      engineSha256: record.sha256,
      engineFormat: 23,
    },
    dev: {
      channel: 'dev',
      build: 'fixture',
      appAsarSha256: selection.parentSha256,
    },
  };
  let spent = false,
    launches = 0,
    now = 100;
  cp.execFileSync = (tool, args, options) => {
    if (tool === agePath && args[0] === '-d') {
      assert(spent, 'decrypt before spend');
      launches++;
    }
    return exec(tool, args, options);
  };
  syncBuiltinESMExports();
  t.after(() => {
    cp.execFileSync = exec;
    syncBuiltinESMExports();
  });
  const hooks = registerHooks({
    resolve(spec, ctx, next) {
      if (
        ctx.parentURL?.endsWith('/checkpoint-receipt.mjs') ||
        ctx.parentURL?.endsWith('/producer.mjs?synthetic') ||
        ctx.parentURL?.endsWith('/issuer.mjs?synthetic') ||
        ctx.parentURL?.endsWith('/checkpoint-selection.mjs?synthetic')
      ) {
        if (spec === './stable-checkpoint.mjs')
          return {
            shortCircuit: true,
            url:
              'data:text/javascript,' +
              encodeURIComponent(
                'export {digest} from ' +
                  JSON.stringify(new URL(spec, import.meta.url).href) +
                  ';export const checkpoint=()=>(' +
                  JSON.stringify(stub) +
                  '),release={releaseBuild:"fixture"},checkpointSha256="' +
                  selection.checkpointSha256 +
                  '";'
              ),
          };
        if (spec === './stable-source.mjs')
          return {
            shortCircuit: true,
            url: 'data:text/javascript,export function verifyTrees(){}',
          };
        if (spec === './checkpoint-selection.mjs')
          return next(spec + '?synthetic', ctx);
      }
      return next(spec, ctx);
    },
  });
  const { verifyOffline } = await import('./checkpoint-receipt.mjs');
  const { offlineProducer } = await import('./producer.mjs?synthetic');
  const { offlineIssuer } = await import('./issuer.mjs?synthetic');
  hooks.deregister();
  assert.ok(
    /^age1pq1[a-z0-9]{1952}$/u.test(recipient),
    'expected hybrid recipient'
  );
  const inputs = { dir: folder, repo: folder };
  for (const bad of [recipient.slice(0, -1), recipient + 'x'])
    assert.throws(
      () =>
        offlineProducer(
          {
            ...inputs,
            ...policy,
            recipient: bad,
            recipientSha256: digest(bad),
          },
          memoryStore()
        ),
      /invalid recipient/
    );
  const { publicKey: issuer, privateKey } = generateKeyPairSync('ed25519');
  const clock = () => now;
  const file = folder + '/ledger.db';
  const writer = ledger(file, clock),
    reader = ledger(file, clock);
  t.after(() => {
    writer.close();
    reader.close();
  });
  for (const mode of [
    'ok',
    'bad-age',
    'target',
    'bytes',
    'expired',
    'during',
  ]) {
    now = 100;
    spent = false;
    const before = launches;
    const store = memoryStore();
    let proposal = offlineProducer({ ...inputs, ...policy }, store);
    if (['bad-age', 'target', 'bytes'].includes(mode)) {
      const meta =
        mode === 'target' ? { ...record, target: 'linux-x64' } : record;
      const frame = Buffer.concat([
        Buffer.from(JSON.stringify(meta) + '\n'),
        mode === 'bytes' ? Buffer.alloc(bytes.length) : bytes,
      ]);
      const ciphertext = exec(agePath, ['-r', recipient], {
        ...opts,
        input: frame,
      });
      if (mode === 'bad-age') ciphertext[ciphertext.length - 1] ^= 1;
      const sha256 = digest(ciphertext);
      proposal = {
        ...proposal,
        size: ciphertext.length,
        sha256,
        objectKey: 'sha256/' + sha256,
      };
      store.create(proposal.objectKey, { metadata: proposal, ciphertext });
    }
    const { packet, challenge } = await offlineIssuer(proposal, {
      ...inputs,
      issuer,
      clock,
      read: store.read,
      issue: writer.issue,
      sign: (b) => sign(null, b, privateKey),
      ageDigest,
      recipientSha256: policy.recipientSha256,
    });
    const run = () =>
      verifyOffline(packet, {
        dir: folder,
        repo: folder,
        issuer,
        challenge,
        clock,
        agePath,
        ageDigest,
        identity,
        consume: (...a) => {
          const ok = reader.consume(...a);
          if (ok) spent = true;
          if (mode === 'during') now = 300100;
          return ok;
        },
      });
    if (mode === 'expired') now = 300100;
    if (mode === 'ok') assert.deepEqual((await run()).engineBytes, bytes);
    else
      await assert.rejects(run(), (e) =>
        mode === 'bad-age'
          ? Number.isInteger(e.status) && e.status > 0
          : /expired|during/.test(mode)
            ? e.message.includes('invalid window')
            : e.message.includes('Unexpected shared engine')
      );
    assert.equal(spent, mode !== 'expired');
    assert.equal(
      launches - before,
      ['expired', 'during'].includes(mode) ? 0 : 1
    );
    if (spent) {
      now = 101;
      const n = launches;
      await assert.rejects(run(), /challenge unavailable/);
      assert.equal(launches, n);
    }
    t.diagnostic(mode + ' passed');
  }
});
import cp from 'node:child_process';

import { registerHooks, syncBuiltinESMExports } from 'node:module';
