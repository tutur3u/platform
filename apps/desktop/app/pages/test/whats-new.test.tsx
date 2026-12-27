import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { Build, Change } from '../../src/shared/news/entries';
import { buildsHere, isCard } from '../../src/shared/news/entries';
import { plainText } from '../src/domain/plain-text';
import WhatsNew, { News } from '../src/ui/app/settings/whats-new';
import { en, vi } from '../src/ui/app/texts/whats-new';
import { drawNews } from './news-drawn';

const LANGUAGES = [
  ['en', en],
  ['vi', vi],
] as const;

const line = (
  id: string,
  kind: Change['kind'],
  more: Partial<Change> = {}
): Change => ({
  id,
  about: 'tuturuuu',
  kind,
  text: { en: `The **${id}** one`, vi: `Mục **${id}**` },
  ...more,
});
const headline = { en: 'One large thing', vi: 'Một điều lớn' };
const card = line('large', 'better', {
  about: 'notes',
  headline,
  pictures: [
    {
      file: '2-large-light-en.webp',
      dark: false,
      language: 'en',
      width: 1200,
      height: 800,
    },
  ],
});
const at = (day: number) => new Date(2020, 2, day, 9, 30).toISOString();
const build = (day: number, changes: Change[], number: number | null = day) =>
  ({ version: '1.2.3', number, at: at(day), changes }) satisfies Build;

function pageOf(builds: readonly Build[], language = 'en') {
  const html = drawNews(<News builds={builds} />, language, ['notes']);
  const { document } = parseHTML(
    `<!doctype html><html><body>${html}</body></html>`
  );
  const texts = (selector: string) =>
    [...document.querySelectorAll(selector)].map((it) =>
      it.textContent?.trim()
    );
  return { document, texts };
}

test('lines stand under New, Better and Fixed, in their own order', () => {
  const { document, texts } = pageOf([
    build(5, [
      line('a', 'fixed'),
      line('b', 'new', {
        about: 'notes',
        open: 'app',
        text: { en: 'The b one', vi: 'Mục b' },
      }),
      line('c', 'better'),
      line('d', 'new', { open: '/apps' }),
      line('e', 'fixed', { about: 'calendar' }),
    ]),
  ]);
  expect(texts('h3')).toEqual(['New', 'Better', 'Fixed']);
  expect(texts('li[tabindex] > div')).toEqual(
    ['b', 'd', 'c', 'a', 'e'].map((id) => `The ${id} one`)
  );
  const rows = [...document.querySelectorAll('li[tabindex]')];
  // Every row has a real dot, and only another app shows its logo and name.
  expect(document.querySelectorAll('ul.list-disc > li[tabindex]')).toHaveLength(
    rows.length
  );
  expect(rows.map((row) => Boolean(row.querySelector('.sr-only')))).toEqual([
    true,
    false,
    false,
    false,
    true,
  ]);
  // An arrow never stands alone on a line. After a text with looks it has words.
  // The words that it stays with are short, so a very long one can still break.
  const [arrow, worded, ...none] = rows.map((row) =>
    row.querySelector('button')
  );
  expect(arrow?.getAttribute('title')).toBe('Open Notes');
  expect(arrow?.getAttribute('aria-label')).toBe('Open Notes');
  expect(arrow?.parentElement?.className).toBe('whitespace-nowrap');
  expect(arrow?.parentElement?.textContent).toBe('one');
  expect(worded?.textContent).toBe('Open Apps');
  expect(none).toEqual([null, null, null]);
});

test('a very long last word can break before the part that holds the arrow', () => {
  const long = 'x'.repeat(200);
  const { document } = pageOf([
    build(5, [
      line('a', 'new', {
        about: 'notes',
        open: 'app',
        text: { en: `See ${long}`, vi: long },
      }),
    ]),
  ]);
  expect(document.querySelector('li[tabindex] p')?.textContent).toBe(
    `See ${long}`
  );
  expect(document.querySelector('.whitespace-nowrap')?.textContent).toBe(
    'x'.repeat(8)
  );
});

test('a headline has its picture once, whatever its text says about it', async () => {
  const says = (id: string, en: string) => ({
    ...card,
    id,
    picture: 'large',
    text: { en, vi: en },
  });
  const builds = [
    build(5, [
      says('image', 'Look:\n\n![A page](/news/large.webp)'),
      says('link', 'See [this](/news/large.webp).'),
      says('code', 'Write `![A page](/news/large.webp)` for it.'),
      says('plain', 'Nothing about it.'),
    ]),
  ];
  // The looks of a text are loaded with the first one, and then they are there.
  pageOf(builds);
  await import('../src/ui/app/settings/news-markdown');
  await new Promise((done) => setTimeout(done, 0));
  const { document } = pageOf(builds);
  expect(document.querySelectorAll('article .lumen-markdown')).toHaveLength(3);
  const articles = [...document.querySelectorAll('article')];
  expect(articles.map((it) => it.querySelectorAll('img').length)).toEqual([
    1, 1, 1, 1,
  ]);
  expect(
    articles.map((it) => it.querySelectorAll('button img').length)
  ).toEqual([1, 1, 1, 1]);
  // A line without a headline shows its picture inside the text, also once.
  const inside = pageOf([
    build(5, [
      { ...says('line', '![A page](/news/large.webp)'), headline: undefined },
    ]),
  ]).document;
  expect(inside.querySelectorAll('li[tabindex] img')).toHaveLength(1);
  expect(inside.querySelectorAll('article')).toHaveLength(0);
});

