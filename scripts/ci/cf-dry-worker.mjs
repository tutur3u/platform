import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import {
  cpSync,
  lstatSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { verifyCalendarOutput } from './calendar-cf-output.mjs';
import { buildOutputTreeDigest } from './cf-build-output-tree.mjs';
import { emitVoidCfOutput, readEmittedConfig } from './void-cf-output.mjs';
import { wave1CfPackagePath } from './wave1-cf-output.mjs';

export function cfCli() {
  const path = wave1CfPackagePath();
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  assert.equal(pkg.name, 'cf');
  assert.equal(pkg.version, '1.4.0');
  return join(dirname(path), 'bin/cf');
}

// A migration directory is a local input to D1 tooling, never a deployed
// binding. Keep every runtime field and reject all other path conventions.
export function deploymentConfig(config) {
  assert.deepEqual(config.routes ?? [], []);
  assert.deepEqual(config.migrations ?? [], []);
  const databases = config.d1_databases ?? [];
  if (!databases.some((db) => Object.hasOwn(db, 'migrations_dir')))
    return config;
  assert.match(config.name, /^tuturuuu-lettin(?:-vite-staging)?$/u);
  assert.equal(databases.length, 1);
  const [{ migrations_dir: directory, ...db }] = databases;
  assert.equal(db.binding, 'LETTIN_DB');
  assert.equal(directory, '../../migrations');
  return { ...config, d1_databases: [db] };
}

async function convert(configPath, destination, sourceSha) {
  const config = readEmittedConfig(configPath);
  const projected = deploymentConfig(config);
  const emit = (path) =>
    emitVoidCfOutput({ configPath: path, destination, sourceSha });
  if (projected === config) return emit(configPath);

  // Use a private copy for Lettin. Never edit the emitted config or its seal.
  const server = dirname(configPath);
  const dist = dirname(server);
  assert.ok(['server', 'native'].includes(basename(server)));
  assert.equal(basename(dist), 'dist');
  assert.equal(resolve(server, config.assets.directory), join(dist, 'client'));
  const temp = mkdtempSync(join(dirname(destination), 'lettin-output-'));
  try {
    const copy = join(temp, 'dist');
    cpSync(dist, copy, {
      recursive: true,
      filter(path) {
        assert.ok(!lstatSync(path).isSymbolicLink(), 'unexpected symlink');
        return true;
      },
    });
    const path = join(copy, basename(server), basename(configPath));
    writeFileSync(path, JSON.stringify(projected));
    return await emit(path);
  } finally {
    rmSync(temp, { recursive: true, force: true });
  }
}

export function checkPrebuilt(build, execute = spawnSync) {
  const before = buildOutputTreeDigest(build);
  const home = mkdtempSync(join(dirname(build), 'cf-offline-'));
  try {
    const result = execute(
      process.execPath,
      [
        cfCli(),
        'deploy',
        '--prebuilt',
        '--mode',
        'production',
        '--dry-run',
        '--no-provision',
      ],
      {
        cwd: build,
        env: {
          HOME: home,
          PATH: process.env.PATH,
          CI: 'true',
          CF_SEND_TELEMETRY: 'false',
        },
        stdio: ['ignore', 'pipe', 'pipe'],
        encoding: 'utf8',
        maxBuffer: 16 * 1024 * 1024,
        timeout: 120_000,
      }
    );
    assert.equal(
      buildOutputTreeDigest(build),
      before,
      'dry run changed output'
    );
    if (result.error) throw result.error;
    assert.equal(result.status, 0, 'cf rejected prebuilt output');
    // cf 1.4 logs progress to stderr in non-interactive mode. Its opening
    // no-traffic notice alone does not mean the bundle was processed.
    assert.match(
      [result.stdout, result.stderr].join('\n'),
      /--dry-run: exiting now\./u,
      'missing cf dry-run completion'
    );
    return before;
  } finally {
    rmSync(home, { recursive: true, force: true });
  }
}

export async function dryRun([flag, mode, input, out, sourceSha, ...extra]) {
  assert.equal(flag, '--dry-run');
  assert.equal(extra.length, 0);
  if (mode === 'prebuilt') {
    assert.equal(out, undefined);
    return { tree: checkPrebuilt(realpathSync(input)), dryRun: true };
  }
  assert.match(sourceSha, /^[0-9a-f]{40}$/u);
  const destination = resolve(out);
  const source = realpathSync(input);
  assert.equal(realpathSync(dirname(destination)), dirname(destination));
  let name;
  if (mode === 'calendar') {
    // Reuse the verified relocation, including Calendar's routed server assets.
    const receipt = await verifyCalendarOutput({
      appDirectory: process.cwd(),
      sourceSha,
      destination: source,
    });
    cpSync(source, destination, {
      recursive: true,
      force: false,
      errorOnExist: true,
    });
    assert.equal(
      buildOutputTreeDigest(destination),
      buildOutputTreeDigest(source)
    );
    name = receipt.target;
  } else {
    assert.equal(mode, 'void');
    const receipt = await convert(source, destination, sourceSha);
    assert.equal(receipt.worker, receipt.sourceWorker);
    assert.equal(
      receipt.sourceMaps?.droppedCount ?? 0,
      0,
      'source maps dropped'
    );
    name = receipt.worker;
  }
  return { name, sourceSha, tree: checkPrebuilt(destination) };
}

if (
  process.argv[1] &&
  resolve(process.argv[1]) === fileURLToPath(import.meta.url)
)
  console.log(JSON.stringify(await dryRun(process.argv.slice(2))));
