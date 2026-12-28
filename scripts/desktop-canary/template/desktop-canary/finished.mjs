// Usage: finished.mjs APP APP_ID
// Reads the files of a finished app that is expected to be APP_ID. Tuturuuu
// (Canary) and the app for a trial have to hold their own rule for signatures
// in their archive and no other. Every other app holds the rule of the release
// there, and nothing of Canary in any file. Electron's own program names Apple's
// intermediate certificate for development too, so that one text may stand there
// once. Tuturuuu (Canary) also has to say which data it can open.
import {
  closeSync,
  constants,
  fstatSync,
  openSync,
  readdirSync,
  readFileSync,
  realpathSync,
} from 'node:fs';
import { join, relative, resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { readInfo } from '../desktop-nightly/app-info.mjs';
import { APPS, engineOf } from './rule.mjs';

const APPLES = '113635.100.6.2.1]';
const OF_CANARY = ['desktop.canary', '113635.100.6.1.12', APPLES];
const OF_RELEASE = ['113635.100.6.1.13] exists', '113635.100.6.2.6] exists'];
const ELECTRON =
  'Contents/Frameworks/Electron Framework.framework/Versions/A/Electron Framework';

function count(bytes, text) {
  let found = 0;
  for (let at = bytes.indexOf(text); at >= 0; at = bytes.indexOf(text, at + 1))
    found += 1;
  return found;
}

/**
 * Every file once, as a pair of its own path inside the app and its bytes. A
 * bundle has links to its own folders, and one that leads out is refused.
 */
export function filesOf(app) {
  const root = realpathSync(app);
  const places = readdirSync(root, { recursive: true, withFileTypes: true })
    .filter((entry) => !entry.isDirectory())
    .map((entry) => realpathSync(join(entry.parentPath, entry.name)));
  return [...new Set(places)].flatMap((path) => {
    if (!path.startsWith(root + sep))
      throw new Error('A link leads out of the app');
    // The path is resolved, so a link here has only just taken its place.
    const file = openSync(
      path,
      constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
    );
    try {
      return fstatSync(file).isFile()
        ? [[relative(root, path), readFileSync(file)]]
        : [];
    } finally {
      closeSync(file);
    }
  });
}

/** `files` are pairs of a path inside the app and its bytes. */
export function assertRule(id, archive, files) {
  if (!Object.hasOwn(APPS, id)) {
    const refuse = (text, path) => {
      throw new Error(`This app holds something of Canary: ${text}, ${path}`);
    };
    for (const text of OF_CANARY) {
      if (archive.includes(text)) refuse(text, 'app.asar');
      for (const [path, bytes] of files) {
        const mayStand = path === ELECTRON && text === APPLES;
        if (count(bytes, text) > (mayStand ? 1 : 0)) refuse(text, path);
      }
    }
    if (!OF_RELEASE.every((text) => archive.includes(text)))
      throw new Error('This app has lost its rule');
    return 'the rule of the release, and nothing of Canary';
  }
  const others = Object.keys(APPS).filter((other) => other !== id);
  const rules = (name) => [
    `signedAs('${name}')`,
    `signedAs('${engineOf(name)}')`,
  ];
  if (
    !['desktop.canary', ...OF_RELEASE, ...rules(id)].every((text) =>
      archive.includes(text)
    )
  )
    throw new Error('This app has not got its rule');
  if (
    [...OF_CANARY.slice(1), ...others.flatMap(rules)].some((text) =>
      archive.includes(text)
    )
  )
    throw new Error('This app holds another rule too');
  return 'its own rule, and no other';
}

/** What the script that installs the app compares with the one before. */
export function formatsIn(info) {
  const list = info.TuturuuuStoreFormats;
  const lumen = info.LumenDataFormat;
  const isNumber = '[1-9][0-9]{0,8}';
  if (
    typeof list !== 'string' ||
    !new RegExp(`^1(?: ${isNumber})*$`, 'u').test(list) ||
    typeof lumen !== 'string' ||
    !new RegExp(`^${isNumber}$`, 'u').test(lumen)
  )
    throw new Error('This app does not say which data it can open');
  return `it can open ${list} of the planner and ${lumen} of Lumen`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const app = resolve(process.argv[2]);
  const expected = process.argv[3];
  const info = readInfo(app);
  const id = info.CFBundleIdentifier;
  if (!expected || id !== expected) throw new Error('This is another app');
  const files = filesOf(app);
  const archive = readFileSync(join(app, 'Contents/Resources/app.asar'));
  console.log(
    `${id}: ${files.length} files read, ${assertRule(id, archive, files)}`
  );
  if (Object.hasOwn(APPS, id)) console.log(formatsIn(info));
}
