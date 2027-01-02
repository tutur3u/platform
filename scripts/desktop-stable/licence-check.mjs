// Usage: licence-check.mjs list APP ENGINE_SHA256
// Compares what an app is made of with the last approved list. The same parts,
// or others under known licences, go on. An unknown licence or a missing source
// package stops the release; `LicenceStop` says which. `list` prints what an app
// would add to approved-licences.json, for the person who approves it.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

export const approved = JSON.parse(
  readFileSync(new URL('./approved-licences.json', import.meta.url), 'utf8')
);
/** They ask for their notice only. Any other licence needs an approval. */
const NOTICE_ONLY = new Set([
  '0BSD',
  'Apache-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BlueOak-1.0.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'OFL-1.1',
  'Unlicense',
  'Zlib',
]);
const LINE = '='.repeat(78);
const ENGINE_INTRO = `${LINE}\nLumen’s engine, which answers in the app. What follows is its own list.\n${LINE}\n`;
const RESOURCES = 'Contents/Resources';
const ELECTRON =
  'Contents/Frameworks/Electron Framework.framework/Versions/A/Resources/Info.plist';
const OWN_FILES = ['LICENSE.electron.txt', 'LICENSES.chromium.html'];

const sha256 = (bytes) => createHash('sha256').update(bytes).digest('hex');

/** `reason` is one of `new_licence`, `missing_notices` and `missing_source`. */
export class LicenceStop extends Error {
  constructor(reason, what) {
    super(`${reason}: ${what.join('; ')}`);
    this.reason = reason;
  }
}
const need = (isThere, reason, ...what) => {
  if (!isThere) throw new LicenceStop(reason, what);
};

/** The last parentheses of a line, which may hold others. */
function licenceIn(line) {
  if (/^\s/u.test(line) || !line.endsWith(')')) return null;
  let depth = 0;
  for (let at = line.length - 1; at > 0; at -= 1) {
    if (line[at] === ')') depth += 1;
    if (line[at] === '(') depth -= 1;
    if (depth === 0)
      return line[at - 1] === ' ' ? line.slice(at + 1, -1) : null;
  }
  return null;
}

/**
 * Each text with the names and licences above it. Some texts have such a line
 * of their own, so only a whole heading begins a new one. What does not read as
 * a heading stays in the text before it, and `isPlain` is false there.
 */
export function blocksOf(text) {
  const start = text.indexOf(`\n${LINE}\n`);
  need(start !== -1, 'missing_notices', 'the app lists no licences');
  const lines = text
    .slice(start + 1)
    .replace(ENGINE_INTRO, '')
    .split('\n');
  const blocks = [];
  for (let at = 0; at < lines.length; at += 1) {
    const end = lines[at] === LINE ? lines.indexOf(LINE, at + 1) : -1;
    const names = end === -1 ? [] : lines.slice(at + 1, end);
    if (names.length && lines[end + 1] === '' && names.every(licenceIn)) {
      blocks.push({ names, body: [] });
      at = end;
    } else if (blocks.length) blocks.at(-1).body.push(lines[at]);
  }
  return blocks.map(({ names, body }) => ({
    names,
    licences: [...new Set(names.map(licenceIn))],
    sum: sha256(body.join('\n').trim()),
    isEmpty: body.join('').trim() === '',
    isPlain: !body.includes(LINE),
  }));
}

const isKnown = (licence, known) =>
  licence
    .split(' OR ')
    .some((choice) => choice.split(' AND ').every((one) => known.has(one)));

/** Without the remark that may follow, such as which version it was read from. */
const baseOf = (licence) => licence.split('. ')[0];

/**
 * What the last approval covers: a known licence, or the same text under words
 * that were approved with it, such as "as stated below".
 */
export function checkNotices(text, list = approved) {
  const known = new Set(list.licences);
  const words = new Set(list.words);
  const texts = new Set(list.texts);
  const covers = ({ licences, sum, isPlain }) => {
    const bases = licences.map(baseOf);
    const areKnown = bases.every((base) => isKnown(base, known));
    if (areKnown && isPlain) return true;
    return (
      texts.has(sum) &&
      bases.every((base) => isKnown(base, known) || words.has(base))
    );
  };
  const blocks = blocksOf(text);
  const empty = blocks.filter(({ isEmpty }) => isEmpty);
  need(
    !empty.length,
    'missing_notices',
    ...empty.flatMap(({ names }) => names)
  );
  const fresh = blocks.filter((block) => !covers(block));
  need(!fresh.length, 'new_licence', ...fresh.flatMap(({ names }) => names));
}