test('a version says in short how much changed and where', () => {
  const abouts = ['tuturuuu', 'notes', 'chat', 'tasks', 'calendar'] as const;
  const of = (number: number) =>
    build(
      5,
      abouts.slice(0, number).map((about) => line(about, 'new', { about }))
    );
  const said = (number: number, language: string) =>
    pageOf([of(number)], language).texts('header p span')[0];
  expect([1, 2, 5].map((number) => said(number, 'en'))).toEqual([
    '1 change in Tuturuuu',
    '2 changes in Tuturuuu and Notes',
    '5 changes',
  ]);
  expect([1, 2, 5].map((number) => said(number, 'vi'))).toEqual([
    '1 thay đổi ở Tuturuuu',
    '2 thay đổi ở Tuturuuu và Ghi chú',
    '5 thay đổi',
  ]);
});

test('a version starts with five lines and says how many more there are', () => {
  const seven = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];
  const lines = seven.map((id) => line(id, 'new'));
  for (const [language, words] of LANGUAGES) {
    const { document, texts } = pageOf([build(5, lines)], language);
    expect(texts('li[tabindex] > div')).toEqual(
      lines.slice(0, 5).map(({ text }) => plainText(text[language]))
    );
    const more = document.querySelector('button[aria-expanded="false"]');
    expect(more?.textContent).toBe(
      words['whatsNew.showMore'].replace('{number}', '2')
    );
    // It speaks only once somebody chose an app.
    expect(document.querySelector('[role="status"]')?.textContent).toBe('');
  }
  // A button in place of a single line would hide it for nothing.
  const { document, texts } = pageOf([build(5, lines.slice(0, 6))]);
  expect(texts('li[tabindex]')).toHaveLength(6);
  expect(document.querySelector('[aria-expanded]')).toBeNull();
});

test('a version has its time, its build, and one headline with its picture', () => {
  const builds = [
    build(5, [line('a', 'new'), card]),
    build(4, [line('b', 'new')], null),
  ];
  for (const [language, words] of LANGUAGES) {
    const { document, texts } = pageOf(builds, language);
    const [newest, older] = texts('header');
    expect(newest).toContain('09:30');
    expect(newest).toContain(
      words['whatsNew.versionBuild']
        .replace('{version}', '1.2.3')
        .replace('{number}', '5')
    );
    expect(newest).toContain(words['whatsNew.running']);
    // An early build has no number.
    expect(older?.startsWith('1.2.3')).toBe(true);
    expect(texts('h2')[1]).toBe('1.2.3');
    expect(texts('article h3')).toEqual([headline[language]]);
    const pictures = [...document.querySelectorAll('article img')];
    expect(pictures.map((it) => it.getAttribute('src'))).toEqual([
      '/news/2-large-light-en.webp',
    ]);
    expect(texts('li[tabindex]')).toHaveLength(2);
  }
});

test('every change with a picture stands large, in every build', () => {
  const second = { en: 'A second one', vi: 'Một điều nữa' };
  const builds = [
    build(5, [
      line('plain', 'better'),
      card,
      { ...card, id: 'other', headline: second },
    ]),
    build(4, [line('no-picture', 'new', { headline })]),
    build(3, [card]),
  ];
  for (const [language] of LANGUAGES) {
    const { document, texts } = pageOf(builds, language);
    expect(texts('article h3')).toEqual([
      headline[language],
      second[language],
      headline[language],
    ]);
    expect(document.querySelectorAll('article button img')).toHaveLength(3);
    expect(texts('article > p')).toEqual(
      Array(3).fill(language === 'vi' ? 'Ghi chú' : 'Notes')
    );
    // Without a picture it stays a line, and there is no empty place.
    expect(texts('li[tabindex] h4')).toEqual([headline[language]]);
    expect(texts('li[tabindex]')).toHaveLength(2);
  }
});

test('the changes of this app are all named or counted, in both languages', () => {
  const [here] = buildsHere();
  if (!here) throw new Error('There is no build');
  const lines = here.changes.filter((change) => !isCard(change));
  const first = lines.length > 6 ? lines.slice(0, 5) : lines;
  for (const [language] of LANGUAGES) {
    const { document, texts } = pageOf([here], language);
    expect(drawNews(<WhatsNew />, language, ['notes'])).toBe(
      drawNews(<News builds={[here]} />, language, ['notes'])
    );
    const shown = texts('li[tabindex] > div').map((it) => plainText(it ?? ''));
    expect(shown.toSorted()).toEqual(
      first
        .map(
          ({ headline, text }) =>
            `${headline?.[language] ?? ''}${plainText(text[language])}`
        )
        .toSorted()
    );
    for (const button of document.querySelectorAll(
      'li[tabindex] [aria-label]'
    )) {
      expect(button.getAttribute('aria-label')).toMatch(/^(Open|Mở) \S/);
      expect(button.getAttribute('title')).toBe(
        button.getAttribute('aria-label')
      );
    }
  }
});
