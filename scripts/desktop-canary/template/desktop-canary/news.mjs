// Usage: news.mjs FOLDER BUILDS VERSION NUMBER AT [first]
// Writes into the copy of the source at FOLDER what the page "What's new" shows:
// this build with the changes that no earlier build had, and the builds before
// it. Run it after make.mjs and the tests, and before the pages are built.
// BUILDS holds the builds of one channel, each in a folder named after its
// number: the pictures, such as `calendar-repeat-light-en.webp`, and for a build
// that people got also `build.json`. VERSION, NUMBER and AT are those of the new
// build, with a time such as 2026-12-25T06:41:55Z.
// The new `build.json` is left in FOLDER/news-build. Put it into BUILDS only
// once people have the build, or its changes would count as told.
// One build of a channel at a time: the next one starts when this record is in
// BUILDS, or it tells the same changes again. Without any earlier build this
// stops, unless `first` says that there is none. It also stops when `changes.ts`
// holds nothing that is new for this channel, except for Canary.
// An app that is built on top of another channel, as Dev is on Canary, gives the
// builds of that channel as `base`. They stay marked as theirs, and what they
// told counts as told here too. Its own builds still have a folder of their own.
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const APP = 'apps/desktop/app';
const MOST_BUILDS = 50;
/** What `make.mjs` changes: the page shows only what was written for this app. */
export const newsOf = (channel) => ({
  [`${APP}/src/shared/news/entries.ts`]: [
    [
      "export const CHANNEL: Channel = 'nightly';\n",
      `export const CHANNEL: Channel = '${channel}';\n`,
    ],
  ],
});
/** Only the newest builds with cards keep their pictures. */
const MOST_PICTURED = 10;
const MOST_BYTES = 10_000_000;
const TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}Z$/;
const NAME = /^[a-z0-9-]+$/;
/** A whole number, or a small build between two of them, such as 18.1. */
const isNumber = (number) =>
  number > 0 && /^\d{1,9}(?:\.[1-9])?$/.test(`${number}`);

const newestFirst = (one, other) => (one.build.at < other.build.at ? 1 : -1);

