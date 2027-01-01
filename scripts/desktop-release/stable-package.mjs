import { createHash } from 'node:crypto';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import * as policy from './policy.mjs';
import { assertPages } from '../desktop-canary/template/desktop-canary/pages.mjs';
import { writeSource } from '../desktop-canary/template/desktop-canary/source.mjs';
import {
  checkpoint,
  checkpointSha256,
  digest,
  release,
} from './stable-checkpoint.mjs';
import { PUBLIC, LISTS } from '../desktop-stable/contract.mjs';
import {
  applyStableIdentity,
  changeOnce,
  copySource,
  formatsOf,
} from '../desktop-stable/make.mjs';
import { assertOff, NEEDED } from '../desktop-stable/safeguards.mjs';

import { EMPTY, filled } from '../desktop-nightly-release/news.mjs';
const app = 'apps/desktop/app';
// SHA-256 of the approved Dev build number, ASAR digest and signed engine
// digest separated by colons. Private binaries never enter this workflow.
function lineage(manifest, nightly) {
  assert.equal(manifest.verified, true);
  assert.equal(manifest.devBuild, '1047');
  assert.equal(
    createHash('sha256')
      .update(
        [
          manifest.devBuild,
          manifest.devAsarSha256,
          manifest.devSignedEngineSha256,
        ].join(':')
      )
      .digest('hex'),
    '89fc28bdf81dd33f1013f7dc578f3289e757e00380c389c263b298a1e894fdaf'
  );
  const { target, dev } = checkpoint(process.env.STABLE_CHECKPOINT_DIR);
  assert.equal(nightly.checkpointSha256, checkpointSha256);
  assert.equal(nightly.releaseVersion, release.releaseVersion);
  assert.equal(nightly.releaseBuild, release.releaseBuild);
  assert.equal(manifest.dev.engineCDHash, dev.engineCDHash);
  assert.equal(manifest.devAsarSha256, dev.appAsarSha256);
  assert.equal(manifest.devSignedEngineSha256, dev.signedEngineSha256);
  for (const field of ['sha', 'os', 'arch', 'engineSha256'])
    assert.equal(target[field], nightly[field]);
  assert.equal(target.engineSource, manifest.engineCommit);
  for (const receipt of [manifest.dev, manifest.canary, manifest.nightly]) {
    assert.equal(receipt.verified, true);
    assert.equal(receipt.checkpointSha256, nightly.checkpointSha256);
    assert.match(receipt.signedEngineSha256, /^[a-f0-9]{64}$/u);
    assert.match(receipt.engineCDHash, /^[a-f0-9]{40}$/u);
  }
  assert.equal(manifest.dev.signedEngineSha256, manifest.devSignedEngineSha256);
  assert.equal(manifest.dev.artifactSha256, manifest.devAsarSha256);
  assert.equal(manifest.canary.parentSha256, manifest.devAsarSha256);
  assert.equal(manifest.canary.artifactSha256, manifest.canaryArtifactSha256);
  assert.equal(manifest.nightly.parentSha256, manifest.canaryArtifactSha256);
  assert.equal(manifest.nightly.artifactSha256, nightly.artifactSha256);
  assert.match(manifest.engineCommit, /^[a-f0-9]{40}$/u);
  assert.equal(manifest.sha, nightly.sha);
  assert.equal(manifest.engineSha256, nightly.engineSha256);
  assert.equal(manifest.target, target.target);
  assert.equal(manifest.canaryVerified, true);
  assert.match(manifest.canaryArtifactSha256, /^[a-f0-9]{64}$/u);
  assert.equal(manifest.nightlyArtifactSha256, nightly.artifactSha256);
  assert.notEqual(manifest.canaryArtifactSha256, nightly.artifactSha256);
  assert.equal(manifest.compatible, true);
}

// Evidence comes from the protected scheduler. Never accept a release ref,
// engine override or approval as a workflow input.
export function plan({ stable, facts }, now) {
  assert.equal(stable.channel, 'stable');
  assert.equal(stable.os, 'macos');
  assert.equal(stable.arch, 'arm64');
  const scheduledAt = policy.stableSlot(now);
  assert.equal(facts.scheduledAt, scheduledAt);
  const nightly = policy.latestNightly(
    { os: stable.os, arch: stable.arch },
    facts.catalog
  );
  const evidence = { ...facts, now, nightly, trigger: 'promotion' };
  const result = policy.selectBuild(stable, evidence);
  assert.ok(['build', 'skip'].includes(result.decision), result.reason);
  if (result.decision === 'skip') return result;
  assert.equal(facts.checks.changed, true);
  assert.equal(result.sha, stable.sha);
  assert.match(stable.sha, /^[a-f0-9]{40}$/u);
  lineage(facts.manifest, nightly);
  return structuredClone({
    ...result,
    stable,
    nightly,
    scheduledAt,
    manifest: facts.manifest,
  });
}

