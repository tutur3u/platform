import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { once } from 'node:events';
import {
  cp,
  mkdir,
  mkdtemp,
  readdir,
  readFile,
  readlink,
  realpath,
  rename,
  rm,
  symlink,
  writeFile,
} from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, onTestFinished } from 'vitest';
import {
  activateRelease,
  currentVersion,
  installRelease,
  listReleases,
  pruneReleases,
  releaseEntry,
  runCommand,
  runsFromStore,
  verifyInstalled,
} from './cli-versions';
import { writeCliState } from './cli-versions-state';
import { realExecutable } from './resources-command';

const bun = realExecutable('bun', '/nonexistent');
const registry = 'https://registry.test';
const dirs: string[] = [];
afterEach(async () => {
  delete process.env.FAKE_TTR_LOG;
  delete process.env.FAKE_TTR_SETUP_EXIT;
  await Promise.all(
    dirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true }))
  );
});
async function temporary() {
  const path = await realpath(await mkdtemp(join(tmpdir(), 'ttr-cli-')));
  dirs.push(path);
  return path;
}

// A dependency-free stand-in for the published package: its CLI prints its
// version, and records (or refuses) `resources setup` like a release would.
async function release(version: string, manifest?: Record<string, unknown>) {
  const root = await temporary();
  const pkg = join(root, 'package');
  await mkdir(join(pkg, 'dist', 'cli'), { recursive: true });
  await writeFile(
    join(pkg, 'package.json'),
    JSON.stringify({
      name: 'tuturuuu',
      version,
      bin: { ttr: './dist/cli/index.js' },
      ...manifest,
    })
  );
  await writeFile(
    join(pkg, 'dist', 'cli', 'index.js'),
    `#!/usr/bin/env bun
const fs = require('node:fs');
const args = process.argv.slice(2);
if (args[0] === 'resources' && args[1] === 'setup') {
  fs.appendFileSync(process.env.FAKE_TTR_LOG, JSON.stringify({ version: ${JSON.stringify(version)}, args }) + '\\n');
  process.exit(Number(process.env.FAKE_TTR_SETUP_EXIT || 0));
}
console.log(${JSON.stringify(version)});
`
  );
  return { version, ...(await packFixture(root)) };
}

async function packFixture(root: string) {
  execFileSync(
    'tar',
    [
      ...(process.platform === 'darwin' ? ['--no-mac-metadata'] : []),
      '--format=ustar',
      '-czf',
      join(root, 'release.tgz'),
      '-C',
      root,
      'package',
    ],
    { env: { ...process.env, COPYFILE_DISABLE: '1' } }
  );
  const bytes = await readFile(join(root, 'release.tgz'));
  return {
    bytes,
    integrity: `sha512-${createHash('sha512').update(bytes).digest('base64')}`,
  };
}
type Release = Awaited<ReturnType<typeof release>>;
function registryFetch(
  releases: Release[],
  tamper?: (bytes: Buffer) => Buffer
) {
  return (async (input: string | URL | Request) => {
    const url = String(input);
    for (const entry of releases) {
      const tarball = `${registry}/tuturuuu/-/tuturuuu-${entry.version}.tgz`;
      if (
        url === `${registry}/tuturuuu/${entry.version}` ||
        url === `${registry}/tuturuuu/latest`
      )
        return Response.json({
          version: entry.version,
          dist: { tarball, integrity: entry.integrity },
        });
      if (url === tarball)
        return new Response(tamper ? tamper(entry.bytes) : entry.bytes);
    }
    return new Response('not found', { status: 404 });
  }) as typeof fetch;
}
const install = (
  store: string,
  releases: Release[],
  spec: string,
  tamper?: (bytes: Buffer) => Buffer
) =>
  installRelease({
    spec,
    store,
    registry,
    bun,
    fetchImpl: registryFetch(releases, tamper),
  });

