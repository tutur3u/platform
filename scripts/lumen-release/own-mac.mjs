import { createHash } from 'node:crypto';
import { copyFile, lstat, mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  DISK_IMAGE,
  digest,
  feedText,
  UPDATE,
  writeChecksums,
} from './release-files.mjs';
import {
  MAC_PROGRAM,
  readStandalone,
  STANDALONE_FILES,
} from './standalone.mjs';

/** What our own Mac signs. */
export const SIGNED_FILES = [DISK_IMAGE, UPDATE, MAC_PROGRAM];
/** What a release takes from the build as it is. */
export const BUILT_FILES = STANDALONE_FILES.filter(
  (name) => name !== MAC_PROGRAM
);
/** Only the account that signs adds lines to this file. */
const LOG = '/Library/AppSigning/log/signatures.log';

/** Puts a release together: the signed files, and the other programs of the same build. */
export async function collect(signed, programs, output, now = new Date()) {
  const { version } = await readStandalone(programs);
  await mkdir(output);
  for (const name of SIGNED_FILES)
    await copyFile(join(signed, name), join(output, name));
  for (const name of BUILT_FILES)
    await copyFile(join(programs, name), join(output, name));
  await writeFile(join(output, 'releases.json'), feedText(version, now));
  await writeChecksums(output);
}

/** The digest of the list that the build stored, worked out from the files of a release. */
export async function programsDigest(directory) {
  const hash = createHash('sha256');
  for (const name of BUILT_FILES)
    hash.update(`${await digest(join(directory, name))}  ${name}\n`);
  return hash.digest('hex');
}

/** Refuses a file that the account of `me`, or a whole group, could have changed. */
export async function checkOwner(file, me, look = lstat) {
  for (let path = file; ; path = dirname(path)) {
    const found = await look(path);
    const kind = path === file ? found.isFile() : found.isDirectory();
    if (!kind || found.uid === me || (found.mode & 0o022) !== 0)
      throw new Error(`${path} is not protected`);
    if (path === dirname(path)) return;
  }
}

/** Refuses Mac files that our own Mac did not sign for this commit and version. */
export async function checkSigned(
  directory,
  commit,
  version,
  { log = LOG, check = checkOwner } = {}
) {
  await check(log, process.getuid());
  const sums = [];
  for (const name of SIGNED_FILES)
    sums.push(await digest(join(directory, name)));
  const [image, update, program] = sums;
  const wanted = `signed app=lumen commit=${commit} version=${version} dmg=${image} zip=${update} program=${program} `;
  const lines = (await readFile(log, 'utf8')).split('\n').slice(0, -1);
  // Each line begins with its time.
  if (!lines.some((line) => line.replace(/^\S+ /u, '').startsWith(wanted)))
    throw new Error('Our own Mac did not sign these files');
}
