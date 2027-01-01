// Usage: windows-release.mjs APP.ASAR
// Prints the version of an installed app, after a look at its release notes. It
// only reads the archive: the test account could change it, so nothing in it runs.
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { newsFor } from '../../desktop-stable/changes.mjs';
import { isAboutMac } from './mac-notes.mjs';

const NEWS = ['changes', 'earlier', 'built'].map(
  (name) => `dist/shared/news/${name}.js`
);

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

/** Every text of the notes in one language. */
function textsIn(source, language) {
  const rule = new RegExp(
    `(?<![\\w$])["']?${language}["']?\\s*:\\s*(["'\`])((?:\\\\.|(?!\\1)[^\\\\])*)\\1`,
    'gu'
  );
  return [...source.matchAll(rule)].map((found) => plain(found[2]));
}

export function checkRelease(archive) {
  const read = opened(archive);
  const { version } = JSON.parse(read('package.json'));
  const count = { en: 0, vi: 0 };
  for (const file of NEWS) {
    const source = read(file);
    for (const language of ['en', 'vi'])
      for (const text of textsIn(source, language)) {
        count[language] += 1;
        if (isAboutMac(text))
          throw new Error(`A release note about the Mac: ${file} ${language}`);
      }
  }
  if (!count.en || count.en !== count.vi)
    throw new Error(
      `Release notes: ${count.en} English, ${count.vi} Vietnamese`
    );
  // The pages are one large script, so look there for the first words.
  const all = archive.toString('utf8');
  const unescaped = plain(all);
  for (const { id, text } of newsFor(version).own)
    for (const [language, words] of Object.entries(text)) {
      const start = words.replaceAll('this Mac', '').slice(0, 60);
      if (isAboutMac(words.replaceAll(/this Mac|máy Mac này/gu, '')))
        if (all.includes(start) || unescaped.includes(start))
          throw new Error(`Still in the app: ${id} ${language}`);
    }
  return { version, count };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const { version, count } = checkRelease(readFileSync(process.argv[2]));
  console.log(version);
  console.error(
    `Release notes of the installed app: ${count.en} texts in English and ${count.vi} in Vietnamese, none about Mac steps`
  );
}
