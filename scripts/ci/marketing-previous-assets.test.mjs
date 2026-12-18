import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import {
  DEADLINE_MS,
  keepPreviousAssets,
  keptBuildName,
  MAX_BYTES,
  MAX_EXCEPTION_MS,
  MAX_FILES,
  MIN_RELEASE_GAP_MS,
  prepareUpload,
} from './marketing-previous-assets.mjs';
import {
  SATELLITE_WORKERS,
  satelliteConfig,
} from './satellite-workers-production.mjs';
import {
  CANDIDATE,
  harness,
  SERVING,
  SHA,
  stamped,
  stampOf,
} from './serving-workers.fixture.mjs';
import { publish } from './serving-workers.mjs';
import { PUBLISH_FLOOR_MS } from './serving-workers-deadline.mjs';
import { SEALED_ASSETS_DIR } from './serving-workers-smoke.mjs';
import { verifyVoidCfOutput } from './void-cf-publisher.mjs';

const WORKER = 'tuturuuu-marketing';
const OUTPUT = '.cloudflare/output/v1/workers/default/assets/';
const LIVE_AT = '2026-12-17T15:00:00.000Z';
const LATER = Date.parse(LIVE_AT) + MIN_RELEASE_GAP_MS;
const A = { commit: 'a'.repeat(40), version: id('a'), run: 101 };
const B = { commit: 'b'.repeat(40), version: id('b'), run: 102 };
const C = { commit: 'c'.repeat(40), version: id('c'), run: 103 };
const FILES_A = {
  'assets/app-AAAAAAAA.js': 'app a',
  'assets/site-AAAAAAAA.css': 'css a',
  'assets/shared-SSSSSSSS.js': 'shared',
  'assets/font-FFFFFFFF.woff2': 'font',
  'index-a.html': '<p>a</p>',
};
const FILES_B = {
  'assets/app-BBBBBBBB.js': 'app b',
  'assets/site-BBBBBBBB.css': 'css b',
  'assets/shared-SSSSSSSS.js': 'shared',
};
const FILES_C = { 'assets/app-CCCCCCCC.js': 'app c' };

function id(digit) {
  const x = (count) => digit.repeat(count);
  return `${x(8)}-${x(4)}-${x(4)}-${x(4)}-${x(12)}`;
}

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'previous-assets-test-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function write(root, files) {
  for (const [name, content] of Object.entries(files)) {
    mkdirSync(dirname(join(root, name)), { recursive: true });
    writeFileSync(join(root, name), content);
  }
}

/** A converted Build Output as void-cf-output.mjs seals it. */
function output(root, build, files, worker = WORKER) {
  const outDir = join(root, `out-${build.commit.slice(0, 4)}`);
  write(join(outDir, OUTPUT), files);
  const receipt = {
    worker,
    sourceSha: build.commit,
    assetCount: Object.keys(files).length,
    files: Object.fromEntries(
      Object.entries(files).map(([name, text]) => [OUTPUT + name, sha256(text)])
    ),
    treeSha256: buildOutputTreeDigest(outDir),
  };
  writeFileSync(join(outDir, 'void-cf-receipt.json'), JSON.stringify(receipt));
  return outDir;
}

function zip(root, name, content) {
  const directory = mkdtempSync(join(root, 'zip-'));
  writeFileSync(join(directory, name), content);
  execFileSync('zip', ['-q', 'a.zip', name], { cwd: directory });
  return readFileSync(join(directory, 'a.zip'));
}

