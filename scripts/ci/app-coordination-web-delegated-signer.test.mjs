// A Web-delegated Worker holds no accept-only slot, so `switch ... next` reads
// what it serves and refuses unless that is one build containing its floor.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { COORDINATION_WEB_DELEGATED } from './app-coordination-inventory.mjs';
import {
  buildInfoCommit,
  delegatedCommit,
  webDelegatedCommit,
} from './shared-secret-api.mjs';
import { gitContains } from './shared-secret.mjs';
import { CLOUDFLARE_ACCOUNT_ID } from './shared-secret-targets.mjs';

const {
  worker: name,
  buildInfo,
  appName,
  floor,
  account,
  proof,
} = COORDINATION_WEB_DELEGATED.shortener;
const VERSION = '00000000-0000-4000-8000-000000000001';
const OTHER = '00000000-0000-4000-8000-000000000002';
const DEPLOYMENT = '00000000-0000-4000-8000-0000000000d1';
const COMMIT = 'a'.repeat(40);
const NOW = Date.parse('2026-12-17T00:00:00Z');

/** A settled deployment serving `versions`, unless `extra` says otherwise. */
const deployed = (versions, extra = {}) => ({
  id: DEPLOYMENT,
  created_on: '2026-12-16T23:00:00Z',
  versions,
  ...extra,
});
const whole = (extra) =>
  deployed([{ version_id: VERSION, percentage: 100 }], extra);

/**
 * Cloudflare and build-info double. `deployments` lists the active deployment
 * per read (the last repeats); `info(n)` answers the n-th build-info read.
 */
function provider({
  deployments = [whole()],
  info = () => Response.json({ appName, commitHash: COMMIT }),
} = {}) {
  const reads = [];
  const nonces = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    if (href.startsWith(`${buildInfo}?`)) {
      // Build-info is public: no Cloudflare token goes to it, and each read
      // carries a fresh nonce so no cache answers for it.
      assert.equal(init.headers?.authorization, undefined);
      assert.equal(init.redirect, 'error');
      nonces.push(new URL(href).searchParams.get('nonce'));
      return info(nonces.length);
    }
    assert.ok(href.endsWith(`/scripts/${name}/deployments`), href);
    const deployment =
      deployments[Math.min(reads.length, deployments.length - 1)];
    reads.push(href);
    return Response.json({ result: { deployments: [deployment] } });
  };
  return { fetchImpl, reads, nonces };
}

const read = (options) =>
  webDelegatedCommit({
    token: 't',
    name,
    buildInfo,
    appName,
    now: () => NOW,
    ...options,
  });

test('the inventory records a public build-info, its app and a full floor', () => {
  assert.equal(name, 'tuturuuu-shortener');
  assert.match(buildInfo, /^https:\/\/[^/?]+\/api\/build-info$/u);
  assert.equal(appName, 'shortener');
  assert.match(floor, /^[0-9a-f]{40}$/u);
  // ttr.gg is served from Skora Personal, outside the switch token's account.
  assert.equal(account, 'cd77f63702c0be69f64eef36e02563a3');
  assert.notEqual(account, CLOUDFLARE_ACCOUNT_ID);
  assert.equal(proof, 'build-info');
});

test('one settled version at 100% and agreeing build-info yield its commit', async () => {
  const fake = provider({
    deployments: [
      deployed([
        { version_id: VERSION, percentage: 100 },
        { version_id: OTHER, percentage: 0 },
      ]),
    ],
  });
  assert.equal(await read(fake), COMMIT);
  // The deployment is read before and after two build-info reads.
  assert.equal(fake.reads.length, 2);
  assert.equal(fake.nonces.length, 2);
  assert.notEqual(fake.nonces[0], fake.nonces[1]);
  assert.match(fake.nonces[0], /^[0-9a-f-]{36}$/u);
});

