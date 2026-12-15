import assert from 'node:assert/strict';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { planTopUp, topUpRelease } from './release-topup.mjs';

const source = 'a'.repeat(40);
const tag = 'desktop-v0.27.27-1000000';
const files = [
  { name: 'Tuturuuu-linux-x64.deb', sha256: '1'.repeat(64) },
  { name: 'Tuturuuu-windows-x64-setup.exe', sha256: '2'.repeat(64) },
];
const published = {
  id: 7,
  tag_name: tag,
  target_commitish: source,
  draft: false,
  prerelease: true,
  assets: [
    {
      name: files[0].name,
      state: 'uploaded',
      digest: `sha256:${files[0].sha256}`,
      size: 10,
    },
  ],
};

const lease = [
  fileURLToPath(
    new URL('../ci/deploy-coordinator-client.mjs', import.meta.url)
  ),
  'check',
];

test('a retained or uploaded Mac disk image must match the smoke-tested digest', () => {
  const file = { name: 'Tuturuuu-macos-universal.dmg', sha256: '3'.repeat(64) };
  const mac = { name: file.name, state: 'uploaded' };
  const plan = (digest) =>
    planTopUp(
      { ...published, assets: [{ ...mac, digest }] },
      { tag, source, files: [file] }
    );
  assert.deepEqual(plan(`sha256:${file.sha256}`), []);
  assert.throws(() => plan(undefined), /differs from the smoke test/);
  assert.throws(
    () => plan(`sha256:${'4'.repeat(64)}`),
    /differs from the smoke test/
  );
});

test('a failed upload with a different Mac digest stops before recovery writes', () => {
  const file = { name: 'Tuturuuu-macos-universal.dmg', sha256: '3'.repeat(64) };
  const writes = [];
  let assets = [];
  const execute = (command, args) => {
    if (command === 'node') return '';
    if (args[1] === 'view') return JSON.stringify({ databaseId: 7 });
    if (args[0] === 'api' && !args.includes('DELETE'))
      return JSON.stringify({ ...published, assets });
    writes.push(args[1]);
    if (args[1] === 'upload') {
      assets = [
        { id: 31, name: files[1].name, state: 'starter' },
        {
          name: file.name,
          state: 'uploaded',
          digest: `sha256:${'4'.repeat(64)}`,
          size: 20,
        },
      ];
      throw new Error('502');
    }
    return '';
  };
  assert.throws(
    () =>
      topUpRelease(
        {
          tag,
          source,
          files: [file, files[1]],
          directory: '/d',
          writeNotes: () => '/notes',
        },
        execute
      ),
    /differs from the smoke test/
  );
  assert.deepEqual(writes, ['edit', 'upload']);
});

test('a rerun adds only the platforms the first attempt missed', () => {
  assert.deepEqual(planTopUp(published, { tag, source, files }), [files[1]]);
});

test('published assets are never replaced or reused across commits', () => {
  // A rebuilt (re-timestamped) package keeps the published bytes; only the
  // missing platform is added.
  const rebuilt = [{ ...files[0], sha256: '9'.repeat(64) }, files[1]];
  assert.deepEqual(planTopUp(published, { tag, source, files: rebuilt }), [
    files[1],
  ]);
  for (const change of [
    { draft: true },
    { target_commitish: 'b'.repeat(40) },
    { tag_name: 'desktop-v0.27.27-1000001' },
  ])
    assert.throws(
      () => planTopUp({ ...published, ...change }, { tag, source, files }),
      /not this commit's published beta/
    );
});

