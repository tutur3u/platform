import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import {
  type Engine,
  engineIn,
  LGPL,
  type Libraries,
  librariesOf,
  PUBLISHED,
} from '../../src/shared/libraries';
import type { AppFacts } from '../../src/shared/settings';
import { SourceNotice } from '../src/ui/app/settings/source-notice';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { drawNews } from './news-drawn';

const same: Libraries = {
  bun: PUBLISHED.bun,
  webkit: PUBLISHED.webkit,
  tinycc: PUBLISHED.tinycc,
};
const facts = (more: Partial<AppFacts>, electron = '45.8.2'): AppFacts => ({
  name: 'Tuturuuu (Dev)',
  version: '1.0.1',
  channel: 'dev',
  build: 1,
  commit: null,
  time: null,
  system: null,
  runtime: { electron, chrome: null, chromium: null, node: null, v8: null },
  updates: {
    update: null,
    channels: {
      ...{ current: 'dev', choices: ['stable', 'nightly'], ready: [] },
      ...{ canOpen: false, opening: null },
    },
  },
  hasLumen: false,
  hasEngine: true,
  models: true,
  signedIn: null,
  isHere: true,
  isFolded: false,
  apps: [],
  ...more,
});
const TEXTS: string[] = LGPL.map(({ address }) => address);
const unlisted = (libraries: Libraries | null): Engine => ({
  libraries,
  isListed: false,
});
const NONE = unlisted(null);
const drawn = (
  given: AppFacts | null,
  engine: Engine | null,
  language = 'en'
) => {
  const { body } = parseHTML(
    `<!doctype html><html><body>${drawNews(<SourceNotice facts={given} engine={engine} />, language)}</body></html>`
  ).document;
  const all = [...body.querySelectorAll('a')].map((a) =>
    a.getAttribute('href')
  );
  return {
    text: body.textContent ?? '',
    all,
    links: all.filter((one) => !TEXTS.includes(one ?? '')),
  };
};
const KIT = 'https://tuturuuu.com/desktop/download/1.1.0/library-source.tar.gz';

const CASES = [
  [same, 'appAbout.sourceSame'],
  [{ ...same, bun: '1.5.0' }, 'appAbout.sourceUpstream'],
  [null, 'appAbout.sourceUnknown'],
] as const;
const BOTH = [
  ['en', en],
  ['vi', vi],
] as const;

test('Stable keeps its two sentences as they are', () => {
  const stable = facts({ channel: 'stable', version: '1.1.0' });
  for (const [language, words] of BOTH) {
    const { text, links } = drawn(stable, NONE, language);
    expect(text).toContain(words['appAbout.sourceUses']);
    expect(text).toContain(words['appAbout.sourceMay']);
    expect(text).not.toContain(words['appAbout.sourceNotListed']);
    expect(links).toEqual([KIT]);
  }
});

test('the others name the licences, where their texts are, and the right to change the app', () => {
  for (const [language, words] of BOTH)
    for (const [libraries, key] of CASES) {
      const one = drawn(facts({}), unlisted(libraries), language);
      expect(one.text).toContain(
        `${words['appAbout.sourceParts']} ${words['appAbout.sourceNotListed']} LGPL 2.0, LGPL 2.1. ${words[key]}`
      );
      const listed = drawn(facts({}), { libraries, isListed: true }, language);
      expect(listed.text).toContain(
        `${words['appAbout.sourceParts']} ${words['appAbout.sourceListed']} ${words[key]}`
      );
      expect(one.all.slice(0, 2)).toEqual(TEXTS);
      expect(listed.all).toEqual(one.links);
      for (const { text } of [one, listed]) {
        expect(text).toContain(words['appAbout.sourceMay']);
        // Only the files of the version itself come with the tools for it.
        expect(text).not.toMatch(/rebuild|tự biên dịch/);
      }
    }
});

test('until both are read, the page claims nothing about this app', () => {
  for (const [language, words] of BOTH)
    for (const [given, engine] of [
      [null, null],
      [null, unlisted(same)],
      [facts({}), null],
      [facts({ channel: 'stable', version: '1.1.0' }), null],
    ] as const) {
      const { text, all } = drawn(given, engine, language);
      expect(text).toContain(words['appAbout.sourceParts']);
      expect(text).toContain(words['appAbout.sourceMay']);
      for (const key of [
        'appAbout.sourceListed',
        'appAbout.sourceNotListed',
        'appAbout.sourceUnknown',
      ] as const)
        expect(text).not.toContain(words[key]);
      expect(all).toEqual([]);
    }
});

