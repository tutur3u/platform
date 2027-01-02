// Usage: update.mjs TOOLS_FOLDER RELEASE_FOLDER OLDER_ZIP, on a hosted Mac only.
// Installs a public version, uses it with made-up entries, and lets it update
// itself from the real website, as on the Mac of a person. Nothing stands in for
// the website here; the check before signing does that with its own list. The
// steps come from TOOLS_FOLDER, a fixed commit of main that knows both versions.
// The log is public: it gets the names of the steps and fixed words only.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { checkLists, expectedFrom, sha256 } from './lists.mjs';
import { receipt, writeReceipt } from './receipt.mjs';

const env = process.env;
if (
  env.GITHUB_ACTIONS !== 'true' ||
  env.RUNNER_ENVIRONMENT !== 'github-hosted' ||
  process.platform !== 'darwin' ||
  process.arch !== 'arm64'
)
  throw new Error('This check changes the login keychain: hosted Macs only');
const [tools, release, olderZip] = process.argv
  .slice(2)
  .map((path) => resolve(path));
assert.ok(olderZip, 'The tools, the release and the older zip are required');
const from = (path) => import(pathToFileURL(join(tools, 'scripts', path)).href);

const mac = await from('desktop-canary/signed-use/mac.mjs');
const { NOT_TESTED, Stop } = await from('desktop-canary/signed-use/words.mjs');
const { PRODUCT, readInfo } = await from('desktop-nightly/app-info.mjs');
const { assertSignatures, TEAM } = await from('desktop-nightly/signature.mjs');
const { ENGINE } = await from('desktop-nightly/contents.mjs');
const { LISTS, OLDER, PUBLIC } = await from('desktop-stable/contract.mjs');
// Versions before 1.1.2 have the engine that `engine-pin.mjs` names.
const { engine } = await from(
  existsSync(join(tools, 'scripts/desktop-stable/engine.mjs'))
    ? 'desktop-stable/engine.mjs'
    : 'desktop-stable/engine-pin.mjs'
);
const { inspectRelease } = await from('desktop-stable/inspect.mjs');
const made = await from('desktop-stable/made-up.mjs');
const { assertPublic } = await from('desktop-stable/older.mjs');
const { isInstallingIn } = await from('desktop-stable/proof.mjs');
const { need, TARGET } = made;
const { step, until } = mac;

const MINUTES = 30;
const expected = await expectedFrom(env);
assert.equal(expected.channel, 'stable', 'Only Stable has this check');
const older = OLDER[env.UPDATE_FROM];
assert.ok(
  older?.isNative,
  'This version does not update itself to the release'
);
assert.equal(env.TOOLS_SHA, expected.tools, 'Other steps than reviewed');
assert.equal(engine.sha256, expected.engineSha256, 'Another engine was pinned');
const inspected = join(env.RUNNER_TEMP, 'inspected');
const candidate = join(inspected, 'zip', `${PRODUCT}.app`);
const MENU = [PRODUCT, 'Updates', 'Install now'];

const infoNow = () => {
  try {
    return readInfo(TARGET.app);
  } catch {
    // The installer is just putting the new one there.
    return {};
  }
};
const engineNow = () => sha256(readFileSync(join(TARGET.app, ENGINE)));
const isInstalled = () =>
  infoNow().CFBundleShortVersionString === expected.version &&
  !isInstallingIn(mac.run('launchctl', 'list'), PUBLIC.id);

/** What runs now is the allowed app, file by file, and macOS takes it as ours. */
async function assertInstalled() {
  const info = infoNow();
  need(info.CFBundleShortVersionString === expected.version, 'The version');
  need(info.CFBundleVersion === expected.build, 'The build');
  need(
    mac.works('diff', '-r', '--no-dereference', TARGET.app, candidate),
    'The installed files differ from the release'
  );
  need(
    mac.works('codesign', '--verify', '--deep', '--strict', TARGET.app),
    'The signature'
  );
  need(engineNow() === expected.signedEngineSha256, 'The signed engine');
  await assertSignatures(TARGET.app, TEAM);
  need(
    mac.works('spctl', '--assess', '--type', 'execute', TARGET.app),
    'macOS'
  );
}

setTimeout(
  () =>
    step('time', () => {
      throw new Stop(NOT_TESTED, 'This took too long');
    }),
  MINUTES * 60_000
).unref();

let found;
await step('the public lists name the release', async () => {
  found = await checkLists(expected);
});
await step('the public files are the signed release', () =>
  inspectRelease(release, inspected, {
    version: expected.version,
    source: expected.sha,
  })
);
await step('the older version is the public one', () =>
  assertPublic(
    olderZip,
    { ...older, list: LISTS.release },
    join(env.RUNNER_TEMP, 'older-app')
  )
);

let started;
let entries;
await step(`install ${older.version}`, async () => {
  mac.assertFresh(TARGET);
  mac.newKeychain();
  rmSync(TARGET.app, { force: true, recursive: true });
  execFileSync('/usr/bin/ditto', ['-x', '-k', olderZip, '/Applications']);
  need(infoNow().CFBundleVersion === older.build, 'The build', NOT_TESTED);
});
await step(`first start of ${older.version}`, async () => {
  started = await made.openNew();
  await started.firstPage();
});
await step('made-up entries', async () => {
  // Steps from before 1.1.2 know one form of both versions.
  const shown = made.shownBy?.(older) ?? made.NEWER;
  entries = await made.fill(started, `sk-made-up-${randomUUID()}`, shown);
});
await step(`${older.version} finds the update on the website`, async () => {
  const isReady = () => started.asked('item', ...MENU) === 'plain';
  need(await until(420, isReady), 'The update was not offered');
  need(infoNow().CFBundleVersion === older.build, 'It was installed too early');
});
await step('install now', async () => {
  const old = started.pid;
  const since = Date.now();
  need(started.hands('menu', ...MENU), 'Install now', NOT_TESTED);
  need(
    await until(60, () => !started.isRunning()),
    'The older app did not end'
  );
  const pid = await until(300, () => {
    const now = made.appNow();
    return now !== old && isInstalled() && now;
  });
  need(pid, 'The new app did not start');
  started = Object.assign(new mac.Started(TARGET, pid), { since });
});
await step('installed files', assertInstalled);
await step('no to the offer of the lock', () => made.declineOffer(started));
await step('the entries are still there', async () => {
  await started.home();
  await made.assertKept(started, entries, made.NEWER);
  mac.assertNoPrompt();
});
await step('quit', () => started.quit());
await step('the public lists are unchanged', async () => {
  assert.deepEqual(await checkLists(expected), found);
});
await writeReceipt(
  join(env.RUNNER_TEMP, 'update-receipt.json'),
  receipt(
    'update',
    expected,
    {
      ...found,
      from: {
        version: older.version,
        build: older.build,
        sha256: older.sha256,
      },
      installedUpdate: true,
      installed: {
        version: infoNow().CFBundleShortVersionString,
        build: infoNow().CFBundleVersion,
        team: TEAM,
        signedEngineSha256: engineNow(),
        archive: sha256(
          readFileSync(join(TARGET.app, 'Contents/Resources/app.asar'))
        ),
      },
    },
    env
  )
);
console.log('PASS the installed app updated itself from the website');
process.exit(0);