/**
 * The libraries whose licences ask for their source. `libraries` is what the app
 * knows of its engine; an engine from the approved list needs no such words.
 */
export function checkParts(
  { engine, libraries, electron, files, notices },
  list = approved
) {
  const { sources } = list;
  need(
    notices.includes(`\nLumen’s engine, SHA-256 before signing ${engine}\n`),
    'missing_notices',
    'the list is not about this engine'
  );
  const parts = list.engines[engine] ?? libraries;
  for (const name of ['bun', 'webkit', 'tinycc'])
    need(
      parts?.[name] && parts[name] === sources[name],
      'missing_source',
      `${name} ${parts?.[name] ?? 'unknown'}`
    );
  need(
    electron === sources.electron,
    'missing_source',
    `electron ${electron ?? 'unknown'}`
  );
  for (const name of OWN_FILES)
    need(files[name] === list.electron[name], 'new_licence', name);
  for (const name of sources.named)
    need(
      notices.includes(sources.address + name),
      'missing_source',
      `the app does not name ${name}`
    );
}

/**
 * Every source file can be had by everybody, byte for byte. `library` is the
 * address that the app itself shows, which may belong to another version.
 */
export async function checkSources(
  files,
  library,
  send = fetch,
  list = approved
) {
  const { address, entry } = list.sources;
  const wanted = files.map((file) => ({ ...file, url: address + file.name }));
  const first = files.find(({ name }) => name === entry);
  assert.ok(first, 'The approved list has no first source file');
  need(library, 'missing_source', 'the app shows no address for its sources');
  if (library !== address + entry) wanted.unshift({ ...first, url: library });
  for (const { url, size, sha256: sum } of wanted) {
    const response = await send(url, {
      redirect: 'error',
      signal: AbortSignal.timeout(300_000),
    });
    need(response.status === 200, 'missing_source', url);
    const hash = createHash('sha256');
    let length = 0;
    for await (const chunk of response.body) {
      length += chunk.length;
      need(length <= size, 'missing_source', `${url} is another file`);
      hash.update(chunk);
    }
    need(
      length === size && hash.digest('hex') === sum,
      'missing_source',
      `${url} is another file`
    );
  }
}

/** One packed file of the archive, without unpacking the others. */
function packed(archive, name) {
  const start = 8 + archive.readUInt32LE(4);
  const header = JSON.parse(
    archive.toString('utf8', 16, 16 + archive.readUInt32LE(12))
  );
  const file = name
    .split('/')
    .reduce((folder, part) => folder?.files?.[part], header);
  need(file?.offset && !file.unpacked, 'missing_notices', name);
  const at = start + Number(file.offset);
  return archive.toString('utf8', at, at + file.size);
}

/** The facts of a made app. `engine` is its engine's sum before signing. */
export function readApp(app, engine, libraries = null) {
  const module = packed(
    readFileSync(join(app, RESOURCES, 'app.asar')),
    'dist/pages/assets/licences.js'
  );
  const info = readFileSync(join(app, ELECTRON), 'utf8');
  return {
    engine,
    libraries,
    notices: JSON.parse(module.slice('export default '.length, -2)),
    electron:
      /<key>CFBundleVersion<\/key>\s*<string>([^<]+)</u.exec(info)?.[1] ?? null,
    files: Object.fromEntries(
      OWN_FILES.map((name) => [
        name,
        sha256(readFileSync(join(app, RESOURCES, name))),
      ])
    ),
  };
}

export function checkApp(facts, list = approved) {
  checkParts(facts, list);
  checkNotices(facts.notices, list);
}

/** What has to be approved of an app: its known licences and its other texts. */
export function listOf({ notices, files }) {
  const blocks = blocksOf(notices);
  const isOther = (licence) => !isKnown(baseOf(licence), NOTICE_ONLY);
  const all = blocks.flatMap((block) => block.licences);
  const licences = all
    .flatMap((licence) => baseOf(licence).split(/ (?:OR|AND) /u))
    .filter((one) => NOTICE_ONLY.has(one));
  const texts = blocks
    .filter((block) => !block.isPlain || block.licences.some(isOther))
    .map(({ sum }) => sum);
  return {
    licences: [...new Set(licences)].sort(),
    words: [...new Set(all.filter(isOther).map(baseOf))].sort(),
    texts: [...new Set(texts)].sort(),
    electron: files,
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const [mode, app, engine] = process.argv.slice(2);
  assert.ok(mode === 'list' && app && engine, 'list APP ENGINE_SHA256');
  console.log(JSON.stringify(listOf(readApp(app, engine)), null, 2));
}
