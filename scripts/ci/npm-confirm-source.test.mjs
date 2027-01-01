import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { greenJobs } from './main-follow-gate-fixture.mjs';
import { steady, verifyRelease } from './npm-hourly.mjs';
import workspaces from './package-release-workspaces.js';

const source = 'a'.repeat(40);
const newer = 'b'.repeat(40);
const earlier = 'c'.repeat(40);
const publisher = 'release-ui-package.yaml';
const dev = 'release-sdk-dev.yaml';
const read = (file) => readFileSync('.github/workflows/' + file, 'utf8');

// Main has moved to a newer commit that also passed every check.
function fixture() {
  const state = {
    parents: [{ sha: source }],
    jobs: greenJobs(),
    live: earlier,
    exists: false,
  };
  const api = (path) => {
    if (path === 'commits/main') return { sha: newer };
    if (path === 'git/commits/' + newer)
      return { sha: newer, parents: state.parents };
    if (path === 'git/commits/' + earlier) return { sha: earlier, parents: [] };
    if (path.startsWith(`actions/workflows/${publisher}/runs?`))
      return {
        total_count: 1,
        workflow_runs: [
          {
            id: 7,
            status: 'completed',
            display_title: 'npm source ' + state.live,
            head_sha: newer,
          },
        ],
      };
    if (path.startsWith('actions/runs/7/jobs'))
      return {
        total_count: 1,
        jobs: [{ name: 'publish-npm', conclusion: 'success' }],
      };
    if (path.startsWith(`compare/${earlier}...${source}`))
      return {
        status: 'ahead',
        merge_base_commit: { sha: earlier },
        ahead_by: 1,
        behind_by: 0,
      };
    if (path.startsWith(`compare/${newer}...${source}`))
      return {
        status: 'behind',
        merge_base_commit: { sha: source },
        ahead_by: 0,
        behind_by: 1,
      };
    if (path.startsWith('actions/runs/42/jobs')) return { jobs: state.jobs };
    const head = /head_sha=([a-f0-9]{40})/.exec(path)?.[1];
    assert.ok(head, path);
    return {
      workflow_runs: [
        { id: 42, head_sha: head, status: 'completed', conclusion: 'success' },
      ],
    };
  };
  const input = {
    sha: source,
    publisher,
    attempt: '1',
    name: '@tuturuuu/ui',
    version: '1.2.3',
    api,
    exists: async (name, version) => {
      assert.deepEqual([name, version], ['@tuturuuu/ui', '1.2.3']);
      return state.exists;
    },
  };
  return { input, state };
}

test('the selected commit stays valid after a newer commit passes', async () => {
  const { input } = fixture();
  await verifyRelease(input);
  await verifyRelease({ ...input, attempt: '2' });
});

test('changes during preparation refuse the release', async () => {
  for (const [change, reason] of [
    [(state) => (state.parents = [{ sha: earlier }]), /first-parent/],
    [(state) => (state.jobs = []), /release checks/],
    [(state) => (state.live = source), /advance the published commit/],
    [(state) => (state.live = newer), /advance the published commit/],
    [(state) => (state.exists = true), /already on npm/],
  ]) {
    const { input, state } = fixture();
    await verifyRelease(input);
    change(state);
    await assert.rejects(verifyRelease(input), reason);
  }
});

test('an unreadable registry or missing version refuses the release', async () => {
  const { input } = fixture();
  const exists = async () => {
    throw new Error('offline');
  };
  await assert.rejects(verifyRelease({ ...input, exists }), /offline/);
  await assert.rejects(
    verifyRelease({ ...input, version: '' }),
    /Missing prepared package version/
  );
});

test('a publisher repeats short read faults and reports a lasting one', async () => {
  for (const asynchronous of [false, true]) {
    for (const faults of [0, 2, 3]) {
      let calls = 0;
      const waits = [];
      const read = (path) => {
        assert.equal(path, 'commits/main');
        if (++calls <= faults) throw new Error('offline');
        return 'answer';
      };
      const repeated = steady(
        asynchronous ? async (path) => read(path) : read,
        (ms) => waits.push(ms)
      );
      const result = (async () => repeated('commits/main'))();
      if (faults < 3) assert.equal(await result, 'answer');
      else await assert.rejects(result, /offline/);
      assert.deepEqual(waits, [2000, 8000].slice(0, faults));
      assert.equal(calls, Math.min(faults + 1, 3));
    }
  }
  const planner = readFileSync('scripts/ci/npm-hourly.mjs', 'utf8');
  assert.ok(planner.includes('api: steady(github),'));
  assert.ok(planner.includes('exists: steady(published),'));
});

test('manual releases need a fresh dispatch and an unpublished version', async () => {
  const { input, state } = fixture();
  const manual = {
    ...input,
    sha: '',
    api: () => assert.fail('manual releases do not select a source'),
  };
  await verifyRelease(manual);
  await assert.rejects(
    verifyRelease({ ...manual, attempt: '2' }),
    /fresh dispatch/
  );
  state.exists = true;
  await assert.rejects(verifyRelease(manual), /already on npm/);
});

