import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  appendFileSync,
  writeFileSync,
  statSync,
  createReadStream,
  readFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import {
  packMacosBundle,
  UNSIGNED_BUNDLE,
} from '../desktop-deployment/macos-bundle.mjs';
import { assertInfo, readInfo } from '../desktop-nightly/app-info.mjs';
import {
  assertContents,
  assertFiles,
  ENGINE,
} from '../desktop-nightly/contents.mjs';
import {
  assertFuses,
  assertSignatures,
  assertEntitlementsFile,
  TEAM,
} from '../desktop-nightly/signature.mjs';
import {
  assertFile,
  withAge,
  pathsIn,
  checkRecipient,
} from '../desktop-stable/transport.mjs';
import { checkpoint, digest, release } from './stable-checkpoint.mjs';
import { address, auth, assemble, refresh } from './stable-intake.mjs';
import { plan, stage } from './stable-package.mjs';
import { beforePublish, signStable, verify } from './stable-signer.mjs';

const env = process.env;
const temp = env.RUNNER_TEMP;
const dir = env.STABLE_CHECKPOINT_DIR;
const phase = env.STABLE_PHASE;
const tools = import.meta.dirname;
const out = (key, value) =>
  appendFileSync(env.GITHUB_OUTPUT, key + '=' + value + '\n');
const run = (file, args, options = {}) =>
  execFileSync(file, args, { stdio: 'pipe', timeout: 900000, ...options });
async function hash(path) {
  const h = createHash('sha256');
  for await (const chunk of createReadStream(path)) h.update(chunk);
  return h.digest('hex');
}

export function binding(selection, reservation) {
  assert.match(reservation.id, /^[a-f0-9]{64}$/u);
  const { stable, slot, nightly } = selection;
  return digest(
    JSON.stringify([
      reservation.run,
      reservation.id,
      reservation.signer ?? 'hosted',
      reservation.certificateSha256 ?? null,
      reservation.hostSha256 ?? null,
      slot,
      stable.sha,
      stable.build,
      stable.version,
      stable.checkpointSha256,
      stable.engineSha256,
      nightly.version,
      nightly.artifactSha256,
    ])
  );
}

export async function inspect(app, stable, state, receipt) {
  const { target } = checkpoint(dir);
  await auditBundle(app);
  await assertContents(app);
  const info = readInfo(app);
  assertInfo(info, stable.version);
  assert.equal(info.TuturuuuBuild, stable.build);
  assert.equal(info.TuturuuuAppTree, target.appTree);
  assert.equal(info.TuturuuuSourceCommit, stable.sha);
  assert.equal(info.TuturuuuEngineSource, target.engineSource);
  assert.equal(info.TuturuuuReleaseBuild, release.releaseBuild);
  assert.equal(info.TuturuuuReleaseVersion, release.releaseVersion);
  assert.equal(info.TuturuuuBuiltAt, release.builtAt);
  const archive = readFileSync(join(app, 'Contents/Resources/app.asar'));
  for (const value of [
    stable.sha,
    target.engineSource,
    ...Object.values(release),
  ])
    assert.ok(archive.includes(value));
  assert.ok(!archive.includes('com.tuturuuu.desktop.nightly'));
  await assertFuses(app);
  if (state === 'built') {
    await assert.rejects(assertFiles(app), {
      message: 'Missing in the app: ' + ENGINE,
    });
    return true;
  }
  await assertFiles(app);
  if (state === 'whole') {
    await assertFile(
      join(app, ENGINE),
      stable.engineSha256,
      target.engineBytes
    );
    return assertEntitlementsFile();
  }
  assert.equal(state, 'signed');
  await assertSignatures(app, TEAM);
  verify(app, stable, receipt);
}

async function pack(selection) {
  const folder = join(temp, 'stable');
  const { target } = checkpoint(dir);
  const app = join(folder, 'apps/desktop/app');
  const bun = join(temp, 'bun-darwin-aarch64/bun');
  const dist = join(temp, 'electron-dist');
  await assertFile(process.execPath, target.toolchain.nodeSha256);
  await assertFile(bun, target.toolchain.bunSha256);
  await assertFile(
    join(dist, 'electron-v45.8.2-darwin-arm64.zip'),
    '4b70082b29acbb746d1a0d4f20290ca7f988f2c07a29a2082b2b3b88bac79b1e'
  );
  delete env.ACTIONS_ID_TOKEN_REQUEST_TOKEN;
  delete env.ACTIONS_ID_TOKEN_REQUEST_URL;
  await stage(join(dir, 'source'), folder, selection);
  const build = (cwd, file, args) =>
    run(file, args, {
      cwd,
      env: {
        HOME: env.HOME,
        PATH: join(temp, 'bun-darwin-aarch64') + ':' + env.PATH,
        CSC_IDENTITY_AUTO_DISCOVERY: 'false',
      },
    });
  for (const cwd of [app, join(app, 'pages')])
    build(cwd, bun, ['install', '--frozen-lockfile', '--ignore-scripts']);
  build(join(app, 'pages'), bun, ['run', 'verify']);
  build(app, bun, ['run', 'verify']);
  build(app, bun, ['run', 'build:pages']);
  build(app, join(app, 'node_modules/.bin/electron-builder'), [
    '--config',
    'packaging/electron-builder.json',
    '--mac',
    'dir',
    '--arm64',
    '--publish',
    'never',
    '-c.electronDist=' + dist,
  ]);
  const bundle = join(app, 'release/mac-arm64/Tuturuuu.app');
  run('/usr/bin/plutil', [
    '-replace',
    'NSAppTransportSecurity',
    '-json',
    '{"NSAllowsArbitraryLoads":false}',
    join(bundle, 'Contents/Info.plist'),
  ]);
  await inspect(bundle, selection.stable, 'built');
  const unsigned = join(temp, 'unsigned');
  await packMacosBundle(bundle, unsigned);
  return join(unsigned, UNSIGNED_BUNDLE);
}

