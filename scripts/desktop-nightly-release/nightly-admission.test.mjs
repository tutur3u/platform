import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { assertLock, decide, signers } from './approval.mjs';
import { WORKFLOW } from './contract.mjs';
import { approval, build, env, own, source, tree } from './nightly-fixture.mjs';
import { STANDING } from './standing.mjs';

test('one changed answer about the commit, main, its files or the lock refuses the run', async (context) => {
  const policy = 'scripts/desktop-nightly-release/policy.json';
  const approved = `scripts/desktop-nightly-release/approvals/${build}.json`;
  const workflow = '.github/workflows/' + WORKFLOW;
  const now = Date.now();
  const time = (hours) =>
    new Date(now + hours * 3600_000).toISOString().replace(/\.\d+Z$/u, 'Z');
  const pin = {
    size: 7,
    sha256: 'd'.repeat(64),
    commit: source,
    target: 'darwin-arm64',
    lumenFormat: '23',
    version: '0.8.0',
  };
  const locked = (jobs) =>
    'jobs:\n' +
    jobs
      .map(
        (job) =>
          `  ${job}:\n    concurrency:\n      group: desktop-developer-id\n      queue: max\n`
      )
      .join('');
  const advanced = 'f'.repeat(40);
  const second = '9'.repeat(40);
  const third = '8'.repeat(40);
  const parent = {
    [advanced]: env.GITHUB_SHA,
    [second]: advanced,
    [third]: second,
  };
  const fixtureInput = 'scripts/desktop-nightly-release/approval.mjs';
  const workflowWithCommands =
    locked(['sign']) +
    '    steps:\n      - run: node ' +
    fixtureInput +
    ' check\n' +
    '      - run: node scripts/desktop-nightly-release/engine-pin.mjs\n';
  const setup = () => ({
    proof: {
      ok: true,
      source,
      dispatch: env.GITHUB_SHA,
      mainHead: env.GITHUB_SHA,
    },
    commit: { sha: source, tree: { sha: tree } },
    files: {
      [fixtureInput]: 'trusted signing file',
      'scripts/desktop-nightly-release/stop.json': '{"stop":false}',
      [policy]: JSON.stringify({
        enabled: true,
        engine: pin,
        encryptedEngine: pin,
      }),
      [approved]: JSON.stringify({
        ...approval,
        valid_from: time(-1),
        until: time(1),
      }),
      ...Object.fromEntries(
        Object.entries(signers).map(([name, jobs]) => [
          '.github/workflows/' + name,
          locked(jobs),
        ])
      ),
      [workflow]: workflowWithCommands,
    },
    advanced: false,
    // What GitHub has, by path and commit, where it differs from this checkout.
    elsewhere: {},
  });
  const run = (change = () => {}) => {
    const state = setup();
    change(state);
    return decide(env, {
      has: (path) => Object.hasOwn(state.files, path) && path === approved,
      offers: async () => state.offers ?? null,
      changesSince: () => {
        throw new Error('Only the standing rule asks for this');
      },
      prove: () => state.proof,
      blobAt: () => 'e'.repeat(40),
      treeAt(ref, paths) {
        const reviewed = ref === source;
        if (reviewed && state.commit.sha !== source)
          throw new Error('Unexpected source');
        return {
          sha: reviewed ? state.commit.tree.sha : tree,
          blobs: new Map(
            paths.map((path) => [
              path,
              state.elsewhere[
                path + '?ref=' + (ref === state.proof.mainHead ? 'main' : ref)
              ]
                ? 'f'.repeat(40)
                : 'e'.repeat(40),
            ])
          ),
        };
      },
      file: (path) => {
        if (!Object.hasOwn(state.files, path)) {
          if (path === approved) throw new Error('No file');
          return readFileSync(
            new URL('../../' + path, import.meta.url),
            'utf8'
          );
        }
        return state.files[path];
      },
      history: () => [],
      read(path) {
        if (path === 'git/ref/heads/main') state.onMain?.();
        if (path === 'git/ref/heads/main')
          return {
            object: {
              sha:
                state.heads?.shift() ??
                (state.advanced ? advanced : state.proof.mainHead),
            },
          };
        if (path.startsWith('commits?sha=')) {
          const head = new URLSearchParams(path.split('?')[1]).get('sha');
          return [
            {
              sha: head,
              parents: state.rewritten ? [] : [{ sha: parent[head] }],
            },
          ];
        }
        if (path === 'actions/runs/15') return own;
        if (path.startsWith('actions/workflows/'))
          return { workflow_runs: [own], total_count: 1 };
        if (path === 'git/commits/' + source) return state.commit;
        const key = path
          .replace('contents/', '')
          .replace('?ref=' + state.proof.mainHead, '?ref=main');
        const pathName = key.split('?')[0];
        const text =
          state.elsewhere[key] ??
          state.files[pathName] ??
          readFileSync(new URL('../../' + pathName, import.meta.url), 'utf8');
        return {
          type: 'file',
          encoding: 'base64',
          content: Buffer.from(text).toString('base64'),
        };
      },
    });
  };
  assert.equal((await run()).requests, Object.keys(signers).length + 6);
  await assert.doesNotReject(() =>
    run((state) => {
      state.advanced = true;
    })
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.advanced = true;
        state.elsewhere[fixtureInput + '?ref=' + advanced] = 'changed';
      }),
    /Live signing input differs/u
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.advanced = true;
        state.elsewhere[
          'scripts/desktop-nightly-release/stop.json?ref=' + advanced
        ] = '{"stop":true}';
      }),
    /stopped/u
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.advanced = true;
        state.rewritten = true;
      }),
    /first-parent history/u
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.advanced = true;
        state.heads = [state.proof.mainHead, advanced];
        state.elsewhere[
          'scripts/desktop-nightly-release/stop.json?ref=' + advanced
        ] = '{"stop":true}';
      }),
    /stopped/u
  );
  for (const path of [approved, '.github/workflows/desktop-beta.yaml'])
    await assert.rejects(() =>
      run((state) => {
        state.advanced = true;
        state.elsewhere[path + '?ref=' + advanced] = 'changed';
      })
    );
  await assert.doesNotReject(() =>
    run((state) => {
      state.heads = [state.proof.mainHead, advanced, second, second];
    })
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.heads = [state.proof.mainHead, advanced, second, second];
        state.elsewhere[fixtureInput + '?ref=' + second] = 'changed again';
      }),
    /Live signing input differs/u
  );
  await assert.rejects(
    () =>
      run((state) => {
        state.heads = [state.proof.mainHead, advanced, second, third, third];
      }),
    /Main kept advancing/u
  );
  const rewrite = (path, changes) => (state) => {
    state.files[path] = JSON.stringify({
      ...JSON.parse(state.files[path]),
      ...changes,
    });
  };
  // Without its own file, a build needs the rule and every proof behind it.
  const byRule = (changes) => (state) => {
    delete state.files[approved];
    state.files[STANDING] = JSON.stringify({
      schema: 1,
      kind: 'nightly-standing',
      app: approval.app,
      architecture: 'arm64',
      enabled: true,
      valid_from: time(-1),
      until: time(1),
      ...changes,
    });
  };
  await assert.rejects(run(byRule({})), /Unknown which Nightlies/u);
  await assert.rejects(run(byRule({ enabled: false })), /a file of its own/u);
  await assert.rejects(run(byRule({ until: time(-0.5) })), /does not hold/u);
  // An approval that ends while this check runs.
  let reads = 0;
  context.mock.timers.enable({ apis: ['Date'], now });
  await assert.rejects(
    run((state) => {
      state.onMain = () => {
        if (++reads === 1) context.mock.timers.setTime(now + 2 * 3600_000);
      };
    }),
    /has ended/u
  );
  context.mock.timers.reset();
  for (const change of [
    rewrite(policy, { enabled: false }),
    rewrite(policy, { engine: null }),
    rewrite(policy, { encryptedEngine: null }),
    // Such as one that ended while the job waited for the certificate.
    rewrite(approved, { until: time(-0.5) }),
    rewrite(approved, { valid_from: time(0.5) }),
    rewrite(approved, { until: time(24) }),
    (state) => delete state.files[approved],
    (state) => (state.proof.ok = false),
    (state) => (state.proof.source = tree),
    (state) => (state.proof.dispatch = tree),
    (state) => (state.commit.sha = tree),
    (state) => (state.commit.tree.sha = source),
    (state) => (state.elsewhere[`${workflow}?ref=${source}`] = 'other'),
    (state) => (state.elsewhere[`${policy}?ref=${source}`] = 'other'),
    (state) =>
      (state.elsewhere['scripts/desktop-nightly-release/stop.json?ref=main'] =
        '{"stop":true}'),
    ...[policy, approved, workflow].map(
      (path) => (state) => (state.elsewhere[path + '?ref=main'] = 'other')
    ),
    ...Object.keys(signers).map((name) => (state) => {
      const path = '.github/workflows/' + name;
      state.files[path] = state.files[path].replace('queue: max', '');
    }),
  ])
    await assert.rejects(() => run(change));
});

