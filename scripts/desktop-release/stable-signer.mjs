// Protected macOS jobs only. The build never handles signing material. The
// signer consumes the checked archive and the publisher reopens the signed zip.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  createReadStream,
  lstatSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { readInfo } from '../desktop-canary/verify/app-info.mjs';
import { unpackMacosBundle } from '../desktop-deployment/macos-bundle.mjs';
import { signerRoute } from './stable-route.mjs';
import {
  requireOwnedMac,
  withOwnedMacSigning,
  withMacosSigning,
} from '../desktop-deployment/sign-macos.mjs';
import {
  codeHashOf,
  ENGINE,
  ENGINE_ENTITLEMENTS,
  ENTITLEMENTS,
  ruleOf,
} from '../desktop-nightly-release/audit.mjs';
import { PUBLIC } from '../desktop-stable/contract.mjs';
import { checkpoint, release } from './stable-checkpoint.mjs';
import { authorize } from './stable-package.mjs';

const engineId = PUBLIC.id + '.lumen';
const digest = (bytes) => createHash('sha256').update(bytes).digest('hex');
function regular(file) {
  const stat = lstatSync(file);
  assert.ok(stat.isFile() && stat.nlink === 1);
  return readFileSync(file);
}

export function verifyRecord(info, stable, signed, receipt) {
  const { target } = checkpoint(process.env.STABLE_CHECKPOINT_DIR);
  assert.equal(info.TuturuuuEngineSource, target.engineSource);
  assert.equal(info.TuturuuuReleaseBuild, release.releaseBuild);
  assert.equal(info.TuturuuuReleaseVersion, release.releaseVersion);
  assert.equal(info.TuturuuuBuiltAt, release.builtAt);
  assert.equal(info.CFBundleIdentifier, PUBLIC.id);
  assert.equal(info.CFBundleShortVersionString, stable.version);
  assert.equal(info.CFBundleVersion, stable.build);
  assert.equal(info.TuturuuuBuild, stable.build);
  assert.equal(info.TuturuuuSourceCommit, stable.sha);
  assert.match(signed.sha256, /^[a-f0-9]{64}$/u);
  assert.match(signed.cdHash, /^[a-f0-9]{40}$/u);
  assert.notEqual(signed.sha256, stable.engineSha256);
  assert.equal(info.TuturuuuEngineSHA256, signed.sha256);
  assert.equal(info.TuturuuuEngineCDHash, signed.cdHash);
  assert.deepEqual(receipt, {
    source: stable.sha,
    build: stable.build,
    inputSha256: stable.engineSha256,
    ...signed,
  });
}

export function verify(app, stable, receipt) {
  const program = join(app, ENGINE);
  for (const [path, id] of [
    [app, PUBLIC.id],
    [program, engineId],
  ]) {
    execFileSync('/usr/bin/codesign', [
      '--verify',
      '--strict',
      '--deep',
      '-R',
      ruleOf(id),
      path,
    ]);
  }
  const signed = {
    sha256: digest(regular(program)),
    cdHash: codeHashOf(program),
  };
  const recorded = {
    source: stable.sha,
    build: stable.build,
    inputSha256: stable.engineSha256,
    ...signed,
  };
  verifyRecord(readInfo(app), stable, signed, receipt ?? recorded);
  return recorded;
}

// The protected inspector checks bundle contents and entitlements independently
// of the app checkout. No code from the promoted checkout runs on the signer.
export async function signStable({
  selection,
  refresh: readFacts,
  localSigner,
  unsigned,
  destination,

  inspect,
}) {
  const { stable } = selection;
  const first = await readFacts();
  const host = localSigner?.host ?? 'hosted';
  const route = signerRoute(first, host, Date.now());
  const refresh = async () => {
    const next = await readFacts();
    assert.deepEqual(signerRoute(next, host, Date.now()), route);
    return next;
  };
  const approved = authorize('sign', selection, first, Date.now());
  if (localSigner) {
    assert.notEqual(host, 'hosted');
    assert.deepEqual(route, localSigner.route);
    requireOwnedMac(route);
    assert.equal(
      await localSigner.claimOnce({
        reservationId: route.id,
        run: route.run,
        phase: 'sign',
        hostSha256: route.hostSha256,
        certificateSha256: route.certificateSha256,
        host,
        sha256: approved,
      }),
      true
    );
  }
  const app = await unpackMacosBundle(unsigned, destination, approved);
  await inspect(app, stable, 'built');
  for (const name of [
    '',
    'Contents',
    'Contents/Resources',
    'Contents/Resources/lumen',
  ])
    assert.ok(lstatSync(join(app, name)).isDirectory());
  const { target } = checkpoint(process.env.STABLE_CHECKPOINT_DIR);
  const bytes = regular(join(process.env.STABLE_CHECKPOINT_DIR, 'engine'));
  assert.equal(bytes.length, target.engineBytes);
  assert.equal(digest(bytes), stable.engineSha256);
  writeFileSync(join(app, ENGINE), bytes, { flag: 'wx', mode: 0o755 });
  await inspect(app, stable, 'whole');
  assert.equal(
    authorize('sign', selection, await refresh(), Date.now()),
    approved
  );
  let receipt;
  const session = localSigner
    ? (callback) => withOwnedMacSigning(callback, route)
    : withMacosSigning;
  await session(async ({ signStandaloneApp, notarize, stapleApp }) => {
    const signedDigest = await signStandaloneApp(app, {
      identifier: PUBLIC.id,
      entitlements: ENTITLEMENTS,
      programs: {
        [ENGINE]: { identifier: engineId, entitlements: ENGINE_ENTITLEMENTS },
      },
      // The shared isolated signer verifies these bytes before signing and
      // seals their post-signing SHA and CDHash into the outer app.
      enginePin: { size: bytes.length, sha256: stable.engineSha256 },
    });
    await inspect(app, stable, 'signed');
    receipt = verify(app, stable);
    assert.equal(receipt.sha256, signedDigest);
    const image = join(process.env.RUNNER_TEMP, 'Stable.dmg');
    execFileSync('/usr/bin/hdiutil', [
      'create',
      '-volname',
      PUBLIC.product,
      '-srcfolder',
      destination,
      '-format',
      'UDZO',
      image,
    ]);
    await notarize(image, async () =>
      assert.equal(
        authorize('sign', selection, await refresh(), Date.now()),
        approved
      )
    );
    stapleApp(app);
    verify(app, stable, receipt);
    execFileSync('/usr/bin/ditto', [
      '-c',
      '-k',
      '--keepParent',
      app,
      join(process.env.RUNNER_TEMP, 'Stable.zip'),
    ]);
  });
  return receipt;
}

export async function beforePublish({
  selection,
  refresh,
  zip,
  destination,
  inspect,
}) {
  const facts = await refresh();
  const approved = authorize('publish', selection, facts, Date.now());
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(zip)) hash.update(chunk);
  assert.equal(hash.digest('hex'), approved);
  mkdirSync(destination, { mode: 0o700 });
  execFileSync('/usr/bin/ditto', ['-x', '-k', zip, destination]);
  const app = join(destination, 'Tuturuuu.app');
  await inspect(app, selection.stable, 'signed');
  assert.ok(facts.artifact.engineReceipt);
  verify(app, selection.stable, facts.artifact.engineReceipt);
  execFileSync('/usr/sbin/spctl', ['--assess', '--type', 'execute', app]);
  const fresh = await refresh();
  assert.deepEqual(fresh.artifact.engineReceipt, facts.artifact.engineReceipt);
  assert.equal(authorize('publish', selection, fresh, Date.now()), approved);
  return approved;
}
