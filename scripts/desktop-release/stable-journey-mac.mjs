// Disposable hosted Mac only. The outer job also restores the runner on cancellation.
import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  renameSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import {
  assertFresh,
  assertNoPrompt,
  assertOff,
  connectionOff,
  letNetworkBack,
  networkReturned,
  newKeychain,
  PATHS,
  run,
  Started,
  until,
  works,
} from '../desktop-canary/signed-use/mac.mjs';
import { readInfo } from '../desktop-nightly/app-info.mjs';
import {
  describeFile,
  FEED,
  UPDATE,
  updateFeed,
} from '../desktop-nightly/release-files.mjs';
import { assertSignatures, TEAM } from '../desktop-nightly/signature.mjs';
import { asked, down, up } from '../desktop-stable/address.mjs';
import { LISTS, PUBLIC } from '../desktop-stable/contract.mjs';
import { OTHER_LIST } from '../desktop-stable/feed.mjs';
import {
  appNow,
  assertKept,
  assertSettingsFirst,
  assertStopped,
  declineOffer,
  fill,
  NEWER,
  openNew,
  TARGET,
} from '../desktop-stable/made-up.mjs';
import { assertPublic } from '../desktop-stable/older.mjs';
import { finishRecovery, isInstallingIn } from '../desktop-stable/proof.mjs';
import { checkZip, previousStable } from './stable-journey.mjs';

import { ENGINE, codeHashOf } from '../desktop-nightly-release/audit.mjs';

// The health endpoint reports the embedded package version. The signed
// source and engine hashes are checked independently of this internal value.
const UPDATED = {
  ...NEWER,
  menu: ['Go', 'Mira'],
  engine: { version: '0.7.3', format: '23' },
};
const menu = ['Tuturuuu', 'Updates', 'Install now'];
function identity(app, expected) {
  const info = readInfo(app);
  assert.equal(info.CFBundleIdentifier, PUBLIC.id);
  assert.equal(info.CFBundleShortVersionString, expected.version);
  assert.equal(info.CFBundleVersion, expected.build);
  assert.ok(works('codesign', '--verify', '--deep', '--strict', app));
  assert.ok(works('spctl', '--assess', '--type', 'execute', app));
}

async function installUpdate(old, stable) {
  assert.ok(await until(300, () => old.asked('item', ...menu) === 'plain'));
  assert.ok(asked(FEED) > 0 && asked(UPDATE) > 0);
  assert.equal(asked(OTHER_LIST), 0);
  identity(TARGET.app, previousStable);
  const since = Date.now();
  assert.ok(old.hands('menu', ...menu));
  assert.ok(await until(60, () => !old.isRunning()));
  const pid = await until(300, () => {
    const found = appNow();
    if (
      !found ||
      found === old.pid ||
      isInstallingIn(run('launchctl', 'list'), PUBLIC.id)
    )
      return false;
    return (
      readInfo(TARGET.app).CFBundleShortVersionString === stable.version &&
      found
    );
  });
  assert.ok(pid);
  return Object.assign(new Started(TARGET, pid), { since });
}

export async function exercise(input) {
  assert.ok(!existsSync(join(process.env.RUNNER_TEMP, 'address')));
  const root = mkdtempSync(join(process.env.RUNNER_TEMP, 'weekly-'));
  try {
    await exerciseIn(root, input);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

async function exerciseIn(
  root,
  { stable, previous, artifact, zip, previousZip, inspect, recheck }
) {
  const feed = join(root, 'release');
  mkdirSync(feed);
  mkdirSync(PATHS.shown, { recursive: true });
  assertFresh(TARGET);
  await assertStopped('A prior app is running');
  const file = join(feed, UPDATE);
  copyFileSync(zip, file);
  await checkZip(file, artifact);
  writeFileSync(
    join(feed, FEED),
    JSON.stringify(
      updateFeed(stable.version, new Date().toISOString(), artifact)
    ),
    { flag: 'wx' }
  );
  const unpack = async (archive, expected, name) => {
    const folder = join(root, name);
    await assertPublic(archive, { ...expected, list: LISTS.release }, folder);
    const app = join(folder, 'Tuturuuu.app');
    identity(app, expected);
    return app;
  };
  const candidate = await unpack(
    file,
    { ...artifact, version: stable.version, build: stable.build },
    'candidate'
  );
  const verify = async (app) => {
    identity(app, stable);
    const engine = join(app, ENGINE);
    assert.equal(
      (await describeFile(engine)).sha256,
      artifact.engineReceipt.sha256
    );
    assert.equal(codeHashOf(engine), artifact.engineReceipt.cdHash);
    assert.notEqual(
      await inspect(
        app,
        structuredClone(stable),
        'signed',
        structuredClone(artifact.engineReceipt)
      ),
      false
    );
  };
  await verify(candidate);
  const installPrevious = async (name) => {
    const source = await unpack(previousZip, previous, name);
    await assertSignatures(source, TEAM);
    run('ditto', source, TARGET.app);
    assert.ok(works('diff', '-r', '--no-dereference', TARGET.app, source));
    identity(TARGET.app, previous);
    await assertSignatures(TARGET.app, TEAM);
  };
  const exact = async () => {
    assert.ok(works('diff', '-r', '--no-dereference', TARGET.app, candidate));
    await verify(TARGET.app);
  };
  const retained = async (started, entries, profile) => {
    await started.home();
    await assertKept(started, entries, profile);
    assertNoPrompt();
    await started.quit();
    await assertStopped('App or engine did not quit');
  };
  await recheck();
  assertFresh(TARGET);
  newKeychain();
  await installPrevious('prior');
  let entries;
  try {
    await up(stable.version, feed, LISTS.release);
    const old = await openNew();
    await old.firstPage();
    await assertSettingsFirst(old);
    entries = await fill(old, 'sk-made-up-' + randomUUID(), NEWER);
    identity(TARGET.app, previous);
    const started = await installUpdate(old, stable);
    await exact();
    await started.home();
    await declineOffer(started);
    await assertKept(started, entries, UPDATED);
    assertNoPrompt();
    await started.quit();
    await assertStopped('Updated app did not quit');
  } finally {
    assert.deepEqual(await down(), []);
  }
  const recovery = await connectionOff();
  try {
    await assertOff();
    assert.ok(works('diff', '-r', '--no-dereference', TARGET.app, candidate));
    await retained(await openNew(), entries, UPDATED);
    await assertOff();
  } finally {
    letNetworkBack();
    assert.ok(await finishRecovery(recovery));
    assert.ok(await networkReturned());
  }
  await recheck();
  await exact();
  await assertStopped('Cannot restore over a running app');
  renameSync(TARGET.app, join(root, 'updated.app'));
  await installPrevious('rollback');
  await retained(await openNew(), entries, NEWER);
  identity(TARGET.app, previous);
  await recheck();
}