/** One hosted release: the sealed archive and its publication receipt. */
function release(root, build, files, changes = {}) {
  const directory = mkdtempSync(join(root, 'archive-'));
  const client = Object.fromEntries(
    Object.entries(files).map(([name, text]) => [`dist/client/${name}`, text])
  );
  write(directory, { ...client, 'dist/server/index.js': 'server' });
  const sealed = {
    sourceSha: build.commit,
    worker: WORKER,
    files: Object.fromEntries(
      Object.entries(client).map(([name, text]) => [name, sha256(text)])
    ),
    ...changes.sealed,
  };
  write(directory, {
    'marketing-native-artifact.json': JSON.stringify(sealed),
  });
  execFileSync(
    'tar',
    ['-czf', 'native.tar.gz', 'marketing-native-artifact.json', 'dist'],
    { cwd: directory, env: { ...process.env, COPYFILE_DISABLE: '1' } }
  );
  const archive = readFileSync(join(directory, 'native.tar.gz'));
  const receipt = {
    app: 'marketing',
    worker: WORKER,
    mode: 'publish',
    sourceSha: build.commit,
    version: build.version,
    outcome: 'published',
    run: { id: String(build.run), attempt: String(changes.attempt ?? 1) },
    artifact: { sha256: sha256(archive) },
    steps: [
      { step: 'source', at: '2026-12-17T14:58:00.000Z' },
      { step: 'verified', at: LIVE_AT },
    ],
    ...changes.receipt,
  };
  const attempt = changes.attempt ?? 1;
  const artifacts = [
    {
      name: `satellite-marketing-${build.commit}-${build.run}-${attempt}`,
      bytes: zip(
        root,
        'marketing-serving-publication.json',
        JSON.stringify(receipt)
      ),
    },
    {
      name:
        changes.buildName ?? keptBuildName(build.commit, build.run, attempt),
      bytes: zip(root, 'native.tar.gz', changes.archive ?? archive),
    },
  ].filter(({ name }) => !changes.without?.test(name));
  return {
    run: {
      id: build.run,
      head_sha: build.commit,
      event: 'workflow_dispatch',
      path: '.github/workflows/satellite-workers-production.yaml',
      repository: { full_name: 'tutur3u/platform' },
      head_repository: { full_name: 'tutur3u/platform' },
      ...changes.run,
    },
    artifacts,
  };
}

/** GitHub's run, artifact and signed-download endpoints. */
function github(releases) {
  const blobs = [];
  const requests = [];
  const fetchImpl = async (url, init = {}) => {
    requests.push(url);
    const { hostname, pathname, searchParams } = new URL(url);
    if (hostname === 'storage.example') {
      assert.equal(init.headers, undefined, 'storage gets no credentials');
      return new Response(blobs[Number(pathname.slice(1))]);
    }
    assert.equal(hostname, 'api.github.com');
    assert.equal(init.headers.authorization, 'Bearer synthetic-token');
    if (pathname.endsWith('/satellite-workers-production.yaml/runs'))
      return Response.json({
        workflow_runs: releases
          .map(({ run }) => run)
          .filter((run) => run.head_sha === searchParams.get('head_sha')),
      });
    const run = /\/runs\/(\d+)\/artifacts$/u.exec(pathname);
    if (run) {
      const { artifacts } = releases.find((item) => item.run.id === +run[1]);
      return Response.json({
        artifacts: artifacts.map(({ name, bytes, ...rest }) => ({
          id: blobs.push(bytes),
          name,
          expired: false,
          size_in_bytes: bytes.length,
          digest: `sha256:${sha256(bytes)}`,
          ...rest,
        })),
      });
    }
    const artifact = /\/artifacts\/(\d+)\/zip$/u.exec(pathname);
    assert.ok(artifact, `unexpected request ${url}`);
    assert.equal(init.redirect, 'manual');
    return new Response(null, {
      status: 302,
      headers: { location: `https://storage.example/${artifact[1] - 1}` },
    });
  };
  return { fetchImpl, requests };
}

const keep = (outDir, live, releases, options = {}) =>
  keepPreviousAssets(
    {
      outDir,
      commit: live.commit,
      version: live.version,
      token: 'synthetic-token',
    },
    { fetchImpl: github(releases).fetchImpl, now: () => LATER, ...options }
  );

