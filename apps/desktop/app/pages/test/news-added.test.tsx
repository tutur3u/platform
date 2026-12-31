import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { Build, Change } from '../../src/shared/news/entries';
import { ADDED, withAdded } from '../src/ui/app/settings/news-added';
import { firstPictures } from '../src/ui/app/settings/news-pictures';
import { News } from '../src/ui/app/settings/whats-new';
import { drawNews } from './news-drawn';

const change = (id: string): Change => ({
  id,
  about: 'tuturuuu',
  kind: 'new',
  text: { en: `About ${id}`, vi: `Về ${id}` },
});
const build = (number: number | null, ...changes: Change[]): Build => ({
  version: '1.0.1',
  number,
  at: '2020-03-05T02:30:00Z',
  changes,
});
/** Such as a build is remembered: without a headline and without a picture. */
const records = ADDED.map((it) =>
  build(it.build, change(it.change), change('plain'))
);

test('a remembered build without pictures shows the added one, and its record stays', () => {
  const before = structuredClone(records);
  const shown = withAdded(records, 'canary');
  expect(records).toEqual(before);
  for (const language of ['en', 'vi'] as const) {
    const { document } = parseHTML(
      `<!doctype html><html><body>${drawNews(<News builds={shown} />, language)}</body></html>`
    );
    expect(
      [...document.querySelectorAll('article h3')].map((it) =>
        it.textContent?.trim()
      )
    ).toEqual(ADDED.map(({ headline }) => headline[language]));
    const pictures = [...document.querySelectorAll('article button img')];
    expect(pictures.map((it) => it.getAttribute('src'))).toEqual(
      ADDED.flatMap((it) =>
        ['light', 'dark'].map(
          (look) =>
            `/news/added-${it.build}-${it.picture}-${look}-${language}.webp`
        )
      )
    );
    expect(document.querySelectorAll('li[data-change]')).toHaveLength(
      ADDED.length
    );
  }
});

test('the channel, the build and the change all have to fit', () => {
  const [first] = ADDED;
  if (!first) throw new Error('The list is empty');
  const own = build(first.build, change(first.change));
  expect(withAdded([own], 'nightly')).toEqual([own]);
  // Marked as a build of Canary, it has them in an app of another channel too.
  const [marked] = withAdded([{ ...own, channel: 'canary' }], 'dev');
  expect(marked?.changes[0]?.pictures).toHaveLength(4);
  const others = [
    build(first.build + 100, change(first.change)),
    build(null, change(first.change)),
    build(first.build, change('plain')),
  ];
  expect(withAdded(others, 'canary')).toEqual(others);
});

test('a picture that a build has itself stays', () => {
  const [first] = ADDED;
  if (!first) throw new Error('The list is empty');
  const own = build(first.build, {
    ...change(first.change),
    headline: { en: 'Its own', vi: 'Của nó' },
    pictures: [
      { file: 'a.webp', dark: false, language: 'en', width: 3, height: 2 },
    ],
  });
  expect(withAdded([own], 'canary')).toEqual([own]);
});

test('the first pictures are loaded in the order of the page, each once', () => {
  const own = (file: string): Change => ({
    ...change(file),
    headline: { en: file, vi: file },
    pictures: [{ file, dark: false, language: 'en', width: 3, height: 2 }],
  });
  const builds = [
    build(9, change('plain'), own('a.webp'), own('b.webp')),
    build(8, own('b.webp'), own('c.webp'), own('d.webp')),
  ];
  expect(firstPictures(builds, false, 'en')).toEqual([
    'a.webp',
    'b.webp',
    'c.webp',
  ]);
  const [first] = ADDED;
  expect(firstPictures(withAdded(records, 'canary'), true, 'vi')[0]).toBe(
    `added-${first?.build}-${first?.picture}-dark-vi.webp`
  );
});

test('a long text is shown once, as a short start and three groups', async () => {
  const [first] = ADDED;
  if (!first?.text) throw new Error('The newest one has no groups');
  const own = { ...change(first.change), about: 'chat', open: 'app' } as const;
  const shown = withAdded([build(first.build, own)], 'canary');
  expect(own.text.en).toBe(`About ${first.change}`);
  const draw = (language: 'en' | 'vi') =>
    parseHTML(
      `<!doctype html><html><body>${drawNews(<News builds={shown} />, language, ['chat'])}</body></html>`
    ).document;
  // The looks of a text are loaded with the first one, and then they are there.
  draw('en');
  await import('../src/ui/app/settings/news-markdown');
  await new Promise((done) => setTimeout(done, 0));
  for (const language of ['en', 'vi'] as const) {
    const document = draw(language);
    expect(document.querySelectorAll('article')).toHaveLength(1);
    expect(document.querySelectorAll('article h5')).toHaveLength(3);
    const groups = [...document.querySelectorAll('article ul.list-disc')];
    expect(groups.map((it) => it.querySelectorAll('li').length)).toEqual([
      2, 1, 3,
    ]);
    expect(document.body.textContent).not.toContain(own.text[language]);
    expect(
      [...document.querySelectorAll('article button')].map((it) =>
        it.textContent?.trim()
      )
    ).toContain(language === 'vi' ? 'Mở Trò chuyện' : 'Open Chat');
  }
});