// The one-off signer only understands direct startup. Promotion additionally
// requires the rollback check before begin and the signed launch contract.
export function assertPromotionSource(source) {
  const main = join(source, app, 'src/main');
  for (const { file, patterns, name } of NEEDED) {
    const text = readFileSync(join(source, app, file), 'utf8');
    for (const pattern of patterns) {
      if (file === 'src/main/main.ts' && pattern.source.includes('whenReady')) {
        assert.match(
          text,
          /\.whenReady\(\)\s*\.then\(async \(\) =>\s*\(await returnsToLastBuild\(isPlain\)\) \? app\.quit\(\) : begin\(\)\s*\)/u,
          name
        );
      } else assert.match(text, pattern, name);
    }
  }
  const launch = readFileSync(join(main, 'lumen-start.ts'), 'utf8');
  assert.match(
    launch,
    /signedIdentity: \(\) => signedIdentity\(engine, run\)/u
  );
  assert.match(launch, /'TuturuuuEngineCDHash'/u);
  assert.match(
    launch,
    /return authorizeBuild\(\s*BUNDLE_ID,\s*BUILT\[0\]\?\.number,\s*digest,\s*hash\.trim\(\),\s*run\s*\)/u
  );
  const rule = readFileSync(join(main, 'engine/verified-launch.ts'), 'utf8');
  for (const field of [
    'TuturuuuEngineSHA256',
    'TuturuuuEngineCDHash',
    'TuturuuuBuild',
  ])
    assert.ok(rule.includes('info[' + field + ']'));
}

// Run without credentials. Only the channel identity and release metadata
// change in the staging directory. Never apply a one-off Stable patch.
export function releaseEntry(stable, scheduledAt) {
  const number = Number(stable.build);
  assert.ok(Number.isSafeInteger(number) && number > 0);
  assert.equal(stable.releaseBuild, release.releaseBuild);
  assert.equal(stable.releaseVersion, release.releaseVersion);
  const at = new Date(scheduledAt).toISOString().replace('.000Z', 'Z');
  return { version: stable.version, number, at, ...release, changes: [] };
}

export async function stage(source, destination, selection) {
  assert.equal(selection.decision, 'build');
  const { stable, nightly } = selection;
  const git = (...args) =>
    execFileSync('git', ['-C', source, ...args], { encoding: 'utf8' }).trim();
  assert.equal(git('rev-parse', 'HEAD'), stable.sha);
  assert.equal(
    git(
      'status',
      '--porcelain',
      '--ignored',
      '--untracked-files=all',
      '--',
      'apps',
      'packages',
      'scripts/desktop-nightly-release/policy.json'
    ),
    ''
  );
  const { target } = checkpoint(process.env.STABLE_CHECKPOINT_DIR);
  assert.equal(git('rev-parse', 'HEAD^{tree}'), target.tree);
  for (const [path, tree] of [
    [app, target.appTree],
    [app + '/pages', target.pagesTree],
    ['packages', target.packagesTree],
  ])
    assert.equal(git('rev-parse', 'HEAD:' + path), tree);
  for (const [path, hash] of Object.entries(target.inputs))
    assert.equal(digest(readFileSync(join(source, path))), hash);
  const engine = {
    commit: target.engineSource,
    version: target.engineSource,
    sha256: target.engineSha256,
    lumenFormat: String(target.engineFormat),
  };
  lineage(selection.manifest, nightly);
  assert.equal(engine.commit, selection.manifest.engineCommit);
  assert.equal(engine.sha256, stable.engineSha256);
  assert.equal(engine.sha256, nightly.engineSha256);
  assert.equal(nightly.sha, stable.sha);
  await assertPages(source);
  assertOff(source);
  assertPromotionSource(source);
  const folder = copySource(source, destination);
  const root = join(folder, app);
  assert.ok(!existsSync(join(root, 'engine/lumen')));
  applyStableIdentity(folder);
  const built = join(root, 'src/shared/news/built.ts');
  writeFileSync(
    built,
    changeOnce(
      readFileSync(built, 'utf8'),
      [EMPTY, filled([releaseEntry(stable, selection.scheduledAt)])],
      built
    )
  );
  const packaging = join(root, 'packaging');
  renameSync(join(packaging, 'icon-stable.icns'), join(packaging, 'icon.icns'));
  const save = (file, value) =>
    writeFileSync(file, JSON.stringify(value, null, 2) + '\n');
  const manifest = join(root, 'package.json');
  save(manifest, {
    ...JSON.parse(readFileSync(manifest, 'utf8')),
    version: stable.version,
  });
  const builder = join(packaging, 'electron-builder.json');
  const config = JSON.parse(readFileSync(builder, 'utf8'));
  assert.equal(config.mac.identity, null);
  config.buildVersion = stable.build;
  Object.assign(config.mac.extendInfo, {
    TuturuuuBuild: stable.build,
    TuturuuuReleaseVersion: release.releaseVersion,
    TuturuuuReleaseBuild: release.releaseBuild,
    TuturuuuBuiltAt: release.builtAt,
    TuturuuuEngineSource: target.engineSource,
    TuturuuuSourceCommit: stable.sha,
    TuturuuuAppTree: git('rev-parse', 'HEAD:' + app),
    TuturuuuStoreFormats: await formatsOf(folder),
    LumenDataFormat: engine.lumenFormat,
  });
  save(builder, config);
  save(join(packaging, 'engine.json'), {
    version: '0.0.0',
    name: engine.version,
    commit: engine.commit,
    sha256: { 'lumen-darwin-arm64': engine.sha256 },
  });
  writeSource(folder, {
    commit: stable.sha,
    engine: engine.version,
    format: Number(engine.lumenFormat),
  });
}

