import {
  hydrationBasepath,
  mountHeader,
  prepareRoadmapRequest,
  selectedBasepath,
} from '@tuturuuu/roadmap-core/request-boundary.ts';
import { roadmapBoundary } from '@tuturuuu/roadmap-core/request-boundary.ts';
import { assertEmittedMapping } from './asset-mapping.mjs';
import { packageAssets } from './package-assets.mjs';
import { prepareRecoveryArtifact } from './prepare-recovery-artifact.mjs';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  assertServerFunctionBase,
  openArtifactEntry,
  readRegularFile,
  sealArtifact,
  verifySealedArtifact,
} from './seal-artifact.mjs';

const source = 'a'.repeat(40);
function fixture(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'roadmap-seal-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}
function read(path, remaining) {
  const fd = openArtifactEntry(path);
  try {
    return readRegularFile(fd, remaining);
  } finally {
    fs.closeSync(fd);
  }
}
function artifact(t, config = {}) {
  const root = fixture(t);
  fs.mkdirSync(join(root, 'dist/server'), { recursive: true });
  fs.mkdirSync(join(root, 'dist/client/roadmap'), { recursive: true });
  fs.writeFileSync(
    join(root, 'dist/client/roadmap/app.js'),
    `export const source = '${source}';`
  );
  fs.writeFileSync(join(root, 'dist/server/worker.js'), 'export default {};');
  fs.writeFileSync(
    join(root, 'dist/server/wrangler.json'),
    JSON.stringify({
      name: 'tuturuuu-roadmap',
      main: 'worker.js',
      assets: {
        directory: '../client',
        binding: 'ASSETS',
        run_worker_first: true,
        not_found_handling: 'none',
      },
      ...config,
    })
  );
  return root;
}

test('file bytes, size and digest come from one regular-file descriptor', (t) => {
  const file = join(fixture(t), 'data');
  fs.writeFileSync(file, 'original');
  const result = read(file, 8);
  assert.equal(result.data.toString(), 'original');
  assert.equal(result.bytes, 8);
  assert.equal(
    result.sha256,
    createHash('sha256').update('original').digest('hex')
  );
  assert.throws(() => read(file, 7), /size bound/);
});

test('no-follow access rejects symlinks and non-regular descriptors', (t) => {
  const root = fixture(t),
    target = join(root, 'outside'),
    link = join(root, 'link');
  fs.writeFileSync(target, 'sentinel');
  fs.symlinkSync(target, link);
  assert.throws(() => read(link), /ELOOP|EMLINK/);
  assert.throws(() => read(root), /regular artifact/);
  assert.equal(fs.readFileSync(target, 'utf8'), 'sentinel');
});

test('hard-linked files cannot import an outside artifact object', (t) => {
  const root = fixture(t),
    file = join(root, 'file');
  fs.writeFileSync(file, 'sentinel');
  fs.linkSync(file, join(root, 'second'));
  assert.throws(() => read(file), /single-link/);
});

test('replacing a pathname cannot redirect an already-open descriptor', (t) => {
  const root = fixture(t),
    file = join(root, 'file');
  fs.writeFileSync(file, 'original');
  const fd = openArtifactEntry(file);
  try {
    fs.renameSync(file, join(root, 'held'));
    fs.writeFileSync(file, 'replacement');
    assert.equal(readRegularFile(fd).data.toString(), 'original');
  } finally {
    fs.closeSync(fd);
  }
});

test('growth during a descriptor read refuses the seal', (t) => {
  const file = join(fixture(t), 'file');
  fs.writeFileSync(file, 'original');
  const original = fs.readSync;
  let changed = false;
  t.mock.method(fs, 'readSync', (...args) => {
    const count = original(...args);
    if (!changed) {
      changed = true;
      fs.appendFileSync(file, 'extra');
    }
    return count;
  });
  assert.throws(() => read(file), /grew|changed/);
});

test('emitted client modules call server functions on the reserved mount base', () => {
  const emitted = (base) => [
    { path: 'dist/client/assets/index.js', code: `let t=\`${base}\`+e;` },
  ];
  assert.equal(assertServerFunctionBase(emitted('/roadmap/_serverFn/')), true);
  assert.equal(assertServerFunctionBase(emitted('/roadmap/api/stack')), false);
  for (const base of ['/roadmap/roadmap/_serverFn/', '/_serverFn/'])
    assert.throws(
      () => assertServerFunctionBase(emitted(base)),
      /Unexpected server-function base/
    );
});

const linux = { skip: process.platform !== 'linux' };
test(
  'qualified Linux sealing retains config/source assertions and refuses reuse',
  linux,
  (t) => {
    const root = artifact(t);
    const manifest = sealArtifact(root, source);
    assert.equal(manifest.worker, 'tuturuuu-roadmap');
    assert.equal(manifest.basePath, '/roadmap');
    assert.equal(manifest.files.length, 3);
    assert.deepEqual(
      JSON.parse(fs.readFileSync(join(root, 'roadmap-artifact.json'), 'utf8')),
      manifest
    );
    assert.throws(() => sealArtifact(root, source), /EEXIST/);
    const bad = artifact(t);
    fs.writeFileSync(
      join(bad, 'dist/client/roadmap/app.js'),
      'export const missing = true;'
    );
    assert.throws(() => sealArtifact(bad, source), /Source identity missing/);
    fs.writeFileSync(join(bad, 'dist/client/roadmap/app.js'), source);
    fs.writeFileSync(
      join(bad, 'dist/server/wrangler.json'),
      JSON.stringify({
        name: 'tuturuuu-roadmap',
        main: 'worker.js',
        assets: { base_path: '/roadmap' },
      })
    );
    assert.throws(
      () => sealArtifact(bad, source),
      /base must be absent or root/
    );
  }
);

test(
  'recovery verifies primary bytes and changes only the cron and refresh switch',
  linux,
  (t) => {
    const root = artifact(t, {
      vars: { ROADMAP_REFRESH_ENABLED: 'true', KEEP: 'value' },
      triggers: { crons: ['17 * * * *'] },
      durable_objects: {
        bindings: [{ name: 'ROADMAP_ACTIVITY', class_name: 'RoadmapActivity' }],
      },
      migrations: [
        { tag: 'roadmap-activity-v1', new_sqlite_classes: ['RoadmapActivity'] },
      ],
    });
    const primary = sealArtifact(root, source);
    const configPath = primary.emittedConfig;
    const configFile = join(root, configPath);
    const live = JSON.parse(fs.readFileSync(configFile, 'utf8'));
    const recovery = prepareRecoveryArtifact(root, source, fixture(t));
    const { manifest } = verifySealedArtifact(recovery, source);
    assert.deepEqual(
      manifest.files.filter(({ path }) => path !== configPath),
      primary.files.filter(({ path }) => path !== configPath)
    );
    assert.deepEqual(
      JSON.parse(fs.readFileSync(join(recovery, configPath), 'utf8')),
      {
        ...live,
        vars: { ...live.vars, ROADMAP_REFRESH_ENABLED: 'false' },
        triggers: { crons: [] },
      }
    );
    assert.deepEqual(JSON.parse(fs.readFileSync(configFile, 'utf8')), live);
    fs.appendFileSync(join(root, 'dist/server/worker.js'), '// modified');
    assert.throws(
      () => prepareRecoveryArtifact(root, source, fixture(t)),
      /differs from its exact-source seal/
    );
  }
);

test(
  'ancestor replacement is refused without following an outside sentinel',
  linux,
  (t) => {
    const root = artifact(t),
      outside = fixture(t);
    fs.writeFileSync(join(outside, 'sentinel'), 'outside-unchanged');
    const original = fs.readdirSync;
    let changed = false;
    t.mock.method(fs, 'readdirSync', (path, ...args) => {
      const names = original(path, ...args);
      if (!changed && String(path).startsWith('/proc/self/fd/')) {
        changed = true;
        fs.renameSync(join(root, 'dist'), join(root, 'held-dist'));
        fs.symlinkSync(outside, join(root, 'dist'));
      }
      return names;
    });
    assert.throws(() => sealArtifact(root, source), /ELOOP|changed/);
    assert.equal(
      fs.readFileSync(join(outside, 'sentinel'), 'utf8'),
      'outside-unchanged'
    );
    assert.equal(fs.existsSync(join(root, 'roadmap-artifact.json')), false);
  }
);

test(
  'entry replacement with identical bytes still fails inode identity',
  linux,
  (t) => {
    const root = artifact(t),
      file = join(root, 'dist/client/roadmap/app.js');
    const original = fs.fstatSync;
    let changed = false;
    t.mock.method(fs, 'fstatSync', (fd, ...args) => {
      const stat = original(fd, ...args);
      if (!changed && stat.isFile()) {
        changed = true;
        const bytes = fs.readFileSync(file);
        fs.renameSync(file, join(root, 'held-app.js'));
        fs.writeFileSync(file, bytes);
      }
      return stat;
    });
    assert.throws(() => sealArtifact(root, source), /changed/);
    assert.equal(fs.existsSync(join(root, 'roadmap-artifact.json')), false);
  }
);

test(
  'unsupported hosts fail closed before filesystem enumeration',
  { skip: process.platform === 'linux' },
  () => {
    assert.throws(
      () => sealArtifact('/unavailable', source),
      /requires the qualified Linux/
    );
  }
);

function mappingConfig() {
  return {
    name: 'tuturuuu-roadmap',
    main: 'worker.js',
    assets: {
      directory: '../client',
      binding: 'ASSETS',
      run_worker_first: true,
      not_found_handling: 'none',
    },
  };
}
const mappedPaths = [
  'dist/server/worker.js',
  'dist/client/roadmap/assets/app.js',
];
const checkMapping = (config, paths = mappedPaths) =>
  assertEmittedMapping(config, 'dist/server/wrangler.json', paths, '/build');

test('root and slash forms canonicalize to no-slash in one 301; the document is /roadmap', () => {
  for (const [path, target] of [
    ['/', '/roadmap'],
    ['/?x=1', '/roadmap?x=1'],
    ['/roadmap/', '/roadmap'],
    ['/roadmap/?x=1&x=2', '/roadmap?x=1&x=2'],
    ['/roadmap/notes/', '/roadmap/notes'],
    ['/roadmap/notes/?x=1', '/roadmap/notes?x=1'],
  ]) {
    const response = roadmapBoundary(
      new Request(`https://example.test${path}`)
    );
    assert.equal(response.status, 301, path);
    assert.equal(
      response.headers.get('Location'),
      `https://example.test${target}`
    );
  }
  for (const path of [
    '/roadmap',
    '/roadmap?x=1',
    '/roadmap/notes',
    '/roadmap/assets/app.js',
    '/roadmap/_serverFn/abc?x=1',
  ]) {
    assert.equal(
      roadmapBoundary(new Request(`https://example.test${path}`)),
      undefined
    );
  }
  for (const path of ['/other', '/roadmap-other', '/assets/app.js']) {
    assert.equal(
      roadmapBoundary(new Request(`https://example.test${path}`)).status,
      404
    );
  }
});

test('encoded path aliases cannot reach the asset fallback', () => {
  for (const path of [
    '/roadmap/%2fother',
    '/roadmap/%ZZ',
    '/%72oadmap/assets/app.js',
  ]) {
    assert.equal(
      roadmapBoundary(new Request(`https://example.test${path}`)).status,
      400
    );
  }
});

test('root provider base maps every physical client key to the public mount', () => {
  checkMapping(mappingConfig());
  const root = mappingConfig();
  root.assets.base_path = '/';
  checkMapping(root);
  root.assets.html_handling = 'auto-trailing-slash';
  checkMapping(root);
  for (const delta of [
    { base_path: '/roadmap' },
    { base_path: null },
    { directory: '../other' },
    { directory: '/outside' },
    { binding: 'OTHER' },
    { run_worker_first: false },
    { not_found_handling: 'single-page-application' },
    { html_handling: 'none' },
  ]) {
    const config = mappingConfig();
    Object.assign(config.assets, delta);
    assert.throws(() => checkMapping(config));
  }
  for (const key of [
    'app.js',
    'roadmap-other/app.js',
    'roadmap/../app.js',
    'roadmap/%2fapp.js',
    'roadmap//app.js',
    'roadmap/app.js?x=1',
  ]) {
    assert.throws(() =>
      checkMapping(mappingConfig(), [
        'dist/server/worker.js',
        `dist/client/${key}`,
      ])
    );
  }
  for (const config of [
    null,
    {},
    { ...mappingConfig(), main: '../outside.js' },
    { ...mappingConfig(), assets: [] },
  ]) {
    assert.throws(() => checkMapping(config));
  }
  assert.throws(
    () => checkMapping(mappingConfig(), ['dist/server/worker.js']),
    /missing/
  );
  assert.throws(() => sealArtifact('/unused', ''), /exact build source/);
});

test('packaging moves real bytes once and refuses unsafe or missing clients', (t) => {
  const root = fixture(t);
  fs.mkdirSync(join(root, 'dist/client/assets'), { recursive: true });
  fs.writeFileSync(join(root, 'dist/client/assets/app.js'), 'client bytes');
  fs.writeFileSync(join(root, 'dist/client/styles.css'), 'styles');
  assert.deepEqual(packageAssets(root).sort(), [
    'roadmap/assets/app.js',
    'roadmap/styles.css',
  ]);
  assert.equal(
    fs.readFileSync(join(root, 'dist/client/roadmap/assets/app.js'), 'utf8'),
    'client bytes'
  );
  assert.deepEqual(fs.readdirSync(join(root, 'dist/client')), ['roadmap']);
  assert.throws(() => packageAssets(root), /already exists/);
  const bad = fixture(t);
  fs.mkdirSync(join(bad, 'dist/client'), { recursive: true });
  assert.throws(() => packageAssets(bad), /missing/);
  fs.symlinkSync(
    join(root, 'dist/client/roadmap/assets/app.js'),
    join(bad, 'dist/client/app.js')
  );
  assert.throws(() => packageAssets(bad), /single-link/);
});

test('satellite host 301s to the canonical roadmap and workers.dev does not', async () => {
  const satellite = (path, options) =>
    new Request(`https://roadmap.tuturuuu.com${path}`, options);
  for (const [path, target] of [
    ['/', 'https://tuturuuu.com/roadmap'],
    ['/?x=1', 'https://tuturuuu.com/roadmap?x=1'],
    ['/deep', 'https://tuturuuu.com/roadmap/deep'],
    ['/deep/?x=1', 'https://tuturuuu.com/roadmap/deep?x=1'],
    ['/roadmap', 'https://tuturuuu.com/roadmap'],
    ['/roadmap?x=1', 'https://tuturuuu.com/roadmap?x=1'],
    ['/roadmap/?x=1&x=2', 'https://tuturuuu.com/roadmap?x=1&x=2'],
    ['/roadmap/deep?x=%2F', 'https://tuturuuu.com/roadmap/deep?x=%2F'],
    ['/roadmap/assets/app.js', 'https://tuturuuu.com/roadmap/assets/app.js'],
  ]) {
    const response = roadmapBoundary(satellite(path));
    assert.equal(response.status, 301);
    assert.equal(response.headers.get('Location'), target);
    assert.equal(new URL(target).host, 'tuturuuu.com');
  }
  assert.equal(
    roadmapBoundary(new Request('https://tuturuuu.com/roadmap?x=1')),
    undefined
  );
  const slash = roadmapBoundary(new Request('https://tuturuuu.com/roadmap/'));
  assert.equal(slash.status, 301);
  assert.equal(slash.headers.get('Location'), 'https://tuturuuu.com/roadmap');
  const worker = new Request(
    'https://tuturuuu-roadmap.tuturuuu-e89.workers.dev/roadmap/assets/app.js'
  );
  assert.equal(selectedBasepath(worker), '/roadmap');
  assert.equal(roadmapBoundary(worker), undefined);
  const post = new Request('https://tuturuuu.com/roadmap/_serverFn/abc?x=1', {
    method: 'POST',
    body: 'payload',
    headers: { [mountHeader]: '/', 'content-type': 'text/plain' },
  });
  const prepared = prepareRoadmapRequest(post, selectedBasepath(post));
  assert.equal(prepared.method, 'POST');
  assert.equal(await prepared.text(), 'payload');
  assert.equal(prepared.headers.get(mountHeader), '/roadmap');
  assert.equal(prepared.headers.get('content-type'), 'text/plain');
});

test('host selection ignores forwarded spoofing and preserves mounted fallback hosts', () => {
  for (const host of [
    'tuturuuu.com',
    'sample.workers.dev',
    'unknown.test',
    'roadmap.tuturuuu.com.evil.test',
    'roadmap.tuturuuu.com:8443',
  ]) {
    const request = new Request(`https://${host}/?x=1`, {
      headers: {
        'x-forwarded-host': 'roadmap.tuturuuu.com',
        [mountHeader]: '/',
      },
    });
    assert.equal(selectedBasepath(request), '/roadmap');
    assert.equal(
      roadmapBoundary(request).headers.get('Location'),
      `https://${host}/roadmap?x=1`
    );
    const mounted = new Request(`https://${host}/roadmap?x=1`, {
      headers: request.headers,
    });
    assert.equal(roadmapBoundary(mounted), undefined);
    const prepared = prepareRoadmapRequest(mounted, selectedBasepath(mounted));
    // The public /roadmap reaches the router as its basepath root, internally.
    assert.equal(prepared.url, `https://${host}/roadmap/?x=1`);
    assert.equal(prepared.headers.get(mountHeader), '/roadmap');
  }
  const mismatch = new Request('https://roadmap.tuturuuu.com/', {
    headers: { host: 'roadmap.tuturuuu.com:8443' },
  });
  assert.equal(selectedBasepath(mismatch), '/roadmap');
  const spoof = new Request('https://unknown.test/', {
    headers: { host: 'roadmap.tuturuuu.com' },
  });
  assert.equal(selectedBasepath(spoof), '/roadmap');
  const forwarded = new Request('https://roadmap.tuturuuu.com/', {
    headers: { 'x-forwarded-host': 'evil.test' },
  });
  assert.equal(selectedBasepath(forwarded), '/');
  for (const data of [
    null,
    {},
    { roadmapBasepath: '//evil.test' },
    { roadmapBasepath: '/wrong' },
  ])
    assert.throws(() => hydrationBasepath(data));
});

test('both host modes reject encoded aliases, backslashes and protocol-relative redirect targets', () => {
  for (const host of ['roadmap.tuturuuu.com', 'sample.workers.dev']) {
    for (const path of [
      '//evil.test',
      '/roadmap//evil.test',
      '/roadmap/%5Cevil',
      '/roadmap/%2Fevil',
      '/%ZZ',
      '/roadmap/\\\\evil.test',
    ]) {
      const response = roadmapBoundary(new Request(`https://${host}${path}`));
      assert.equal(response.status, 400);
      assert.equal(response.headers.get('Location'), null);
    }
  }
});
