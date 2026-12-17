import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
  writeSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  packMacosBundle,
  UNSIGNED_BUNDLE,
  unpackMacosBundle,
} from './macos-bundle.mjs';
import {
  discard,
  expire,
  fetchStaged,
  MAX_AGE_MS,
  stage,
  stagedTag,
} from './staged-release.mjs';
import { unsignedPackage } from './unsigned-package.mjs';

const IMAGE = 'Tuturuuu-macos-universal.dmg';
const source = 'a'.repeat(40);
const run = '408';
const hash = (value) => createHash('sha256').update(value).digest('hex');
const sha256 = hash('signed image');
const NOW = Date.parse('2026-12-18T00:00:00Z');

function temporary(t) {
  const root = mkdtempSync(join(tmpdir(), 'desktop-staged-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  return root;
}

function signed(t) {
  const directory = join(temporary(t), 'desktop-artifacts');
  mkdirSync(directory);
  writeFileSync(join(directory, IMAGE), 'signed image');
  writeFileSync(
    join(directory, 'verified-macos.json'),
    JSON.stringify({
      name: IMAGE,
      platform: 'macos',
      verification: 'developer-id-notarized-stapled',
      sha256,
      source,
      run,
    })
  );
  return directory;
}

// A small GitHub: one draft, its assets, and every call in order.
function github(directory, patch = {}) {
  const release = {
    id: 159,
    draft: true,
    tag_name: `desktop-staged-${run}-1`,
    target_commitish: source,
    assets: [],
    ...patch,
  };
  const calls = [];
  const files = new Map();
  const execute = (_tool, args, options) => {
    calls.push(args);
    if (args[0] === 'release') {
      args.slice(5).forEach((path, index) => {
        const name = path.split(/[\\/]/u).at(-1);
        const data = patch.corrupt ? 'other' : readFileSync(path);
        files.set(100 + index, data);
        release.assets.push({
          id: 100 + index,
          name,
          state: 'uploaded',
          digest: `sha256:${hash(data)}`,
        });
      });
      return '';
    }
    const asset = args.at(-1).match(/assets\/(\d+)$/u);
    if (asset) {
      writeSync(options.stdio[1], files.get(Number(asset[1])));
      return '';
    }
    if (args.includes('DELETE')) return '';
    if (args.includes('--paginate')) return patch.listing;
    return JSON.stringify(release);
  };
  return { calls, execute, release, files };
}
const deleted = ({ calls }) =>
  calls.filter((args) => args.includes('DELETE')).map((args) => args.at(-1));

test('a signed package travels through a private draft and returns unchanged', async (t) => {
  const directory = signed(t);
  const hub = github(directory);
  const staged = await stage(
    { directory, source, run, attempt: '1' },
    hub.execute
  );
  assert.deepEqual(staged, { id: '159', sha256 });
  assert.ok(hub.calls[0].includes('draft=true'));
  assert.ok(
    hub.calls[0].some((arg) => /^body=Staged at \d{4}-.+Z$/u.test(arg))
  );
  assert.ok(hub.calls[0].includes(`tag_name=desktop-staged-${run}-1`));
  // The draft is read back as private before the upload starts.
  assert.equal(hub.calls[1].at(-1), 'repos/tutur3u/platform/releases/159');
  assert.equal(hub.calls[2][1], 'upload');

  const target = join(temporary(t), 'desktop-artifacts');
  const context = { directory: target, source, run, ...staged };
  await fetchStaged(context, hub.execute);
  assert.equal(readFileSync(join(target, IMAGE), 'utf8'), 'signed image');
  assert.deepEqual(deleted(hub), []);

  hub.files.set(100, 'changed image');
  await assert.rejects(
    fetchStaged(
      { ...context, directory: join(temporary(t), 'again') },
      hub.execute
    ),
    /differs from the signed one/
  );
});

test('a draft that is public, incomplete or holds other bytes is removed', async (t) => {
  const directory = signed(t);
  const context = { directory, source, run, attempt: '1' };
  const visible = github(directory, { draft: false });
  await assert.rejects(stage(context, visible.execute), /private draft/);
  assert.ok(!visible.calls.some((args) => args[1] === 'upload'));
  assert.deepEqual(deleted(visible), ['repos/tutur3u/platform/releases/159']);
  const corrupt = github(directory, { corrupt: true });
  await assert.rejects(stage(context, corrupt.execute), /different package/);
  assert.equal(deleted(corrupt).length, 1);
});

test("a run reads only its own commit's private draft", async (t) => {
  const directory = temporary(t);
  const context = { directory, id: '159', sha256, source, run };
  for (const patch of [
    { draft: false },
    { tag_name: 'desktop-v0.27.59-1000041' },
    { tag_name: 'desktop-staged-409-1' },
    { tag_name: 'desktop-staged-4081-1' },
    { id: 160 },
  ]) {
    const hub = github(directory, patch);
    await assert.rejects(fetchStaged(context, hub.execute), /private draft/);
    assert.deepEqual(deleted(hub), []);
  }
  await assert.rejects(
    fetchStaged(
      context,
      github(directory, { target_commitish: 'b'.repeat(40) }).execute
    ),
    /another commit/
  );
  await assert.rejects(
    fetchStaged(context, github(directory).execute),
    /incomplete/
  );
});

// Several drafts by ID; `broken` ones answer as published or fail.
function shelf(drafts, runs = {}) {
  const removed = [];
  const execute = (_tool, args) => {
    const path = args.at(-1);
    if (args.includes('--paginate'))
      return drafts
        .map(({ id, tag, body }) => `${id}\t${tag}\t${body}\n`)
        .join('');
    const id = Number(path.split('/').at(-1));
    if (path.includes('/actions/runs/')) {
      const status = runs[id] ?? 'waiting';
      if (status === 'gone') throw new Error('No such run');
      return JSON.stringify({ id, status });
    }
    if (args.includes('DELETE')) return void removed.push(id);
    const draft = drafts.find((item) => item.id === id);
    if (draft.gone) throw new Error('Not Found');
    return JSON.stringify({ id, draft: !draft.public, tag_name: draft.tag });
  };
  return { execute, removed };
}
const at = (age) => `Staged at ${new Date(NOW - age).toISOString()}`;
const draft = (id, owner, age = 0, change = {}) => ({
  id,
  tag: `desktop-staged-${owner}`,
  body: at(age),
  ...change,
});

test('a run that stopped while staging still loses every draft it made', () => {
  const { execute, removed } = shelf([
    draft(1, '408-1'),
    draft(2, '408-2'),
    draft(3, '4081-1'),
    draft(4, '409-1'),
  ]);
  assert.deepEqual(discard({ run }, execute), [
    'desktop-staged-408-1',
    'desktop-staged-408-2',
  ]);
  assert.deepEqual(removed, [1, 2]);
  assert.throws(() => discard({ run: '' }, execute), /run identity/);
});

test('expiry counts from staging and one bad draft never keeps the others', () => {
  const { execute, removed } = shelf([
    draft(1, '401-1', MAX_AGE_MS, { gone: true }),
    draft(2, '402-1', MAX_AGE_MS, { public: true }),
    draft(3, '403-1', MAX_AGE_MS, { body: '' }),
    draft(4, '404-1', MAX_AGE_MS - 1),
    draft(5, '405-1', MAX_AGE_MS),
  ]);
  assert.throws(
    () => expire(NOW, execute),
    /release 1: Not Found\n[^]*release 2: Not this run's[^]*release 3: unreadable/
  );
  assert.deepEqual(removed, [5]);
  assert.deepEqual(expire(NOW, shelf([]).execute), []);
});

test('a draft goes when its run has ended and stays while it can be approved', () => {
  const { execute, removed } = shelf(
    [
      draft(1, '401-1'),
      draft(2, '402-1'),
      draft(3, '403-1'),
      draft(4, '404-1'),
      draft(5, '405-1'),
      draft(6, '406-1', MAX_AGE_MS),
      draft(7, 'x-1'),
    ],
    { 401: 'completed', 402: 'waiting', 403: 'in_progress', 404: 'gone' }
  );
  assert.throws(
    () => expire(NOW, execute),
    /^AggregateError: Staged release 4: No such run\nStaged release 7: unexpected tag$/
  );
  assert.deepEqual(removed, [1, 6]);
});

test('a staged tag never matches a public release tag', () => {
  assert.equal(stagedTag({ run, attempt: '2' }), 'desktop-staged-408-2');
  for (const identity of [{}, { run }, { run: '1;x', attempt: '1' }])
    assert.throws(() => stagedTag(identity));
});

test(
  'the unsigned app keeps its links and only the reported archive unpacks',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporary(t);
    const app = join(root, 'Tuturuuu.app');
    mkdirSync(join(app, 'Contents'), { recursive: true });
    writeFileSync(join(app, 'Contents/binary'), 'binary', { mode: 0o755 });
    symlinkSync('binary', join(app, 'Contents/Current'));
    const packed = join(root, 'desktop-unsigned');
    const digest = await packMacosBundle(app, packed);
    const unpacked = await unpackMacosBundle(
      packed,
      join(root, 'desktop-bundle'),
      digest
    );
    assert.equal(
      readFileSync(join(unpacked, 'Contents/Current'), 'utf8'),
      'binary'
    );
    for (const value of [undefined, '', 'b'.repeat(64)])
      await assert.rejects(
        unpackMacosBundle(packed, join(root, 'refused'), value)
      );
    writeFileSync(join(packed, 'extra'), 'x');
    await assert.rejects(
      unpackMacosBundle(packed, join(root, 'refused'), digest),
      new RegExp('only the unsigned')
    );
    assert.equal(UNSIGNED_BUNDLE.endsWith('.tar'), true);
    // Extended attributes must not turn into files that break signing.
    let options;
    await packMacosBundle(app, packed, (_tool, _args, given) => {
      options = given;
    });
    assert.equal(options.env.COPYFILE_DISABLE, '1');
  }
);

test(
  'an archive with anything beside the app is refused',
  { skip: process.platform === 'win32' },
  async (t) => {
    const root = temporary(t);
    const packed = join(root, 'desktop-unsigned');
    mkdirSync(packed);
    writeFileSync(join(packed, UNSIGNED_BUNDLE), 'archive');
    await assert.rejects(
      unpackMacosBundle(
        packed,
        join(root, 'desktop-bundle'),
        hash('archive'),
        (_tool, args) => {
          mkdirSync(join(args.at(-1), 'Tuturuuu.app'));
          mkdirSync(join(args.at(-1), 'Other.app'));
        }
      ),
      /Unexpected content/
    );
  }
);

test('a signed package is refused as a public artifact', async (t) => {
  const name = 'Tuturuuu-windows-x64-setup.exe';
  const packaged = (verification) => {
    const directory = temporary(t);
    writeFileSync(join(directory, name), 'installer');
    writeFileSync(
      join(directory, 'verified-windows.json'),
      JSON.stringify({
        name,
        platform: 'windows',
        verification,
        sha256: hash('installer'),
        source,
        run,
      })
    );
    return directory;
  };
  assert.equal(
    await unsignedPackage(packaged('unsigned-windows'), source, run, 'windows'),
    hash('installer')
  );
  await assert.rejects(
    unsignedPackage(
      packaged('authenticode-timestamped'),
      source,
      run,
      'windows'
    ),
    /signed package/
  );
  await assert.rejects(
    unsignedPackage(signed(t), source, run, 'macos'),
    /Only unsigned/
  );
});

test('the daily cleanup runs only the expiry from main', () => {
  const workflow = readFileSync(
    new URL(
      '../../.github/workflows/desktop-staged-cleanup.yaml',
      import.meta.url
    ),
    'utf8'
  );
  assert.match(workflow, /schedule:\n {4}- cron: "\d+ \d+ \* \* \*"/);
  assert.match(workflow, /github\.ref == 'refs\/heads\/main'/);
  assert.match(workflow, /\n {6}actions: read\n {6}contents: write\n/);
  assert.deepEqual(
    [...workflow.matchAll(/^ +run: (.+)$/gm)].map((match) => match[1]),
    ['node scripts/desktop-deployment/staged-release.mjs expire']
  );
  assert.doesNotMatch(workflow, /secrets\.|environment:|id-token/);
});