test('each unproven serving state is refused', async () => {
  const answer = (body) => () => Response.json(body);
  const cases = [
    // Unreadable build-info.
    [{ info: () => new Response('oops', { status: 500 }) }, /unreadable/u],
    [{ info: () => new Response('<html>', { status: 200 }) }, /unreadable/u],
    [{ info: () => Promise.reject(new TypeError('redirect')) }, /unreadable/u],
    [{ info: answer(null) }, /unreadable/u],
    // Another app answers.
    [
      { info: answer({ appName: 'web', commitHash: COMMIT }) },
      /not shortener/u,
    ],
    [{ info: answer({ commitHash: COMMIT }) }, /not shortener/u],
    // No full commit.
    [{ info: answer({ appName, commitHash: 'abc1234' }) }, /names no commit/u],
    [{ info: answer({ appName }) }, /names no commit/u],
    // Two reads disagree.
    [
      {
        info: (n) =>
          Response.json({
            appName,
            commitHash: n === 1 ? COMMIT : 'b'.repeat(40),
          }),
      },
      /answered with two commits/u,
    ],
    // Not one version at 100%.
    [
      {
        deployments: [
          deployed([
            { version_id: VERSION, percentage: 90 },
            { version_id: OTHER, percentage: 10 },
          ]),
        ],
      },
      /does not serve one version at 100%/u,
    ],
    [
      { deployments: [deployed([{ version_id: VERSION, percentage: 50 }])] },
      /does not serve one version at 100%/u,
    ],
    [{ deployments: [deployed([])] }, /does not serve one version at 100%/u],
    [
      { deployments: [deployed([{ version_id: 'v1', percentage: 100 }])] },
      /does not serve one version at 100%/u,
    ],
    [{ deployments: [whole({ id: 'd1' })] }, /does not serve one version/u],
    // Edges may still answer for the deployment this one replaced.
    [
      { deployments: [whole({ created_on: '2026-12-16T23:55:00Z' })] },
      /deployment is not yet 10 minutes old/u,
    ],
    [
      { deployments: [whole({ created_on: undefined })] },
      /deployment is not yet 10 minutes old/u,
    ],
    // A deploy, or a swap away and back, lands while build-info is read.
    [
      {
        deployments: [
          whole(),
          deployed([{ version_id: OTHER, percentage: 100 }]),
        ],
      },
      /changed its serving deployment/u,
    ],
    [
      {
        deployments: [
          whole(),
          whole({ id: '00000000-0000-4000-8000-0000000000d2' }),
        ],
      },
      /changed its serving deployment/u,
    ],
  ];
  for (const [options, message] of cases)
    await assert.rejects(read(provider(options)), message);
});

/** Build-info answers for the other-account proof; `served(n)` heads read n. */
function publicInfo({
  served = () => `${name}@${VERSION}`,
  body = () => ({ appName, commitHash: COMMIT }),
} = {}) {
  const calls = [];
  const fetchImpl = async (url, init = {}) => {
    const href = String(url);
    calls.push(href);
    // Nothing but the public build-info is read, and no token goes to it.
    assert.ok(href.startsWith(`${buildInfo}?nonce=`), href);
    assert.equal(init.headers?.authorization, undefined);
    assert.equal(init.redirect, 'error');
    const value = served(calls.length);
    return Response.json(body(calls.length), {
      headers: value === null ? {} : { 'x-tuturuuu-worker-version': value },
    });
  };
  return { fetchImpl, calls };
}

const fromBuildInfo = (options) =>
  delegatedCommit({
    token: 't',
    name,
    buildInfo,
    appName,
    account,
    proof,
    ...options,
  });

test('a Worker on another account is proven from two build-info answers of one version', async () => {
  const fake = publicInfo();
  assert.equal(await fromBuildInfo(fake), COMMIT);
  assert.equal(fake.calls.length, 2);
  assert.equal(
    await buildInfoCommit({ name, buildInfo, appName, ...publicInfo() }),
    COMMIT
  );
});