async function seal(file, recipient) {
  const cipher = join(temp, 'payload.age');
  withAge(pathsIn(temp)).lock([recipient], file, cipher);
  const plain = await hash(file);
  const encrypted = await hash(cipher);
  assert.notEqual(plain, encrypted);
  out('plain', plain);
  out('cipher', encrypted);
  return { sha256: plain, size: statSync(file).size, cipherSha256: encrypted };
}

function pending(proof) {
  writeFileSync(join(temp, 'pending.json'), JSON.stringify(proof), {
    flag: 'wx',
    mode: 0o600,
  });
}
export function cleanupBoth(down, network) {
  const failures = [];
  for (const action of [down, network])
    try {
      action();
    } catch (error) {
      failures.push(error);
    }
  if (failures.length) throw new AggregateError(failures, 'Incomplete cleanup');
}
async function main() {
  if (process.argv[2] === 'register') {
    assert.ok(['package', 'sign'].includes(phase));
    assert.match(env.ARTIFACT_ID, /^[1-9]\d*$/u);
    const proof = JSON.parse(readFileSync(join(temp, 'pending.json'), 'utf8'));
    await assertFile(join(temp, 'payload.age'), proof.cipherSha256);
    return report({ ...proof, artifactId: env.ARTIFACT_ID });
  }
  assert.equal(process.arch, 'arm64');
  assert.equal(process.platform, 'darwin');
  await refresh();
  const packet = assemble();
  const selection = plan(packet, Date.now());
  if (phase === 'prepare') {
    out('decision', selection.decision);
    if (selection.decision === 'build')
      out('selection', binding(selection, packet.facts.reservation));
    return;
  }
  assert.equal(selection.decision, 'build');
  const check = (next) => {
    const fresh = plan(next, Date.now());
    assert.equal(fresh.decision, 'build');
    assert.equal(binding(fresh, next.facts.reservation), env.SELECTION);
    if (phase !== 'package')
      assert.equal(next.facts.artifact.sha256, env.PLAIN);
    return next.facts;
  };
  const facts = check(packet);
  const reload = async () => {
    await refresh();
    return check(assemble());
  };
  if (phase === 'package') {
    const file = facts.localPackage
      ? join(dir, 'unsigned')
      : await pack(selection);
    if (facts.localPackage)
      await assertFile(
        file,
        facts.localPackage.sha256,
        facts.localPackage.size
      );
    pending(
      await seal(
        file,
        readFileSync(
          join(tools, '../desktop-canary/signing.agepub'),
          'utf8'
        ).trim()
      )
    );
    return;
  }
  const zip = join(temp, 'Stable.zip');
  const common = {
    selection,
    refresh: reload,
    inspect,
    destination: join(temp, 'bundle'),
  };
  if (phase === 'sign') {
    const engineReceipt = await signStable({
      ...common,
      unsigned: join(temp, 'unsigned'),
    });
    const sealed = await seal(zip, checkRecipient());
    return pending({ ...sealed, engineReceipt });
  }
  await assertFile(zip, facts.artifact.sha256, facts.artifact.size);
  if (phase === 'installed') {
    const { verifyStableJourney } = await import('./stable-journey.mjs');
    const cleanup = () =>
      cleanupBoth(
        () =>
          run(process.execPath, [
            join(tools, '../desktop-stable/address.mjs'),
            'down',
          ]),
        () =>
          run(process.execPath, [
            join(tools, '../desktop-canary/signed-use/end.mjs'),
            'network',
          ])
      );
    const result = await verifyStableJourney({
      ...common,
      zip,
      previous: facts.previous,
      previousZip: join(temp, 'previous.zip'),
      artifact: facts.artifact,
      cleanup,
    });
    assert.equal(result.installedUpdate, true);
    assert.equal(result.rollbackTested, true);
    assert.equal(result.sha256, env.PLAIN);
    assert.equal(result.previousSha256, facts.previous.sha256);
    return report({
      sha256: result.sha256,
      previousSha256: result.previousSha256,
      installedUpdate: true,
      rollbackTested: true,
    });
  }
  assert.equal(phase, 'publish');
  const approved = await beforePublish({ ...common, zip });
  return report({
    sha256: approved,
    currentPointerSha256: facts.currentPointerSha256,
  });
}

async function report(proof) {
  const url = address(
    env.STABLE_SCHEDULER_ORIGIN,
    '/v1/stable/' + env.GITHUB_RUN_ID + '/' + phase + '/receipt'
  );
  const response = await fetch(url, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(30000),
    headers: {
      ...(await auth(env.STABLE_SCHEDULER_ORIGIN, url)),
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ selection: env.SELECTION, proof }),
  });
  assert.equal(response.status, 201);
  const result = await response.json();
  assert.equal(result.selection, env.SELECTION);
  assert.equal(result.sha256, proof.sha256);
  assert.equal(result.recorded, true);
}
if (import.meta.main)
  try {
    await main();
  } catch {
    console.error(
      'Stable job stopped before completion. Verify protected services, phase evidence, inputs and receipts.'
    );
    process.exitCode = 1;
  }