test('top-up uploads without clobber and verifies the final asset set', () => {
  const calls = [];
  let release = published;
  const execute = (_command, args) => {
    calls.push(args);
    if (args[0] === 'release' && args[1] === 'view')
      return JSON.stringify({ databaseId: 7 });
    if (args[0] === 'api') return JSON.stringify(release);
    if (args[1] === 'upload')
      release = {
        ...release,
        assets: [
          ...release.assets,
          {
            name: files[1].name,
            state: 'uploaded',
            digest: `sha256:${files[1].sha256}`,
            size: 20,
          },
        ],
      };
    return '';
  };
  assert.deepEqual(
    topUpRelease(
      {
        tag,
        source,
        files,
        directory: '/tmp/d',
        writeNotes: (names) => `/tmp/n-${names.length}`,
      },
      execute
    ),
    [files[1].name]
  );
  const upload = calls.find((args) => args[1] === 'upload');
  assert.deepEqual(calls[calls.indexOf(upload) - 1], lease);
  assert.ok(!upload.includes('--clobber'));
  assert.ok(upload.includes(`/tmp/d/${files[1].name}`));
});

for (const [step, writes] of [
  ['starter deletion', []],
  ['notes edit', ['delete']],
  ['upload', ['delete', 'edit']],
  ['failed upload cleanup', ['delete', 'edit', 'upload']],
  ['recovery notes', ['delete', 'edit', 'upload', 'delete']],
]) {
  test(`refusing the lease for top-up ${step} stops all further commands`, () => {
    const refusal = new Error('EXPIRED');
    const trace = [];
    let checks = 0;
    const execute = (command, args, options) => {
      if (command === 'node') {
        assert.deepEqual(args, lease);
        assert.equal(options.stdio, 'inherit');
        assert.equal(options.env.DEPLOY_COORDINATOR_MODE, 'enforce');
        assert.equal(options.env.DC_PROJECT, 'desktop-beta');
        assert.equal(options.env.DC_ENVIRONMENT, 'production');
        assert.equal(
          options.env.DEPLOY_COORDINATOR_ORIGIN,
          'https://deploy.tuturuuu.com'
        );
        trace.push('check');
        if (++checks === writes.length + 1) throw refusal;
        return '';
      }
      assert.equal(command, 'gh');
      if (args[1] === 'view') {
        trace.push('view');
        return JSON.stringify({ databaseId: 7 });
      }
      if (args.includes('DELETE')) {
        trace.push('delete');
        return '';
      }
      if (args[0] === 'api') {
        trace.push('read');
        const id = trace.includes('upload') ? 32 : 31;
        const starter = { id, name: files[1].name, state: 'starter' };
        return JSON.stringify({
          ...published,
          assets: [...published.assets, starter],
        });
      }
      trace.push(args[1]);
      if (args[1] === 'upload') throw new Error('502');
      return '';
    };
    assert.throws(
      () =>
        topUpRelease(
          { tag, source, files, directory: '/d', writeNotes: () => '/notes' },
          execute
        ),
      (error) => error === refusal
    );
    const expected = ['view', 'read'];
    for (const write of writes) {
      expected.push('check', write);
      if (write === 'upload') expected.push('view', 'read');
    }
    assert.deepEqual(trace, [...expected, 'check']);
  });
}

test('a notes-only top-up also needs a live lease', () => {
  const calls = [];
  const execute = (command, args) => {
    calls.push(args);
    if (command === 'node') throw new Error('UNAVAILABLE');
    if (args[1] === 'view') return JSON.stringify({ databaseId: 7 });
    return JSON.stringify(published);
  };
  assert.throws(
    () =>
      topUpRelease(
        {
          tag,
          source,
          files: [files[0]],
          directory: '/d',
          writeNotes: () => '/notes',
        },
        execute
      ),
    /UNAVAILABLE/
  );
  assert.deepEqual(calls.at(-1), lease);
  assert.ok(!calls.some((args) => args.includes('edit')));
});

test('top-up refuses a rerun that lacks an already published package', () => {
  assert.throws(
    () => planTopUp(published, { tag, source, files: [files[1]] }),
    /missing verified packages already on/
  );
});