test('the link follows what is inside, and not the number of the app', () => {
  for (const channel of ['nightly', 'canary', 'dev'] as const) {
    const given = facts({ channel, version: '1.1.0' });
    expect(drawn(given, unlisted(same)).links).toEqual([KIT]);
    expect(drawn(given, NONE).links).toEqual([]);
  }
});

test('one other part is enough for the public sources at the exact versions', () => {
  const other = 'ab'.repeat(20);
  for (const [libraries, electron] of [
    [{ ...same, bun: '1.5.0' }, '45.8.2'],
    [{ ...same, webkit: other }, '45.8.2'],
    [{ ...same, tinycc: other }, '45.8.2'],
    [same, '45.9.0'],
  ] as const) {
    const { links, text } = drawn(facts({}, electron), unlisted(libraries));
    const { bun, webkit, tinycc } = libraries;
    expect(links).toEqual([
      `https://github.com/oven-sh/WebKit/tree/${webkit}`,
      `https://github.com/oven-sh/tinycc/tree/${tinycc}`,
      `https://github.com/oven-sh/bun/tree/bun-v${bun}`,
      `https://github.com/electron/electron/tree/v${electron}`,
    ]);
    for (const part of [webkit, tinycc])
      expect(text).toContain(part.slice(0, 12));
    expect(text).toContain(`${en['appAbout.sourceBun']}${bun}`);
    expect(text).toContain(`${en['appAbout.sourceElectron']}${electron}`);
  }
});

const ENGINE =
  '80c095549a49994d983415637631e6027617b71b4922b4f2b6e26eb4218c940c';
const LINE = `Lumen’s engine, SHA-256 before signing ${ENGINE}`;
const FULL = [
  'GNU LIBRARY GENERAL PUBLIC LICENSE\n  Version 2, June 1991',
  'GNU LESSER GENERAL PUBLIC LICENSE\n  Version 2.1, February 1999',
].map((title) => `${title}\n\nterms\n\nEND OF TERMS AND CONDITIONS\n`);
const listOf = (lines: string[], texts = FULL) =>
  `Programs in this app:\n${lines.join('\n')}\n\n${texts.join('\n')}`;

test('the app’s own list says which engine is inside and whether its licences are', () => {
  const inside = engineIn(listOf(['one 1.0.0', LINE]));
  expect(inside.isListed).toBe(true);
  expect(drawn(facts({}), inside).links).toEqual([KIT]);
  // Without its line, with two of them, or with another engine.
  expect(engineIn(listOf(['one 1.0.0']))).toEqual(NONE);
  expect(engineIn(listOf([LINE, LINE]))).toEqual(NONE);
  const next = LINE.replace(ENGINE, '1'.repeat(64));
  expect(engineIn(listOf([next]))).toEqual({ libraries: null, isListed: true });
  // Each text has to be there, up to its end.
  for (const texts of [[], [FULL[0]!], [FULL[1]!], [FULL[0]!, 'GNU LESSER']])
    expect(engineIn(listOf([LINE], texts)).isListed).toBe(false);
  expect(
    engineIn(listOf([LINE], [FULL[0]!, FULL[1]!.replace('END OF', '')]))
      .isListed
  ).toBe(false);
});

test('an unknown engine or a damaged value gives no link', () => {
  // The same commit can be built with another Bun.
  const commit = 'a'.repeat(40);
  for (const engine of [null, '', '0.7.1', 'constructor', commit])
    expect(librariesOf(engine)).toBeNull();
  for (const part of ['bun', 'webkit', 'tinycc'] as const)
    for (const value of ['', 'main', '../x', `${PUBLISHED[part]}/..`]) {
      const libraries = { ...same, [part]: value };
      expect(drawn(facts({}), unlisted(libraries)).links).toEqual([]);
    }
  const stable = facts({ channel: 'stable', version: null });
  expect(drawn(stable, NONE).links).toEqual([]);
});