describe('side-by-side CLI releases', { timeout: 60_000 }, () => {
  it('installs runtime dependencies without resolving unpublished dev dependencies', async () => {
    const store = await temporary();
    const name = 'runtime-fixture';
    const runtimeVersion = '1.0.0';
    const scriptMarker = join(store, 'lifecycle-ran');
    const postinstall = `node -e 'require("node:fs").writeFileSync(${JSON.stringify(scriptMarker)}, "ran")'`;
    const runtimeRoot = await temporary();
    const runtime = join(runtimeRoot, 'package');
    await mkdir(runtime);
    await writeFile(
      join(runtime, 'package.json'),
      JSON.stringify({
        name,
        version: runtimeVersion,
        scripts: { postinstall },
      })
    );
    await writeFile(join(runtime, 'index.js'), 'module.exports = "runtime";');
    const archive = await packFixture(runtimeRoot);
    const archivePath = `/${name}/-/${name}-${runtimeVersion}.tgz`;
    const requests: string[] = [];
    let fixtureRegistry: string;
    const server = createServer((request, response) => {
      requests.push(request.url ?? '');
      if (request.url === archivePath) {
        response.writeHead(200).end(archive.bytes);
      } else if (request.url === `/${name}`) {
        response.writeHead(200, { 'Content-Type': 'application/json' }).end(
          JSON.stringify({
            name,
            'dist-tags': { latest: runtimeVersion },
            versions: {
              [runtimeVersion]: {
                name,
                version: runtimeVersion,
                dist: {
                  integrity: archive.integrity,
                  tarball: fixtureRegistry + archivePath,
                },
              },
            },
          })
        );
      } else {
        response.writeHead(404).end();
      }
    });
    server.listen(0, '127.0.0.1');
    onTestFinished(
      () => new Promise<void>((done) => server.close(() => done()))
    );
    await once(server, 'listening');
    const address = server.address();
    if (!address || typeof address === 'string')
      throw new Error('Fixture registry did not bind to TCP.');
    fixtureRegistry = `http://127.0.0.1:${address.port}`;
    const dependencies = {
      dependencies: { [name]: '^1.0.0' },
      devDependencies: { '@tuturuuu/wiki-core': '0.0.0' },
      scripts: { preinstall: postinstall, postinstall },
      postinstall,
      overrides: { 'unused-fixture': '1.0.0' },
      resolutions: { 'unused-fixture': '1.0.0' },
      trustedDependencies: [name],
    };
    const version = '9.9.1-dev.1';
    const entry = await release(version, dependencies);
    let stagedManifest: unknown;
    const { path } = await installRelease({
      spec: version,
      store,
      registry,
      bun,
      fetchImpl: registryFetch([entry]),
      run: async (command, args, cwd) => {
        stagedManifest = JSON.parse(
          await readFile(join(cwd, 'package.json'), 'utf8')
        );
        expect(args).toEqual(['install', '--production', '--ignore-scripts']);
        await writeFile(
          join(cwd, 'bunfig.toml'),
          `[install]\nregistry = "${fixtureRegistry}"\ncache = false\n`
        );
        return runCommand(command, args, cwd);
      },
    });

    expect(stagedManifest).toEqual({
      private: true,
      dependencies: dependencies.dependencies,
    });
    await expect(readFile(scriptMarker)).rejects.toMatchObject({
      code: 'ENOENT',
    });
    expect(requests).toContain(`/${name}`);
    expect(requests).toContain(archivePath);
    expect(new Set(requests)).toEqual(new Set([`/${name}`, archivePath]));
    expect(await verifyInstalled(path)).toMatchObject({ version });
    const pkg = join(path, 'node_modules/tuturuuu/package.json');
    expect(JSON.parse(await readFile(pkg, 'utf8'))).toMatchObject(dependencies);
    expect(
      execFileSync(
        bun,
        [
          '-e',
          `console.log(require('node:module').createRequire(${JSON.stringify(releaseEntry(path))})('runtime-fixture'));`,
        ],
        { encoding: 'utf8' }
      ).trim()
    ).toBe('runtime');
  });

  it('rejects invalid npm dependency names before starting the installer', async () => {
    const store = await temporary();
    for (const [index, name] of [
      '../fixture',
      '@scope/../fixture',
      '@scope',
      'plain/slash',
      'UPPERCASE',
      '_private',
      'with space',
      'node_modules',
      'favicon.ico',
      'a'.repeat(215),
    ].entries()) {
      const entry = await release(`9.9.${index}`, {
        dependencies: { [name]: '^1.0.0' },
      });
      await expect(
        installRelease({
          spec: entry.version,
          store,
          registry,
          bun,
          fetchImpl: registryFetch([entry]),
          run: async () => {
            throw new Error('installer ran');
          },
        })
      ).rejects.toThrow(/invalid_key/u);
    }
  });

  it('rejects non-registry dependency specs before starting the installer', async () => {
    const store = await temporary();
    const run = async () => {
      throw new Error('installer ran');
    };
    for (const [field, range] of [
      ['dependencies', 'git+https://example.test/org/package.git'],
      ['dependencies', 'file:../fixture'],
      ['dependencies', '  LiNk:../fixture  '],
      ['dependencies', 'workspace:*'],
      ['optionalDependencies', 'http://example.test/runtime.tgz'],
      ['optionalDependencies', '  HTTPS://example.test/runtime.tgz  '],
      ['peerDependencies', 'npm:other@1.0.0'],
      ['peerDependencies', 'fixture.TGZ'],
      ['peerDependencies', '1.0.0-preview.tar.gz'],
    ] as const) {
      const entry = await release('9.9.1', { [field]: { fixture: range } });
      await expect(
        installRelease({
          spec: entry.version,
          store,
          registry,
          bun,
          fetchImpl: registryFetch([entry]),
          run,
        })
      ).rejects.toThrow(/registry range or dist-tag/u);
      expect(await readdir(join(store, 'versions'))).toEqual([]);
    }
  });

  it('rejects a tarball with a different manifest version before installation', async () => {
    const store = await temporary();
    const entry = await release('9.9.1', { version: '9.9.2' });
    await expect(
      installRelease({
        spec: entry.version,
        store,
        registry,
        bun,
        fetchImpl: registryFetch([entry]),
        run: async () => {
          throw new Error('installer ran');
        },
      })
    ).rejects.toThrow(/package version does not match registry metadata/u);
    expect(await readdir(join(store, 'versions'))).toEqual([]);
  });

  it('recognizes only canonical current symlinks to version directories', async () => {
    for (const target of [
      '/outside/versions/9.9.1',
      '../versions/9.9.1',
      './versions/9.9.1',
      'versions//9.9.1',
      'versions/9.9.1/',
      'versions/latest',
    ]) {
      const store = await temporary();
      await symlink(target, join(store, 'current'));
      expect(await currentVersion(store), target).toBeUndefined();
    }
    const store = await temporary();
    await symlink(join('versions', '9.9.1-dev.1'), join(store, 'current'));
    expect(await currentVersion(store)).toBe('9.9.1-dev.1');
  });

  it('reports no current release for a store with versions but no current link (GH-1678)', async () => {
    const store = await temporary();
    await mkdir(join(store, 'versions', '0.33.0'), { recursive: true });
    await writeCliState(store, { current: '0.33.0' });
    expect(await currentVersion(store)).toBeUndefined();
  });

  it('preserves activation state when a write has an invalid previous version', async () => {
    const store = await temporary();
    await writeCliState(store, { current: '9.9.2', previous: '9.9.1' });
    const before = await readFile(join(store, 'state.json'), 'utf8');
    await expect(
      writeCliState(store, { current: '9.9.3', previous: '../9.9.2' })
    ).rejects.toThrow();
    expect(await readFile(join(store, 'state.json'), 'utf8')).toBe(before);
    expect(await readdir(store)).toEqual(['state.json']);
  });

  it('installs only integrity-verified bytes and reuses a verified install', async () => {
    const store = await temporary();
    const v1 = await release('9.9.1');
    const first = await install(store, [v1], '9.9.1');
    expect(first.reused).toBe(false);
    expect(first.release).toMatchObject({
      version: '9.9.1',
      integrity: v1.integrity,
      files: 2,
    });
    expect(await verifyInstalled(first.path)).toMatchObject({
      version: '9.9.1',
    });
    expect(
      (await readdir(join(store, 'versions'))).filter((name) =>
        name.startsWith('.staging')
      )
    ).toEqual([]);
    expect((await install(store, [v1], 'latest')).reused).toBe(true);
  });

  it('refuses a tarball that fails its registry integrity and publishes nothing', async () => {
    const store = await temporary();
    const v1 = await release('9.9.1');
    await expect(
      install(store, [v1], '9.9.1', (bytes) =>
        Buffer.concat([bytes, Buffer.from('x')])
      )
    ).rejects.toThrow(
      /failed its registry integrity check; nothing was installed/u
    );
    expect(await readdir(join(store, 'versions')).catch(() => [])).toEqual([]);
  });

  it.each([
    'https://mirror.example/tuturuuu-9.9.1.tgz',
    `${registry}/tuturuuu/-/tuturuuu-9.9.1.tgz/another-package`,
    `${registry}/tuturuuu/-/tuturuuu-9.9.1.tgz?variant=other`,
  ])('rejects unexpected registry tarball URL %s', async (tarball) => {
    const store = await temporary();
    const fetchImpl = (async () =>
      Response.json({
        version: '9.9.1',
        dist: { tarball, integrity: 'sha512-x' },
      })) as typeof fetch;
    await expect(
      installRelease({ spec: '9.9.1', store, registry, bun, fetchImpl })
    ).rejects.toThrow(/not a usable release/u);
  });

  it('detects a tampered install and never overwrites it silently', async () => {
    const store = await temporary();
    const v1 = await release('9.9.1');
    const { path } = await install(store, [v1], '9.9.1');
    const entry = join(
      path,
      'node_modules',
      'tuturuuu',
      'dist',
      'cli',
      'index.js'
    );
    // Bun may link the package directory to its shared tarball cache.
    // Materialize a private copy before deliberately corrupting this install.
    const pkg = join(path, 'node_modules', 'tuturuuu');
    const replacement = join(path, 'tampered-package');
    await cp(await realpath(pkg), replacement, { recursive: true });
    await rm(pkg, { recursive: true, force: true });
    await rename(replacement, pkg);
    await writeFile(entry, 'evil()');
    await expect(verifyInstalled(path)).rejects.toThrow(/no longer matches/u);
    expect((await listReleases(store))[0]).toMatchObject({
      version: '9.9.1',
      verified: false,
    });
    await expect(install(store, [v1], '9.9.1')).rejects.toThrow(
      /exists but does not verify/u
    );
    const fresh = await install(await temporary(), [v1], '9.9.1');
    expect(await verifyInstalled(fresh.path)).toMatchObject({
      version: '9.9.1',
    });
  });

  it('activates through the target release setup, swaps current and launchers, and rolls back', async () => {
    const store = await temporary();
    const resources = await temporary();
    const log = join(resources, 'setup.log');
    process.env.FAKE_TTR_LOG = log;
    await writeFile(
      join(resources, 'config.json'),
      JSON.stringify({ roots: ['/work/upskii', '/work/tuturuuu'] })
    );
    const [v1, v2] = [await release('9.9.1'), await release('9.9.2')];
    await install(store, [v1, v2], '9.9.1');
    await install(store, [v1, v2], '9.9.2');
    await activateRelease({
      version: '9.9.1',
      store,
      resourcesHome: resources,
      bun,
    });
    const second = await activateRelease({
      version: '9.9.2',
      store,
      resourcesHome: resources,
      bun,
    });
    expect(second).toMatchObject({ previous: '9.9.1', shims: true });
    expect(await readlink(join(store, 'current'))).toBe(
      join('versions', '9.9.2')
    );
    expect(
      execFileSync(join(store, 'bin', 'ttr'), { encoding: 'utf8' }).trim()
    ).toBe('9.9.2');
    const calls = (await readFile(log, 'utf8'))
      .trim()
      .split('\n')
      .map((line) => JSON.parse(line));
    expect(calls.map((call) => call.version)).toEqual(['9.9.1', '9.9.2']);
    expect(calls[1].args).toEqual([
      'resources',
      'setup',
      '--root',
      '/work/upskii',
      '--shell',
      'none',
      '--force',
      '--json',
    ]);
    // Rollback is activating the previous release.
    await activateRelease({
      version: '9.9.1',
      store,
      resourcesHome: resources,
      bun,
    });
    expect(
      execFileSync(join(store, 'bin', 'ttr'), { encoding: 'utf8' }).trim()
    ).toBe('9.9.1');
  });

  it('activates nothing when the target refuses the shim handoff (busy queue)', async () => {
    const store = await temporary();
    const resources = await temporary();
    process.env.FAKE_TTR_LOG = join(resources, 'setup.log');
    await writeFile(
      join(resources, 'config.json'),
      JSON.stringify({ roots: ['/work/upskii'] })
    );
    const [v1, v2] = [await release('9.9.1'), await release('9.9.2')];
    await install(store, [v1, v2], '9.9.1');
    await install(store, [v1, v2], '9.9.2');
    await activateRelease({
      version: '9.9.1',
      store,
      resourcesHome: resources,
      bun,
    });
    process.env.FAKE_TTR_SETUP_EXIT = '1';
    await expect(
      activateRelease({
        version: '9.9.2',
        store,
        resourcesHome: resources,
        bun,
      })
    ).rejects.toThrow(/nothing was activated/u);
    expect(await readlink(join(store, 'current'))).toBe(
      join('versions', '9.9.1')
    );
    expect(
      execFileSync(join(store, 'bin', 'ttr'), { encoding: 'utf8' }).trim()
    ).toBe('9.9.1');
  });

  it('activates only while the expected release is still current (GH-1678)', async () => {
    const store = await temporary();
    const resources = await temporary();
    const log = join(resources, 'setup.log');
    process.env.FAKE_TTR_LOG = log;
    await writeFile(
      join(resources, 'config.json'),
      JSON.stringify({ roots: ['/work/tuturuuu'] })
    );
    const setupVersions = async () =>
      (await readFile(log, 'utf8'))
        .trim()
        .split('\n')
        .map((line) => JSON.parse(line).version);
    const releases = [
      await release('9.9.1'),
      await release('9.9.2'),
      await release('9.9.3'),
    ];
    for (const entry of releases) await install(store, releases, entry.version);
    await activateRelease({
      version: '9.9.3',
      store,
      resourcesHome: resources,
      bun,
    });
    // Another process moved current to 9.9.3 after this one decided on 9.9.2.
    await expect(
      activateRelease({
        version: '9.9.2',
        expectCurrent: '9.9.1',
        store,
        resourcesHome: resources,
        bun,
      })
    ).rejects.toThrow(
      /changed from tuturuuu@9\.9\.1 to tuturuuu@9\.9\.3.*nothing was activated/u
    );
    // The refusal comes before the resource shims are handed over.
    expect(await setupVersions()).toEqual(['9.9.3']);
    expect(await currentVersion(store)).toBe('9.9.3');
    expect(
      execFileSync(join(store, 'bin', 'ttr'), { encoding: 'utf8' }).trim()
    ).toBe('9.9.3');
    const swapped = await activateRelease({
      version: '9.9.2',
      expectCurrent: '9.9.3',
      store,
      resourcesHome: resources,
      bun,
    });
    expect(swapped).toMatchObject({ previous: '9.9.3' });
    expect(await currentVersion(store)).toBe('9.9.2');
    expect(await setupVersions()).toEqual(['9.9.3', '9.9.2']);
  });

  it('refuses a conditional activation when no release is current', async () => {
    const store = await temporary();
    const resources = await temporary();
    const releases = [await release('9.9.1')];
    await install(store, releases, '9.9.1');
    await expect(
      activateRelease({
        version: '9.9.1',
        expectCurrent: '9.9.0',
        store,
        resourcesHome: resources,
        bun,
      })
    ).rejects.toThrow(/changed from tuturuuu@9\.9\.0 to none/u);
    expect(await currentVersion(store)).toBeUndefined();
  });

  it('tells a store release apart from an entry outside the store', async () => {
    const store = await temporary();
    const outside = await temporary();
    const entry = join(store, 'versions', '9.9.1', 'index.js');
    await mkdir(join(store, 'versions', '9.9.1'), { recursive: true });
    await writeFile(entry, '');
    await writeFile(join(outside, 'index.js'), '');
    await mkdir(join(store, 'versions-evil'));
    await writeFile(join(store, 'versions-evil', 'x.js'), '');
    await symlink(join('versions', '9.9.1'), join(store, 'current'));
    expect(runsFromStore(store, entry)).toBe(true);
    expect(runsFromStore(store, join(store, 'current', 'index.js'))).toBe(true);
    expect(runsFromStore(store, join(outside, 'index.js'))).toBe(false);
    expect(runsFromStore(store, join(store, 'versions-evil', 'x.js'))).toBe(
      false
    );
    expect(runsFromStore(join(outside, 'missing'), entry)).toBe(false);
    expect(runsFromStore(store, '')).toBe(false);
  });

  it('prunes old releases but never the current or previous one', async () => {
    const store = await temporary();
    const resources = await temporary();
    const releases = [
      await release('9.9.1'),
      await release('9.9.2'),
      await release('9.9.3'),
    ];
    for (const entry of releases) await install(store, releases, entry.version);
    await activateRelease({
      version: '9.9.2',
      store,
      resourcesHome: resources,
      bun,
    });
    await activateRelease({
      version: '9.9.3',
      store,
      resourcesHome: resources,
      bun,
    });
    expect(await pruneReleases({ keep: 0, store })).toEqual(['9.9.1']);
    expect((await listReleases(store)).map((entry) => entry.version)).toEqual([
      '9.9.2',
      '9.9.3',
    ]);
    await expect(pruneReleases({ keep: -1, store })).rejects.toThrow(/--keep/u);
  });
});