test('the manual workflow locks its signer and only transfers encrypted files', () => {
  const folder = join(import.meta.dirname, '../../.github/workflows');
  const read = (name) => readFileSync(join(folder, name), 'utf8');
  const yaml = read(WORKFLOW);
  assert.deepEqual(
    readdirSync(folder)
      .filter((name) =>
        read(name).includes('secrets.MACOS_CERTIFICATE_P12_B64')
      )
      .sort(),
    Object.keys(signers).sort()
  );
  assertLock(yaml, 'sign');
  for (const token of ['queue: max', 'group: desktop-developer-id', '  sign:'])
    assert.throws(() => assertLock(yaml.replaceAll(token, 'other'), 'sign'));
  // The one sign-in belongs to the job that hands on the record. It has no secret
  // and no file.
  const [signing, record] = yaml.split('\n  record:\n');
  assert.match(record, /\n {6}contents: read\n {6}id-token: write\n/u);
  assert.doesNotMatch(record, /secrets\.|artifact|github\.token/u);
  assert.doesNotMatch(
    signing + record.replace('id-token: write', ''),
    /\bwrite\b|actions\/cache|workflow_call|pull_request|^  (?:schedule|push):/mu
  );
  for (const match of yaml.matchAll(/uses: (.+)/gu))
    assert.match(match[1], /@[0-9a-f]{40}(?: |$)/u);
  const unsigned = yaml.split('\n  build:\n')[1].split('\n  sign:\n')[0];
  assert.doesNotMatch(unsigned, /secrets\.|environment:|github.token/u);
  const signer = yaml.split('\n  sign:\n')[1].split('\n  verify:\n')[0];
  assert.doesNotMatch(signer, /bun install|inputs.source_sha/u);
  assert.match(
    signer,
    /approval.mjs check[\s\S]+secrets.NIGHTLY_ENGINE_URL[\s\S]+approval.mjs check[\s\S]+secrets.MACOS_CERTIFICATE_P12_B64[\s\S]+approval.mjs check[\s\S]+lock-signed/u
  );
  assert.equal(yaml.match(/path: .*\.age$/gmu)?.length, 2);
});