// The protected signer and publisher independently re-read the catalog,
// reservation and artifact inspection before consuming the exact bytes.
export function authorize(action, selection, facts, now) {
  assert.ok(['sign', 'publish'].includes(action));
  assert.equal(selection.decision, 'build');
  assert.equal(facts.history.complete, true);
  assert.equal(facts.history.target, 'stable/macos/arm64');
  assert.equal(facts.reservation.slot, selection.slot);
  assert.equal(facts.reservation.sourceKey, selection.sourceKey);
  assert.equal(facts.reservation.versionKey, selection.versionKey);
  assert.equal(facts.reservation.active, true);
  assert.equal(facts.targetReady, true);
  const { stable, nightly, scheduledAt } = selection;
  assert.equal(policy.stableSlot(now), scheduledAt);
  assert.equal(facts.scheduledAt, scheduledAt);
  const latest = policy.latestNightly(
    { os: stable.os, arch: stable.arch },
    facts.catalog
  );
  assert.deepEqual(latest, nightly);
  lineage(facts.manifest, latest);
  assert.deepEqual(facts.manifest, selection.manifest);
  const { artifact } = facts;
  assert.equal(artifact.bundleId, PUBLIC.id);
  assert.equal(artifact.engineIdentifier, PUBLIC.id + '.lumen');
  if (action === 'publish') {
    assert.equal(artifact.engineReceipt.sha256, artifact.signedEngineSha256);
    assert.equal(artifact.engineReceipt.cdHash, artifact.engineCDHash);
    assert.equal(artifact.notarized, true);
    assert.equal(artifact.launchPinVerified, true);
  }
  assert.equal(artifact.feedUrl, PUBLIC.releases + LISTS.release);
  assert.notEqual(artifact.sha256, nightly.artifactSha256);
  assert.equal(artifact.engineSha256, nightly.engineSha256);
  assert.equal(artifact.sha, nightly.sha);
  assert.equal(stable.channel, 'stable');
  policy.checkStep(stable, action, {
    ...facts,
    nightly: latest,
    now,
    trigger: 'promotion',
  });
  return artifact.sha256;
}

if (import.meta.main) {
  try {
    const env = process.env;
    const event = JSON.parse(readFileSync(env.GITHUB_EVENT_PATH, 'utf8'));
    assert.equal(event.schedule, policy.stableCronUtc);
    assert.equal(env.GITHUB_EVENT_NAME, 'schedule');
    const packet = JSON.parse(
      readFileSync(join(env.STABLE_CHECKPOINT_DIR, 'promotion.json'), 'utf8')
    );
    assert.equal(packet.toolsSha, env.GITHUB_SHA);
    const selected = plan(packet, Date.now());
    if (selected.decision === 'build')
      await stage(
        join(env.STABLE_CHECKPOINT_DIR, 'source'),
        join(env.RUNNER_TEMP, 'stable'),
        selected
      );
    else console.log('Skipped Stable:', selected.reason);
  } catch {
    console.error(
      'Stable preparation stopped. Check protected evidence and pinned inputs.'
    );
    process.exitCode = 1;
  }
}