test('each unproven build-info answer is refused', async () => {
  const cases = [
    // The answer does not come from a version of this Worker.
    [
      { served: () => null },
      /did not come from a version of tuturuuu-shortener/u,
    ],
    [
      { served: () => `tuturuuu-web@${VERSION}` },
      /did not come from a version/u,
    ],
    // A foreign Worker whose name is as long as this one's.
    [
      { served: () => `${'x'.repeat(name.length)}@${VERSION}` },
      /did not come from a version/u,
    ],
    [{ served: () => `${name}@v1` }, /did not come from a version/u],
    [
      { served: () => `${name}-staging@${VERSION}` },
      /did not come from a version/u,
    ],
    [
      { served: (n) => (n === 2 ? null : `${name}@${VERSION}`) },
      /did not come from a version/u,
    ],
    // A deploy lands between the two reads.
    [
      { served: (n) => `${name}@${n === 1 ? VERSION : OTHER}` },
      /answered from two builds/u,
    ],
    [
      {
        body: (n) => ({
          appName,
          commitHash: n === 1 ? COMMIT : 'b'.repeat(40),
        }),
      },
      /answered from two builds/u,
    ],
    // Another app, or no full commit.
    [
      { body: () => ({ appName: 'web', commitHash: COMMIT }) },
      /not shortener/u,
    ],
    [{ body: () => ({ appName, commitHash: 'abc1234' }) }, /names no commit/u],
  ];
  for (const [options, message] of cases)
    await assert.rejects(fromBuildInfo(publicInfo(options)), message);
  // An unreachable or failing endpoint.
  for (const fetchImpl of [
    () => Promise.reject(new TypeError('fetch failed')),
    () => Promise.resolve(new Response('busy', { status: 503 })),
  ])
    await assert.rejects(fromBuildInfo({ fetchImpl }), /unreadable/u);
});

test('only the reviewed pairings of account and proof are accepted', async () => {
  const none = () => assert.fail('no read for a refused pairing');
  for (const [pairing, message] of [
    [
      { account: CLOUDFLARE_ACCOUNT_ID, proof: 'build-info' },
      /not a reviewed pairing/u,
    ],
    [{ account: undefined, proof: 'build-info' }, /not a reviewed pairing/u],
    [{ account: 'cd77f637', proof: 'build-info' }, /not a reviewed pairing/u],
    [{ account, proof: undefined }, /not a reviewed pairing/u],
    [{ account, proof: 'deployments' }, /not a reviewed pairing/u],
  ])
    assert.throws(
      () =>
        delegatedCommit({
          token: 't',
          name,
          buildInfo,
          appName,
          fetchImpl: none,
          ...pairing,
        }),
      message
    );
  // A Worker on the switch token's account keeps the deployment read.
  for (const pairing of [{}, { account: CLOUDFLARE_ACCOUNT_ID }]) {
    const fake = provider();
    assert.equal(
      await delegatedCommit({
        token: 't',
        name,
        buildInfo,
        appName,
        now: () => NOW,
        ...fake,
        ...pairing,
      }),
      COMMIT
    );
    assert.equal(fake.reads.length, 2);
  }
});

test('containment is read from git and fails closed', () => {
  const repo = mkdtempSync(join(tmpdir(), 'web-delegated-floor-'));
  try {
    const git = (...args) => {
      const result = spawnSync('git', args, { cwd: repo, encoding: 'utf8' });
      assert.equal(result.status, 0, result.stderr);
      return result.stdout.trim();
    };
    git('init', '-q');
    const commit = (message) => {
      writeFileSync(join(repo, 'file'), message);
      git('add', 'file');
      git(
        '-c',
        'user.name=t',
        '-c',
        'user.email=t@example.com',
        'commit',
        '-qm',
        message
      );
      return git('rev-parse', 'HEAD');
    };
    const base = commit('base');
    const later = commit('later');
    assert.equal(gitContains(base, later, repo), true);
    assert.equal(gitContains(later, later, repo), true);
    assert.equal(gitContains(later, base, repo), false);
    // An object the checkout lacks, or a malformed SHA, is not containment.
    assert.equal(gitContains(base, 'b'.repeat(40), repo), false);
    assert.equal(gitContains(base, later.slice(0, 12), repo), false);
    assert.equal(gitContains('--all', later, repo), false);
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
});