const packages = workspaces.getPublishableWorkspacePackages(process.cwd());
const releases = [
  ...[...packages].map(([name, { workflowName }]) => ({
    file: workflowName,
    job: 'publish-npm',
    prepare: 'prepare-publish-npm',
    name,
  })),
  { file: dev, job: 'publish', prepare: 'prepare' },
];
const packing = /id: pack\n[\s\S]+?npm pack [^\n]+\n((?: {10}\S[^\n]*\n)+)/;
const block = (yaml, job) =>
  yaml.split(`\n  ${job}:\n`)[1].split(/\n {2}(?=\S)/)[0];

test('every publisher confirms its source after preparation', () => {
  assert.equal(releases.length, 17);
  const shared = read('npm-source.yaml');
  assert.ok(shared.includes('PACKAGE_NAME: ${{ inputs.package_name }}'));
  assert.ok(shared.includes('PACKAGE_VERSION: ${{ inputs.package_version }}'));
  for (const { file, job, prepare, name } of releases) {
    const yaml = read(file);
    const confirm = block(yaml, 'confirm-source');
    const publish = block(yaml, job);
    assert.ok(confirm.includes(`needs: [${prepare}, verify-source]`), file);
    assert.ok(confirm.includes('uses: ./.github/workflows/npm-source.yaml'));
    assert.ok(confirm.includes('source_sha: ${{ inputs.source_sha }}'));
    assert.ok(confirm.includes(`publisher: ${file}`));
    assert.doesNotMatch(confirm, /always\(\)|continue-on-error|write/);
    // Dev versions reconcile identical published bytes inside their publisher.
    assert.equal(confirm.includes('package_name:'), Boolean(name));
    if (name) {
      assert.ok(confirm.includes(`package_name: "${name}"`), file);
      assert.ok(
        confirm.includes(
          `package_version: \${{ needs.${prepare}.outputs.package_version }}`
        )
      );
    }
    assert.match(publish, /needs: \[[^\]]*confirm-source, verify-source\]/);
    const condition = /\n {4}if: (.+)\n/.exec('\n' + publish)[1];
    assert.doesNotMatch(condition, /\|\||always\(\)|!/);
    for (const check of ['confirm-source', 'verify-source'])
      assert.ok(
        condition
          .split(' && ')
          .includes(
            `needs.${check}.outputs.verified_attempt == github.run_attempt`
          ),
        file
      );
  }
});

test('stable publishers accept only the bytes that preparation packed', () => {
  const dir = mkdtempSync(join(tmpdir(), 'npm-confirm-'));
  try {
    writeFileSync(join(dir, 'package.tgz'), 'packed');
    const digest = createHash('sha256').update('packed').digest('hex');
    for (const { file, name } of releases) {
      // The SDK publishers check the digest in their qualification receipt.
      if (!name || name === 'tuturuuu') continue;
      const yaml = read(file);
      const prepare = block(yaml, 'prepare-publish-npm');
      const publish = block(yaml, 'publish-npm');
      assert.ok(
        prepare.includes('package_sha256: ${{ steps.pack.outputs.sha256 }}'),
        file
      );
      // A missing digest must fail here, before the publisher starts.
      const record = packing.exec(prepare)[1];
      const folder = /\$RUNNER_TEMP\/([a-z-]+)"\/\*\.tgz/.exec(record)[1];
      const output = join(dir, 'output');
      for (const packed of [false, true]) {
        writeFileSync(output, '');
        if (packed) {
          mkdirSync(join(dir, folder));
          writeFileSync(join(dir, folder, 'package.tgz'), 'packed');
        }
        const { status } = spawnSync('bash', ['-ec', record], {
          env: {
            PATH: process.env.PATH,
            RUNNER_TEMP: dir,
            GITHUB_OUTPUT: output,
          },
        });
        assert.equal(status === 0, packed, file);
        assert.equal(
          readFileSync(output, 'utf8'),
          packed ? `sha256=${digest}\n` : ''
        );
      }
      assert.ok(
        publish.includes(
          'EXPECTED_PACKAGE_SHA256: ${{ needs.prepare-publish-npm.outputs.package_sha256 }}'
        )
      );
      const line = publish
        .split('\n')
        .filter((text) => text.includes('sha256sum'));
      assert.equal(line.length, 1, file);
      assert.ok(publish.indexOf(line[0]) < publish.indexOf('npm publish "'));
      for (const [expected, accepted] of [
        [digest, true],
        ['0'.repeat(64), false],
        ['', false],
      ]) {
        const { status } = spawnSync('bash', ['-ec', line[0]], {
          cwd: dir,
          env: {
            PATH: process.env.PATH,
            EXPECTED_PACKAGE_SHA256: expected,
            PACKAGE_TARBALL: 'package.tgz',
          },
        });
        assert.equal(status === 0, accepted, `${file}: ${expected}`);
      }
    }
  } finally {
    rmSync(dir, { recursive: true });
  }
});