const served = (outDir) =>
  readdirSync(join(outDir, OUTPUT), { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => entry.name)
    .sort();

const snapshot = (outDir) => [
  buildOutputTreeDigest(outDir),
  readFileSync(join(outDir, 'void-cf-receipt.json'), 'utf8'),
];

/** The release stops and the new output stays as it was sealed. */
async function refuses(t, message, changes, options = {}) {
  const root = temporary(t);
  const outDir = output(root, B, options.files ?? FILES_B);
  const before = snapshot(outDir);
  await assert.rejects(
    keep(
      outDir,
      { ...A, ...options.live },
      [release(root, A, options.previous ?? FILES_A, changes)],
      options
    ),
    message
  );
  assert.deepEqual(snapshot(outDir), before);
}

test('a page saved from the live version finds its scripts after the next release', async (t) => {
  const root = temporary(t);
  const outDir = output(root, B, FILES_B);
  const steps = [];
  await keep(outDir, A, [release(root, A, FILES_A)], {
    record: (...step) => steps.push(step),
  });
  for (const name of Object.keys(FILES_A).filter((x) => /\.(js|css)$/.test(x)))
    assert.equal(
      readFileSync(join(outDir, OUTPUT, name), 'utf8'),
      FILES_A[name]
    );
  // Pages, fonts and server code of the live build stay out.
  assert.deepEqual(served(outDir), [
    'app-AAAAAAAA.js',
    'app-BBBBBBBB.js',
    'shared-SSSSSSSS.js',
    'site-AAAAAAAA.css',
    'site-BBBBBBBB.css',
  ]);
  const receipt = verifyVoidCfOutput(outDir);
  assert.equal(receipt.sourceSha, B.commit);
  assert.equal(receipt.assetCount, 5);
  assert.deepEqual(Object.keys(receipt.previousAssets.files), [
    '/assets/app-AAAAAAAA.js',
    '/assets/site-AAAAAAAA.css',
  ]);
  assert.equal(steps[0][0], 'previous-assets');
  assert.equal(steps[0][1].files, 2);
});

test('a third release carries the second build, not the first', async (t) => {
  const root = temporary(t);
  const second = output(root, B, FILES_B);
  const releases = [release(root, A, FILES_A), release(root, B, FILES_B)];
  await keep(second, A, releases);
  const third = output(root, C, FILES_C);
  await keep(third, B, releases);
  assert.deepEqual(served(third), [
    'app-BBBBBBBB.js',
    'app-CCCCCCCC.js',
    'shared-SSSSSSSS.js',
    'site-BBBBBBBB.css',
  ]);
});

test('the live build comes from the kept copy or the artifact of its build', async (t) => {
  for (const changes of [
    { buildName: `marketing-native-${A.commit}-production` },
    { attempt: 2 },
  ]) {
    const root = temporary(t);
    const outDir = output(root, B, FILES_B);
    await keep(outDir, A, [release(root, A, FILES_A, changes)]);
    assert.ok(served(outDir).includes('app-AAAAAAAA.js'));
  }
  // Another attempt's copy and the staging build do not count.
  for (const buildName of [
    keptBuildName(A.commit, A.run, 2),
    `marketing-native-${A.commit}`,
  ])
    await refuses(t, /no longer has the build/, { buildName });
});

test('a reviewed exception releases without the previous files', async (t) => {
  const root = temporary(t);
  const outDir = output(root, B, FILES_B);
  const before = snapshot(outDir);
  const steps = [];
  const start = Date.parse(LIVE_AT);
  const reason = 'the live script must not be served';
  const until = new Date(start + MAX_EXCEPTION_MS).toISOString();
  const options = {
    now: () => start,
    record: (...step) => steps.push(step),
    exceptions: { [A.version]: { until, reason } },
  };
  await keep(outDir, A, [], options);
  assert.deepEqual(steps, [
    [
      'previous-assets',
      { commit: A.commit, version: A.version, files: 0, reason },
    ],
  ]);
  // Another live version, even of the same commit, takes the normal path, and
  // so does the named one after the end, for example after a rollback.
  const normal = /No publication receipt names/;
  for (const version of [C.version, B.version])
    await assert.rejects(keep(outDir, { ...A, version }, [], options), normal);
  await assert.rejects(
    keep(outDir, A, [], { ...options, now: () => Date.parse(until) }),
    normal
  );
  for (const entry of [
    { until },
    { until, reason: ' ' },
    { reason },
    { until: new Date(Date.parse(until) + 1).toISOString(), reason },
  ])
    await assert.rejects(
      keep(outDir, A, [], { ...options, exceptions: { [A.version]: entry } }),
      /needs a reason and an end within 48 hours/
    );
  assert.equal(steps.length, 1);
  assert.deepEqual(snapshot(outDir), before);
});

test('a name with different content in the two builds stops the release', async (t) => {
  for (const name of [
    'assets/shared-SSSSSSSS.js',
    'assets/font-FFFFFFFF.woff2',
  ])
    await refuses(t, /differs between the live and the new/, undefined, {
      files: { ...FILES_B, [name]: 'changed' },
    });
});

test('only the version Cloudflare serves identifies the live build', async (t) => {
  await refuses(t, /No publication receipt names/, undefined, { live: B });
  await refuses(t, /No publication receipt names/, undefined, {
    live: { version: C.version },
  });
  await refuses(t, /commit is unknown/, undefined, { live: { commit: null } });
  for (const run of [
    { path: '.github/workflows/other.yaml' },
    { event: 'push' },
    { head_repository: { full_name: 'someone/platform' } },
  ])
    await refuses(t, /No publication receipt names/, { run });
  for (const receipt of [
    { sourceSha: C.commit },
    { mode: 'rehearse' },
    { app: 'pay' },
    { run: { id: '999', attempt: '1' } },
    { run: { id: String(A.run), attempt: '2' } },
  ])
    await refuses(t, /belongs to another release/, { receipt });
});

test('a missing, expired or changed live build stops the release', async (t) => {
  await refuses(t, /no longer has the build/, { without: /-build-/u });
  await refuses(t, /No publication receipt/, { without: /-101-1$/u });
  await refuses(t, /no longer has the build/, {
    archive: Buffer.from('another archive'),
  });
  await refuses(t, /belongs to another build/, {
    sealed: { sourceSha: C.commit },
  });
  await refuses(t, /differs from its hash/, {
    sealed: { files: { 'dist/client/assets/app-AAAAAAAA.js': '0'.repeat(64) } },
  });
});

test('a download that differs from its recorded digest stops the release', async (t) => {
  const root = temporary(t);
  const { fetchImpl } = github([release(root, A, FILES_A)]);
  await assert.rejects(
    keep(output(root, B, FILES_B), A, [], {
      fetchImpl: async (url, init) =>
        new URL(url).origin === 'https://storage.example'
          ? new Response('changed')
          : fetchImpl(url, init),
    }),
    /differs from the digest GitHub recorded/
  );
});

test('unexpected names and oversized builds stop the release', async (t) => {
  await refuses(t, /Unexpected Marketing asset name/, undefined, {
    previous: { 'assets/nested/app-AAAAAAAA.js': 'nested' },
  });
  await refuses(t, /has no scripts or styles/, undefined, {
    previous: { 'assets/font-FFFFFFFF.woff2': 'font' },
  });
  await refuses(t, /exceeds the limit/, undefined, {
    previous: {
      'assets/one-AAAAAAAA.js': 'x'.repeat(MAX_BYTES / 2),
      'assets/two-AAAAAAAA.js': 'x'.repeat(MAX_BYTES / 2 + 1),
    },
  });
  await refuses(t, /exceeds the limit/, undefined, {
    previous: Object.fromEntries(
      Array.from({ length: MAX_FILES + 1 }, (_, i) => [`assets/f-${i}.js`, 'x'])
    ),
  });
});

test('a second Marketing release waits 70 minutes', async (t) => {
  await refuses(t, /can start at 2026-12-17T16:10:00.000Z/, undefined, {
    now: () => LATER - 1,
  });
  await refuses(t, /has no time/, { receipt: { steps: [] } });
});

test('the step ends at its deadline', async (t) => {
  await refuses(t, /took too long|timeout|aborted/i, undefined, {
    deadlineMs: 0,
  });
});

test('the output cannot be changed after it was sealed', async (t) => {
  const root = temporary(t);
  const outDir = output(root, B, FILES_B);
  write(join(outDir, OUTPUT), { 'assets/extra.js': 'extra' });
  await assert.rejects(
    keep(outDir, A, [release(root, A, FILES_A)]),
    /differs from its seal/
  );
});

test('only Marketing carries previous files; other apps upload as sealed', async (t) => {
  const root = temporary(t);
  const apps = Object.keys(SATELLITE_WORKERS);
  assert.ok(apps.length > 10);
  for (const app of apps.filter((name) => name !== 'marketing')) {
    const config = satelliteConfig(app, { env: {}, mountedBases: [] });
    assert.ok(!('keepsPreviousAssets' in config), app);
    const outDir = output(join(root, app), B, FILES_B, config.worker);
    const before = snapshot(outDir);
    await prepareUpload(
      config,
      { outDir, receiptPath: join(root, 'absent.json'), serving: A.version },
      () => assert.fail(`${app} must not read previous assets`)
    );
    assert.deepEqual(snapshot(outDir), before);
    // The module itself refuses another Worker's output.
    await assert.rejects(
      keep(outDir, A, [release(root, A, FILES_A)]),
      /Only Marketing/
    );
  }
});

test('Marketing uses the version and commit the publisher captured', async (t) => {
  const receiptPath = join(temporary(t), 'receipt.json');
  writeFileSync(
    receiptPath,
    JSON.stringify({
      preimage: { servingVersion: A.version, liveBuild: A.commit },
    })
  );
  const config = satelliteConfig('marketing');
  const context = { outDir: '/out', receiptPath, env: { GITHUB_TOKEN: 'x' } };
  const calls = [];
  const record = () => {};
  await prepareUpload(
    config,
    { ...context, serving: A.version, record },
    async (...args) => calls.push(args)
  );
  assert.deepEqual(calls, [
    [
      { outDir: '/out', commit: A.commit, version: A.version, token: 'x' },
      { record },
    ],
  ]);
  await assert.rejects(
    prepareUpload(config, { ...context, serving: B.version }, () =>
      assert.fail('not reached')
    ),
    /live version differs/
  );
});

// The candidate's build-info answer and scripts pass through; pages are
// replaced with one that loads a file only the live build has.
const isBuildInfoOrScript = (url) => {
  const { pathname } = new URL(url);
  return pathname.endsWith('/api/build-info') || pathname.endsWith('.js');
};

test('a new page cannot rely on a file that only the live build has', async (t) => {
  const { out, options, state } = harness();
  t.after(() => rmSync(out, { recursive: true, force: true }));
  const { fetchImpl } = options;
  const attempt = publish('learn', SHA, out, {
    ...options,
    fetchImpl: async (url, init = {}) =>
      init.headers?.['Cloudflare-Workers-Version-Overrides'] &&
      !isBuildInfoOrScript(url)
        ? stamped(
            '<script src="/learn/assets/previous.js"></script>',
            stampOf('learn', CANDIDATE)
          )
        : fetchImpl(url, init),
    uploadGate: async () => {
      write(join(out, SEALED_ASSETS_DIR), { 'learn/assets/previous.js': 'x' });
      return { versionId: CANDIDATE, previousVersionId: SERVING };
    },
  });
  await assert.rejects(attempt, /smoke failed: .*previous\.js/u);
  assert.equal(state.deployment.versions[0].version_id, SERVING);
});

test('the upload is prepared inside the gate, before the publisher runs', () => {
  const script = readFileSync(
    new URL('./satellite-workers-production.mjs', import.meta.url),
    'utf8'
  );
  const gate = script.slice(
    script.indexOf('export function satelliteUploadGate(')
  );
  assert.match(gate, /^ {4}prepare = prepareUpload,$/m);
  const prepared = gate.indexOf(
    'await prepare(config, { outDir, receiptPath, serving, env, record });'
  );
  assert.ok(prepared > 0);
  assert.ok(prepared < gate.indexOf('await execute('));
  assert.match(
    script,
    /uploadGate: satelliteUploadGate\(env, config, \{ outDir, receiptPath \}\),/
  );
});

test('the publish job keeps the Marketing build for the next release', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/satellite-workers-production.yaml',
      import.meta.url
    ),
    'utf8'
  );
  const publish = workflow.slice(workflow.indexOf('\n  publish:\n'));
  assert.match(
    publish,
    /^ {4}permissions:\n {6}actions: read\n {6}contents: read\n {6}id-token: write$/m
  );
  // The longest publish, the coordinator wait and this step fit in the job.
  const minutes = (name) =>
    Number(new RegExp(`${name}: '?(\\d+)'?$`, 'm').exec(publish)[1]);
  assert.ok(
    minutes('timeout-minutes') * 60_000 >=
      PUBLISH_FLOOR_MS + minutes('max-wait-minutes') * 60_000 + DEADLINE_MS
  );
  const at = (text) => {
    assert.ok(publish.includes(text), text);
    return publish.indexOf(text);
  };
  const kept = at('- name: Keep the Marketing build for the next release');
  assert.ok(kept > at('- name: Verify and restore the sealed artifact'));
  assert.ok(kept < at('- name: Acquire the durable publication lease'));
  const step = publish.slice(kept, at('- name: Acquire the durable'));
  assert.match(step, /^ {8}if: matrix\.app == 'marketing'$/m);
  assert.match(step, /^ {10}retention-days: 90$/m);
  assert.match(step, /^ {10}if-no-files-found: error$/m);
  const value = (name) => `\${{ github.${name} }}`;
  assert.ok(
    step.includes(
      `name: ${keptBuildName(value('sha'), value('run_id'), value('run_attempt'))}\n`
    )
  );
});
