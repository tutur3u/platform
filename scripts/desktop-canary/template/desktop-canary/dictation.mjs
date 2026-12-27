// Usage: dictation.mjs FOLDER ARCHIVE LIST SHA256
// Gives Tuturuuu (Canary) what dictation on this Mac needs, after make.mjs:
// the programs that turn speech into text, beside the engine of Lumen. Without
// this step the app is whole too, only without dictation on this Mac. FOLDER is
// the source that make.mjs made. LIST is a JSON file with the checksums of ARCHIVE and of
// each program in it, and SHA256 is the checksum of LIST itself. Neither the
// list nor the archive is part of this repository.
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  chmodSync,
  existsSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { CANARY } from './rule.mjs';

const APP = 'apps/desktop/app';
const BUILDER = `${APP}/packaging/electron-builder.json`;
const CONTENTS = 'scripts/desktop-nightly/contents.mjs';
const LICENCES = 'licenses';
/** Where the finished app has them. The engine looks there and nowhere else. */
const PLACE = 'Contents/Resources/lumen/speech';

const isNamed = (data, digest) =>
  /^[a-f0-9]{64}$/u.test(digest) &&
  createHash('sha256').update(data).digest('hex') === digest;

function check(path, { bytes, digest }) {
  const found = readFileSync(path);
  if (found.length !== bytes || !isNamed(found, digest))
    throw new Error('These are not the programs that were named');
}

/** Every file in a folder. Anything else in it, such as a link, stops this. */
function filesIn(folder) {
  return readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const path = join(folder, entry.name);
    if (entry.isDirectory()) return filesIn(path);
    if (!entry.isFile() || lstatSync(path).nlink !== 1)
      throw new Error('The archive holds something other than files');
    return [path];
  });
}

function changeOnce(path, from, to) {
  const text = readFileSync(path, 'utf8');
  if (text.split(from).length !== 2)
    throw new Error(`Not exactly once in ${path}: ${from}`);
  writeFileSync(
    path,
    text.replace(from, () => to)
  );
}

function read(listFile, sha256) {
  // Read once, so what is checked is what is used.
  const text = readFileSync(listFile);
  if (!isNamed(text, sha256))
    throw new Error('This is not the list that was named');
  return JSON.parse(text);
}

/**
 * For the finished app: the programs of the list are there, before signing with
 * the checksums that were named, and no other. Without a list there are none.
 * Who signed them, and with which rights, is checked with all other programs.
 */
export function assertDictation({ app, unsigned, list, sha256 }) {
  const files = list ? read(list, sha256).files : {};
  const names = Object.keys(files).sort().join();
  for (const one of [app, unsigned]) {
    const place = join(one, PLACE);
    const found = existsSync(place)
      ? filesIn(place).map((path) => relative(place, path))
      : [];
    const programs = found.filter((name) => !name.startsWith(`${LICENCES}/`));
    if (programs.sort().join() !== names || (!names && found.length))
      throw new Error('Other programs for dictation than were named');
  }
  for (const [name, file] of Object.entries(files))
    check(join(unsigned, PLACE, name), file);
  return Object.keys(files).length;
}

/** The programs' places in the finished app, for the list of the signer. */
export function addDictation({ folder, archive, list: listFile, sha256 }) {
  const list = read(listFile, sha256);
  const builder = join(folder, BUILDER);
  const config = JSON.parse(readFileSync(builder, 'utf8'));
  if (config.appId !== CANARY)
    throw new Error(`This step is for ${CANARY} and no other`);
  // Exactly the engine and the script that ends it are packed so far.
  const packed = config.mac.extraResources.find(({ to }) => to === 'lumen');
  if (packed?.filter?.join() !== 'lumen,guardian.cjs')
    throw new Error('Something else is packed beside the engine');
  const target = join(folder, APP, 'engine/speech');
  if (existsSync(target)) throw new Error('The programs are there already');
  const { artifact, files, folder: inside } = list;
  const names = Object.keys(files);
  if (
    !names.length ||
    [inside, ...names].some((name) => !/^[a-z0-9][a-z0-9.-]*$/iu.test(name))
  )
    throw new Error('Unexpected names in the list');
  check(archive, artifact);

  const scratch = mkdtempSync(join(tmpdir(), 'dictation-'));
  try {
    execFileSync('/usr/bin/tar', [
      '-xzf',
      archive,
      '-C',
      scratch,
      ...[...names, LICENCES].map((name) => `${inside}/${name}`),
    ]);
    const from = join(scratch, inside);
    for (const name of names) check(join(from, name), files[name]);
    const found = filesIn(from).map((path) => relative(from, path));
    const licences = found.filter((name) => name.startsWith(`${LICENCES}/`));
    if (!licences.length) throw new Error('The licences are missing');
    if (found.length !== names.length + licences.length)
      throw new Error('Unexpected files in the archive');
    for (const name of found) {
      const path = join(target, name);
      mkdirSync(join(path, '..'), { recursive: true });
      writeFileSync(path, readFileSync(join(from, name)));
      chmodSync(path, names.includes(name) ? 0o755 : 0o644);
    }
    // Exactly these files, for the packager and for the check of the app.
    packed.filter.push(...found.map((name) => `speech/${name}`));
    writeFileSync(builder, `${JSON.stringify(config, null, 2)}\n`);
    changeOnce(
      join(folder, CONTENTS),
      '  ENGINE,\n  GUARDIAN,\n',
      `  ENGINE,\n  GUARDIAN,\n${found
        .map((name) => `  ${JSON.stringify(`${PLACE}/${name}`)},\n`)
        .join('')}`
    );
    return names.map((name) => `${PLACE}/${name}`).sort();
  } finally {
    rmSync(scratch, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [folder, archive, list, sha256] = process.argv.slice(2);
  if (!sha256)
    throw new Error(
      'A folder, an archive, a list and its checksum are required'
    );
  const programs = addDictation({
    folder: resolve(folder),
    archive: resolve(archive),
    list: resolve(list),
    sha256,
  });
  console.log(programs.join('\n'));
}