function readEarlier(all, channel) {
  return readdirSync(all, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .filter(({ name }) => existsSync(join(all, name, 'build.json')))
    .map(({ name }) => {
      const folder = join(all, name);
      const build = JSON.parse(
        readFileSync(join(folder, 'build.json'), 'utf8')
      );
      if (!TIME.test(build.at) || !Array.isArray(build.changes))
        throw new Error(`This is no record of a build: ${name}`);
      // The pictures are named after the folder.
      const { number } = build;
      const isPlain = number == null ? NAME.test(name) : isNumber(number);
      if (!isPlain || `${number ?? name}` !== name)
        throw new Error(`This folder has the name of another build: ${name}`);
      return {
        folder,
        name: channel ? `${channel}-${name}` : name,
        build: channel ? { ...build, channel } : build,
      };
    })
    .sort(newestFirst);
}

const SMALL = { en: 'Small repairs.', vi: 'Một vài sửa đổi nhỏ.' };

/** How large a WebP picture is, or null if the file is none. */
function sizeOf(bytes) {
  if (bytes.length < 30 || bytes.toString('latin1', 8, 12) !== 'WEBP')
    return null;
  const kind = bytes.toString('latin1', 12, 16);
  if (kind === 'VP8 ')
    return {
      width: bytes.readUInt16LE(26) & 0x3fff,
      height: bytes.readUInt16LE(28) & 0x3fff,
    };
  if (kind === 'VP8L') {
    const both = bytes.readUInt32LE(21);
    return { width: (both & 0x3fff) + 1, height: ((both >>> 14) & 0x3fff) + 1 };
  }
  if (kind === 'VP8X')
    return {
      width: bytes.readUIntLE(24, 3) + 1,
      height: bytes.readUIntLE(27, 3) + 1,
    };
  return null;
}

const LOOKS = ['light', 'dark'].flatMap((look) =>
  ['en', 'vi'].map((language) => ({ look, language }))
);

/** Pictures that are missing or too many leave a line. A damaged one stops it. */
function withPictures(records) {
  let left = MOST_BYTES;
  let pictured = 0;
  const files = new Map();
  const builds = records.map(({ folder, name, build }) => {
    const mayShow = pictured < MOST_PICTURED;
    const changes = build.changes.map((change) => {
      const { picture } = change;
      if (!mayShow || !picture || !NAME.test(picture)) return change;
      const pictures = LOOKS.flatMap(({ look, language }) => {
        const path = join(folder, `${picture}-${look}-${language}.webp`);
        if (!existsSync(path)) return [];
        const bytes = readFileSync(path);
        const size = sizeOf(bytes);
        if (!size) throw new Error(`This is no WebP picture: ${path}`);
        if (bytes.length > left) return [];
        left -= bytes.length;
        // Two builds may use one name for different pictures.
        const file = `${name}-${basename(path)}`;
        files.set(file, path);
        return [{ file, dark: look === 'dark', language, ...size }];
      });
      return pictures.length ? { ...change, pictures } : change;
    });
    if (changes.some(({ pictures }) => pictures)) pictured += 1;
    return { ...build, changes };
  });
  return { builds, files };
}

/**
 * Stops unless `text` holds exactly this build as the newest one. `text` is
 * `dist/shared/news/built.js` of a packaged app, or `built.ts` of its source.
 */
export function assertStamped(text, { version, number, at }) {
  const [, list = ''] = text.split(/^export const BUILT(?:: [^=]*)? = /mu);
  const value = (key) =>
    new RegExp(
      `^\\s*\\[\\s*\\{[^{}[\\]]*"${key}"\\s*:\\s*("[^"]*"|[0-9.]+)`,
      'u'
    ).exec(list)?.[1];
  if (
    value('version') !== `"${version}"` ||
    value('number') !== `${number}` ||
    !TIME.test(at) ||
    value('at') !== `"${at}"`
  )
    throw new Error(
      `The app does not say that it is ${version} (${number}) of ${at}`
    );
}

export async function writeNews(
  folder,
  all,
  { version, shown, number, at, first, base }
) {
  if (!TIME.test(at)) throw new Error(`Not the time of a build: ${at}`);
  if (!isNumber(number))
    throw new Error(`Not the number of a build: ${number}`);
  const source = join(folder, APP, 'src/shared/news');
  const load = (file) => import(pathToFileURL(join(source, file)).href);
  const { CHANGES } = await load('changes.ts');
  const { CHANNEL, isIn } = await load('entries.ts');
  if (shown !== undefined) {
    const path = join(folder, APP, 'src/shared/version.ts');
    const { isLong } = await import(pathToFileURL(path).href);
    if (!isLong(shown)) throw new Error(`Not the version of a build: ${shown}`);
  }
  const own = readEarlier(all);
  if (Boolean(first) === own.length > 0)
    throw new Error(first ? 'This is not the first build' : 'No earlier build');
  if (base && (base.channel === CHANNEL || !NAME.test(base.channel ?? '')))
    throw new Error('The base is a build of another channel');
  const earlier = [
    ...own,
    ...(base ? readEarlier(base.builds, base.channel) : []),
  ].sort(newestFirst);
  const [last] = earlier;
  if (last && last.build.at >= at)
    throw new Error('An earlier build has a later time');
  if (shown && earlier.some(({ build }) => build.shown === shown))
    throw new Error('An earlier build has this version');
  if (own.some(({ build }) => build.number >= number))
    throw new Error('An earlier build has this number, or a higher one');
  const told = new Set(
    earlier.flatMap(({ build }) => build.changes.map(({ id }) => id))
  );
  const fresh = CHANGES.filter(
    (change) => isIn(CHANNEL, change) && !told.has(change.id)
  ).map(({ channels, ...change }) => change);
  // An empty list would hide what changed. For a build with nothing to see, a
  // person writes that sentence into `changes.ts`. Canary is also built by a
  // timer, and repairs that nobody notices must still reach it.
  if (!fresh.length && CHANNEL === 'canary')
    fresh.push({
      id: `small-${at.replace(/[^0-9]/g, '')}`,
      about: 'tuturuuu',
      kind: 'fixed',
      text: SMALL,
    });
  if (!fresh.length)
    throw new Error('Nothing new in changes.ts: write what people can notice');
  const build = {
    version,
    ...(shown && { shown }),
    number,
    at,
    changes: fresh,
  };
  const record = join(folder, 'news-build');
  const { builds, files } = withPictures(
    [
      { folder: join(all, `${number}`), name: `${number}`, build },
      ...earlier,
    ].slice(0, MOST_BUILDS)
  );
  mkdirSync(record, { recursive: true });
  writeFileSync(
    join(record, 'build.json'),
    `${JSON.stringify(build, null, 2)}\n`
  );
  const text = readFileSync(join(source, 'built.ts'), 'utf8');
  const EMPTY = 'export const BUILT: readonly Build[] = [];\n';
  if (text.split(EMPTY).length !== 2)
    throw new Error('built.ts is not as it stands in the source');
  writeFileSync(
    join(source, 'built.ts'),
    text.replace(
      EMPTY,
      () =>
        `export const BUILT: readonly Build[] = ${JSON.stringify(builds, null, 2)};\n`
    )
  );
  const pictures = join(folder, APP, 'pages/news');
  rmSync(pictures, { recursive: true, force: true });
  mkdirSync(pictures, { recursive: true });
  for (const [file, path] of files) copyFileSync(path, join(pictures, file));
  return builds;
}

if (process.argv[1] && import.meta.filename === resolve(process.argv[1])) {
  const [folder, all, version, number, at, first] = process.argv.slice(2);
  if (!at || (first && first !== 'first'))
    throw new Error('Usage: news.mjs FOLDER BUILDS VERSION NUMBER AT [first]');
  const builds = await writeNews(resolve(folder), resolve(all), {
    version,
    number: Number(number),
    at,
    first,
  });
  const [{ changes }] = builds;
  const cards = changes.filter(({ pictures }) => pictures).length;
  console.log(
    `${builds.length} builds, this one with ${changes.length} changes, ${cards} with pictures`
  );
}
