// Reads a made app: before the engine is in it, before it is signed, and from
// the finished files. An app that is not exactly the expected one stops here.
import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { mkdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { auditBundle } from '../desktop-deployment/audit-bundle.mjs';
import {
  assertInfo,
  ENGINE_IDENTIFIER,
  IDENTIFIER,
  PRODUCT,
  readInfo,
} from '../desktop-nightly/app-info.mjs';
import {
  archiveFiles,
  assertContents,
  assertFiles,
  ENGINE,
} from '../desktop-nightly/contents.mjs';
import {
  CHECKSUMS,
  checksums,
  DISK_IMAGE,
  FEED,
  UPDATE,
  updateFeed,
  describeFile,
} from '../desktop-nightly/release-files.mjs';
import {
  assertEntitlementsFile,
  assertFuses,
  assertRequirement,
  assertSignatures,
  TEAM,
} from '../desktop-nightly/signature.mjs';
import { buildFor, LISTS, PUBLIC } from './contract.mjs';
import { verifyArchive, verifyEngine, noticeHash } from './licences.mjs';
import { engine } from './engine.mjs';
import {
  assertRecord,
  assertSameIdentity,
  codeHashOf,
  identityOf,
} from './engine-identity.mjs';
import { assertProvenance } from './release-source.mjs';
import { assertStamped } from './news.mjs';

const NAME = `${PRODUCT}.app`;
/**
 * What macOS shows when it asks a person for this app. Stable names its own
 * words, because the shared check knows those of version 1.1.1.
 */
export const ASKING = Object.freeze({
  NSCameraUsageDescription:
    'Tuturuuu Meet uses the camera when you turn on video in a meeting.',
  NSMicrophoneUsageDescription:
    'Tuturuuu uses the microphone when you speak in a meeting or dictate a message.',
  NSAudioCaptureUsageDescription:
    'Tuturuuu Meet uses the sound of this Mac when you choose to share it in a meeting.',
});
/** Apple's marks of a Developer ID, which the app checks at its own start. */
const RELEASE_RULE = ['113635.100.6.1.13] exists', '113635.100.6.2.6] exists'];
/** Of other apps and of version 1.0, and of a development certificate. */
const FOREIGN = [
  'desktop.nightly',
  'desktop.canary',
  '113635.100.6.1.12',
  '113635.100.6.2.1]',
  LISTS.older,
  'preview-document',
  'sign-in-preview',
  'previewMenu',
];

export const sha256 = (bytes) =>
  createHash('sha256').update(bytes).digest('hex');

/** What the archive of the app has to say, and what may not stand in it. */
export function assertArchive(archive, source, files) {
  if (files.some(({ path }) => path.startsWith('dist/main/dev/')))
    throw new Error('The app holds development files');
  const needed = [...RELEASE_RULE, PUBLIC.releases, LISTS.release, source];
  for (const text of needed)
    if (!archive.includes(text)) throw new Error(`The app lacks ${text}`);
  for (const text of FOREIGN)
    if (archive.includes(text)) throw new Error(`The app holds ${text}`);
}

/** The version, the build and the data that the app says it can open. */
export function assertVersion(info, version) {
  assertInfo(info, version, ASKING);
  const wanted = {
    TuturuuuBuild: buildFor(version),
    LumenDataFormat: engine.lumenFormat,
  };
  for (const [key, value] of Object.entries(wanted))
    if (info[key] !== value) throw new Error(`Unexpected ${key} in Info.plist`);
  if (!/^1(?: [1-9]\d{0,8})*$/u.test(info.TuturuuuStoreFormats ?? ''))
    throw new Error('The app does not say which planner it can open');
}

/** Every file is there but the engine, which only the signing job has. */
async function assertFilesWithoutEngine(app) {
  let missing = '';
  try {
    await assertFiles(app);
  } catch (error) {
    missing = error.message;
  }
  if (missing !== `Missing in the app: ${ENGINE}`)
    throw new Error(missing || 'The engine is here too early');
}

/**
 * `stage` is `built`, `whole` once the engine is in it, or `signed`. Returns the
 * sum of the engine's own contents, which signing leaves as they are.
 */
export async function inspect(app, { version, source }, stage) {
  await auditBundle(app);
  await assertContents(app);
  const info = readInfo(app);
  assertVersion(info, version);
  assertProvenance(info, source);
  const path = join(app, 'Contents/Resources/app.asar');
  const archive = await readFile(path);
  assertArchive(archive, source, await archiveFiles(path));
  verifyArchive(archive);
  const at = archive.indexOf('export const BUILT = ');
  assertStamped(archive.toString('utf8', at, at + 400), version);
  await assertFuses(app);
  if (stage !== 'signed') assertRecord(info, stage);
  if (stage === 'built') return assertFilesWithoutEngine(app);
  await assertFiles(app);
  const { sum: engineHash, contents } = verifyEngine(join(app, ENGINE));
  if (stage === 'whole') {
    // Signing changes the file, so its sum is known only before that.
    if (engineHash !== engine.sha256)
      throw new Error('This is not the pinned engine of Lumen');
    await assertEntitlementsFile();
    return contents;
  }
  if (stage !== 'signed') throw new Error('Unknown stage');
  execFileSync('codesign', ['--verify', '--deep', '--strict', app], {
    stdio: 'pipe',
  });
  await assertSignatures(app, TEAM);
  for (const [path, identifier] of [
    [app, IDENTIFIER],
    [join(app, ENGINE), ENGINE_IDENTIFIER],
  ]) {
    const { stdout } = spawnSync('codesign', ['-d', '-r-', path], {
      encoding: 'utf8',
    });
    assertRequirement(stdout, TEAM, identifier);
  }
  const codeHash = codeHashOf(app);
  assertRecord(info, stage, { sha256: engineHash, codeHash });
  const identity = assertSameIdentity(identityOf(app));
  console.log(
    JSON.stringify({
      signed_engine_sha256: engineHash,
      signed_engine_cdhash: codeHash,
      signed_engine_identity: identity,
      notice_text_sha256: noticeHash,
      commit: info.TuturuuuSourceCommit,
      appTree: info.TuturuuuAppTree,
      version: info.CFBundleShortVersionString,
    })
  );
  return contents;
}

/** The list for installed copies names exactly this version and this zip. */
export function assertList(list, version, zip) {
  const published = list?.releases?.[0]?.updateTo?.pub_date;
  if (Number.isNaN(Date.parse(published ?? '')))
    throw new Error('The list of updates has no time');
  const expected = updateFeed(version, published, zip);
  if (JSON.stringify(list) !== JSON.stringify(expected))
    throw new Error('The list of updates names another version or zip');
}

/**
 * Checks finished files as a person's Mac would, without credentials. The app
 * from the zip is left in OUTPUT/zip.
 */
export async function inspectRelease(release, output, request) {
  const run = (command, ...args) =>
    execFileSync(command, args, { stdio: 'pipe' });
  if (
    (await readFile(join(release, CHECKSUMS), 'utf8')) !==
    (await checksums(release))
  )
    throw new Error('The files differ from their checksums');
  assertList(
    JSON.parse(await readFile(join(release, FEED), 'utf8')),
    request.version,
    await describeFile(join(release, UPDATE))
  );
  const image = join(release, DISK_IMAGE);
  const mount = join(output, 'mount');
  for (const path of [
    output,
    mount,
    join(output, 'image'),
    join(output, 'zip'),
  ])
    await mkdir(path);
  run('xcrun', 'stapler', 'validate', image);
  const how = ['-readonly', '-nobrowse', '-mountpoint', mount];
  run('hdiutil', 'attach', ...how, image);
  try {
    run('ditto', join(mount, NAME), join(output, 'image', NAME));
  } finally {
    run('hdiutil', 'detach', mount);
  }
  run('ditto', '-x', '-k', join(release, UPDATE), join(output, 'zip'));
  for (const folder of ['image', 'zip']) {
    const app = join(output, folder, NAME);
    await inspect(app, request, 'signed');
    run('spctl', '--assess', '--type', 'execute', app);
  }
  // The app in the image has no ticket of its own; the image carries it.
  run('xcrun', 'stapler', 'validate', join(output, 'zip', NAME));
  return join(output, 'zip', NAME);
}
