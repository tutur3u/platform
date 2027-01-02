// Usage: windows-release.mjs APP.ASAR
// Prints the version of an installed app, after a look at its release notes. It
// only reads the archive: the test account could change it, so nothing in it runs.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { newsFor } from '../../desktop-stable/changes.mjs';
import { MAC_ONLY, forThisComputer, namesMac } from './mac-notes.mjs';

/** Gives the text of a file in the archive. */
function opened(archive) {
  const size = archive.readUInt32LE(4);
  const length = archive.readUInt32LE(12);
  const { files } = JSON.parse(archive.toString('utf8', 16, 16 + length));
  return (path) => {
    let entry = { files };
    for (const part of path.split('/')) entry = entry?.files?.[part];
    if (!entry || entry.unpacked || typeof entry.offset !== 'string')
      throw new Error(`Missing in the app: ${path}`);
    const start = 8 + size + Number(entry.offset);
    return archive.toString('utf8', start, start + entry.size);
  };
}

const plain = (text) =>
  text
    .replace(/\\u([0-9a-f]{4})/giu, (_, code) =>
      String.fromCharCode(Number.parseInt(code, 16))
    )
    .replace(/\\(["'`\\])/gu, '$1');

/** The notes of a file in their order, each with all its texts by language. */
function notesIn(source) {
  const starts = [
    ...source.matchAll(/(?<![\w$])["']?id["']?\s*:\s*(["'])([\w-]+)\1/gu),
  ];
  return starts.map((start, at) => {
    const part = source.slice(start.index, starts[at + 1]?.index);
    const textsIn = (language) => {
      const rule = new RegExp(
        `(?<![\\w$])["']?${language}["']?\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`,
        'gu'
      );
      return [...part.matchAll(rule)].map((found) => plain(found[2]));
    };
    return { id: start[2], en: textsIn('en'), vi: textsIn('vi') };
  });
}

/** Every file by itself, so none can stand in for another one. */
function checkNotes(file, notes, expected) {
  if (!notes.length) throw new Error(`No release notes: ${file}`);
  for (const { id, en, vi } of notes) {
    const texts = [...en, ...vi];
    if (
      !en.length ||
      en.length !== vi.length ||
      !texts.every((it) => it.trim())
    )
      throw new Error(`A release note without both languages: ${file} ${id}`);
    if (texts.some(namesMac))
      throw new Error(`A release note about the Mac: ${file} ${id}`);
  }
  if (!expected) return;
  const ids = notes.map(({ id }) => id).join(' ');
  if (ids !== expected.ids.join(' '))
    throw new Error(`Other release notes: ${file} has ${ids}`);
  for (const [at, { id, text }] of expected.own.entries())
    for (const language of ['en', 'vi'])
      if (notes[at][language][0] !== forThisComputer(text[language]))
        throw new Error(`Other words: ${file} ${id} ${language}`);
}

/** Only looks at the version and the release notes, never at other texts. */
export function checkRelease(archive) {
  const read = opened(archive);
  const { version } = JSON.parse(read('package.json'));
  const news = newsFor(version);
  const own = news.own.filter(({ id }) => !MAC_ONLY.includes(id));
  const kept = news.kept.filter((id) => !MAC_ONLY.includes(id));
  const expected = { own, ids: [...own.map(({ id }) => id), ...kept] };
  const count = {};
  for (const name of ['changes', 'built', 'earlier']) {
    const file = `dist/shared/news/${name}.js`;
    const notes = notesIn(read(file));
    // The earlier ones are those of the test apps, as the source has them.
    checkNotes(file, notes, name === 'earlier' ? null : expected);
    count[name] = notes.length;
  }
  return { version, count };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { version, count } = checkRelease(readFileSync(process.argv[2]));
  console.log(version);
  for (const [name, notes] of Object.entries(count))
    console.error(
      `Release notes in ${name}.js: ${notes}, each in English and Vietnamese, none about Mac steps`
    );
}
