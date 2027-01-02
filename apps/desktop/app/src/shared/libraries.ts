import type { Channel } from './news/entries.ts';

/** The parts of the engine whose licences ask for their source. */
export type Libraries = { bun: string; webkit: string; tinycc: string };

/**
 * What each packed engine is made of, by the checksum of its file before signing.
 * The same commit can be built with another Bun, so a commit is not enough. The
 * values are read from the file itself. An engine that is not here is not known,
 * and the page then offers no source for it.
 */
const ENGINES: Readonly<Record<string, Libraries>> = {
  // Canary
  '60295b09a7eef9c7ebff4437fbbf0f2141ba8c49fe3447a928a55bb30f26f928': {
    bun: '1.4.4',
    webkit: 'd6375c72affe0f70222cdcb45012b10f0bf3a9d5',
    tinycc: '05f0fafaa3be31e31d7b4b5c17dc60f62c991171',
  },
  '80c095549a49994d983415637631e6027617b71b4922b4f2b6e26eb4218c940c': {
    bun: '1.4.4',
    webkit: 'd6375c72affe0f70222cdcb45012b10f0bf3a9d5',
    tinycc: '05f0fafaa3be31e31d7b4b5c17dc60f62c991171',
  },
  '3518b5e776f3db7b359824f15cf03f5cee5a31a00a712c4ed4fb13f94930f531': {
    bun: '1.4.4',
    webkit: 'd6375c72affe0f70222cdcb45012b10f0bf3a9d5',
    tinycc: '05f0fafaa3be31e31d7b4b5c17dc60f62c991171',
  },
  'b44d42da65de590f9a5959cd870bb6dcaf2e4685068e2705295555dcf63a9a10': {
    bun: '1.4.4',
    webkit: 'd6375c72affe0f70222cdcb45012b10f0bf3a9d5',
    tinycc: '05f0fafaa3be31e31d7b4b5c17dc60f62c991171',
  },
};

export const librariesOf = (engine: string | null): Libraries | null =>
  engine !== null && Object.hasOwn(ENGINES, engine)
    ? (ENGINES[engine] ?? null)
    : null;

/** Both have to be there from the title to the end of the terms. */
const TITLES = [
  /GNU LIBRARY GENERAL PUBLIC LICENSE\s+Version 2, June 1991/,
  /GNU LESSER GENERAL PUBLIC LICENSE\s+Version 2\.1, February 1999/,
];

/** Null libraries: the list names no engine, or one that is not known here. */
export type Engine = { libraries: Libraries | null; isListed: boolean };

/**
 * What the app's list of licences says of the engine. The list is written when
 * the app is built, so it decides, and not a value that somebody could forget.
 */
export function engineIn(list: string): Engine {
  const named = [
    ...list.matchAll(
      /^Lumen’s engine, SHA-256 before signing ([a-f0-9]{64})$/gm
    ),
  ];
  const engine = named.length === 1 ? (named[0]?.[1] ?? null) : null;
  const hasTexts = TITLES.every((title) => {
    const at = list.search(title);
    return at >= 0 && list.indexOf('END OF TERMS AND CONDITIONS', at) > at;
  });
  return {
    libraries: librariesOf(engine),
    isListed: engine !== null && hasTexts,
  };
}

/** Tuturuuu 1.1.0, whose sources lie on our server, and what it is made of. */
export const PUBLISHED = {
  ...{ bun: '1.4.4', webkit: 'd6375c72affe', tinycc: '05f0fafaa3be' },
  electron: '45.8.2',
  source: 'https://tuturuuu.com/desktop/download/1.1.0/library-source.tar.gz',
} as const;

/** The full texts, for an app whose own list doesn't have them. */
const TEXTS =
  'https://github.com/tutur3u/platform/blob/5b8879af555a547f0b8d2190e2c656ee79ae0470/apps/lumen/app/release/licences/';
export const LGPL = [
  { name: 'LGPL 2.0', address: `${TEXTS}lgpl-2.0.txt` },
  { name: 'LGPL 2.1', address: `${TEXTS}lgpl-2.1.txt` },
] as const;

export type Library = 'webkit' | 'tinycc' | 'bun' | 'electron';
export type SourceLink = { of: Library; version: string; address: string };
export type LibrarySource =
  /** The files of this very version, with the tools to build it again. */
  | { is: 'kit'; address: string }
  /** The same libraries as in the published version, without such tools. */
  | { is: 'same'; address: string }
  /** Other versions. Each has its public source. */
  | { is: 'upstream'; links: readonly SourceLink[] }
  | { is: 'unknown' };

const VERSION = /^\d{1,9}(?:\.\d{1,9}){2}$/;
const COMMIT = /^[a-f0-9]{12}(?:[a-f0-9]{28})?$/;

/** Where the source of the libraries in this app is. It never guesses. */
export function librarySource(facts: {
  channel: Channel;
  version: string | null;
  libraries?: Libraries | null;
  electron: string | null;
}): LibrarySource {
  const { channel, version, libraries, electron } = facts;
  // Its release waits until the files for exactly this version are there. No
  // other channel has files of its own.
  if (channel === 'stable')
    return version && VERSION.test(version)
      ? {
          is: 'kit',
          address: `https://tuturuuu.com/desktop/download/${version}/library-source.tar.gz`,
        }
      : { is: 'unknown' };
  if (
    !libraries ||
    !electron ||
    ![libraries.bun, electron].every((one) => VERSION.test(one)) ||
    ![libraries.webkit, libraries.tinycc].every((one) => COMMIT.test(one))
  )
    return { is: 'unknown' };
  const { bun } = libraries;
  const webkit = libraries.webkit.slice(0, 12);
  const tinycc = libraries.tinycc.slice(0, 12);
  if (
    bun === PUBLISHED.bun &&
    webkit === PUBLISHED.webkit &&
    tinycc === PUBLISHED.tinycc &&
    electron === PUBLISHED.electron
  )
    return { is: 'same', address: PUBLISHED.source };
  const at = 'https://github.com/';
  return {
    is: 'upstream',
    links: [
      {
        of: 'webkit',
        version: webkit,
        address: `${at}oven-sh/WebKit/tree/${libraries.webkit}`,
      },
      {
        of: 'tinycc',
        version: tinycc,
        address: `${at}oven-sh/tinycc/tree/${libraries.tinycc}`,
      },
      {
        of: 'bun',
        version: bun,
        address: `${at}oven-sh/bun/tree/bun-v${bun}`,
      },
      {
        of: 'electron',
        version: electron,
        address: `${at}electron/electron/tree/v${electron}`,
      },
    ],
  };
}