test('half-uploaded starter assets are cleared before and after an upload', () => {
  const starter = { id: 31, name: files[1].name, state: 'starter' };
  assert.deepEqual(
    planTopUp(
      { ...published, assets: [...published.assets, starter] },
      { tag, source, files }
    ),
    [files[1]]
  );
  const calls = [];
  let release = { ...published, assets: [...published.assets, starter] };
  const execute = (_command, args) => {
    calls.push(args);
    if (args[0] === 'release' && args[1] === 'view')
      return JSON.stringify({ databaseId: 7 });
    if (args[0] === 'api' && args.includes('DELETE')) {
      release = {
        ...release,
        assets: release.assets.filter((asset) => asset.id !== 31),
      };
      return '';
    }
    if (args[0] === 'api') return JSON.stringify(release);
    if (args[1] === 'upload') {
      release = {
        ...release,
        assets: [...release.assets, { ...starter, id: 32 }],
      };
      throw new Error('502');
    }
    return '';
  };
  assert.throws(
    () =>
      topUpRelease(
        {
          tag,
          source,
          files,
          directory: '/d',
          writeNotes: (names) => `/n-${names.length}`,
        },
        execute
      ),
    /502/
  );
  const deletes = calls.filter((args) => args.includes('DELETE'));
  for (const [index, args] of calls.entries()) {
    if (args.includes('DELETE') || ['edit', 'upload'].includes(args[1])) {
      assert.deepEqual(calls[index - 1], lease);
    }
  }
  assert.deepEqual(
    deletes.map((args) => args.at(-1)),
    [
      'repos/tutur3u/platform/releases/assets/31',
      'repos/tutur3u/platform/releases/assets/32',
    ]
  );
});

test('notes go public before the package and match what GitHub accepted', () => {
  const calls = [];
  let release = published;
  const execute = (_command, args) => {
    calls.push(args);
    if (args[0] === 'release' && args[1] === 'view')
      return JSON.stringify({ databaseId: 7 });
    if (args[0] === 'api') return JSON.stringify(release);
    if (args[1] === 'upload') throw new Error('502');
    return '';
  };
  const written = [];
  assert.throws(
    () =>
      topUpRelease(
        {
          tag,
          source,
          files,
          directory: '/d',
          writeNotes: (names) => {
            written.push(names);
            return `/n-${written.length}`;
          },
        },
        execute
      ),
    /502/
  );
  const order = calls.map((args) => args.slice(0, 2).join(' '));
  assert.ok(order.indexOf('release edit') < order.indexOf('release upload'));
  // Before: every package. After the failure: only what GitHub accepted.
  assert.deepEqual(written, [files.map((file) => file.name), [files[0].name]]);
});

test('notes describe the published bytes of kept packages', () => {
  const rebuilt = [{ ...files[0], sha256: '9'.repeat(64) }, files[1]];
  let release = published;
  const execute = (_command, args) => {
    if (args[0] === 'release' && args[1] === 'view')
      return JSON.stringify({ databaseId: 7 });
    if (args[0] === 'api') return JSON.stringify(release);
    if (args[1] === 'upload')
      release = {
        ...release,
        assets: [
          ...release.assets,
          {
            name: files[1].name,
            state: 'uploaded',
            digest: `sha256:${files[1].sha256}`,
            size: 20,
          },
        ],
      };
    return '';
  };
  const seen = [];
  topUpRelease(
    {
      tag,
      source,
      files: rebuilt,
      directory: '/d',
      writeNotes: (names, facts) => {
        seen.push({ names, facts });
        return '/n';
      },
    },
    execute
  );
  assert.deepEqual(seen[0].facts[files[0].name], {
    sha256: files[0].sha256,
    size: 10,
  });
});

test('a kept package with different rebuilt bytes is never described as signed', async () => {
  const { renderDesktopReleaseNotes } = await import('./release-notes.mjs');
  const notes = renderDesktopReleaseNotes({
    version: '0.27.27',
    build: '1000000',
    source,
    run: '123',
    files: [
      {
        name: 'Tuturuuu-windows-x64-setup.exe',
        sha256: '1'.repeat(64),
        size: 10,
        verification: 'published-unverified',
      },
    ],
    changes: null,
    previous: null,
  });
  assert.doesNotMatch(notes, /timestamped Authenticode/);
  assert.match(notes, /not re-verified/);
  assert.doesNotMatch(notes, /All packages have cryptographically signed/);
  assert.match(notes, /provenance was not re-verified/);
});
