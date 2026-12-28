import assert from 'node:assert/strict';
import { readFileSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { NEWS_PLACE, NewsOnce } from '../src/main/news/news-once.ts';
import { CHANGES } from '../src/shared/news/changes.ts';
import {
  type Build,
  buildsHere,
  CHANNEL,
  type Card,
  type Change,
  isCard,
  isIn,
  KINDS,
  partsOf,
  pictureOf,
} from '../src/shared/news/entries.ts';
import { temporary } from './this-mac-help.ts';

const picture = (look: 'light' | 'dark', language: 'en' | 'vi') => ({
  file: `${look}-${language}.webp`,
  dark: look === 'dark',
  language,
  width: 1380,
  height: 980,
});
const line = (id: string): Change => ({
  id,
  about: 'notes',
  kind: 'new',
  text: { en: 'One', vi: 'Một' },
});
const card = (id: string): Card => ({
  ...line(id),
  headline: { en: 'Large', vi: 'Lớn' },
  pictures: [picture('light', 'en')],
});
const build = (day: number, changes: Change[]): Build => ({
  version: '1.0.0',
  number: day,
  at: `2026-12-${day}T06:00:00Z`,
  changes,
});

test('a build with a card opens once, also after a restart', (t) => {
  const file = join(temporary(t), 'news.json');
  const first = [build(26, [card('a')])];
  const app = new NewsOnce(file, first);
  assert.equal(app.next(), NEWS_PLACE);
  assert.equal(app.next(), null);
  assert.equal(readFileSync(file, 'utf8'), '{"build":"2026-12-26T06:00:00Z"}');
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.equal(new NewsOnce(file, first).next(), null);
  const second = [build(27, [card('b')]), ...first];
  assert.equal(new NewsOnce(file, second).next(), NEWS_PLACE);
  // Back to an older app, and to an app that has nothing to tell.
  assert.equal(new NewsOnce(file, first).next(), null);
  assert.equal(new NewsOnce(file, []).next(), null);
  assert.equal(new NewsOnce(file, second).next(), null);
});

test('a build of single lines opens nothing, and only says it is there', (t) => {
  const file = join(temporary(t), 'news.json');
  const lines = [build(26, [line('a')])];
  const app = new NewsOnce(file, lines);
  assert.equal(app.next(), null);
  assert.equal(app.hasNews, true);
  // It does not count as seen, so it still says so after a restart.
  assert.equal(new NewsOnce(file, lines).hasNews, true);
  // Somebody who left out a build with a card sees it with the next one.
  const later = [build(28, [line('c')]), build(27, [card('b')]), ...lines];
  assert.equal(new NewsOnce(file, later).next(), NEWS_PLACE);
  assert.equal(new NewsOnce(file, later).hasNews, false);
});

test('for somebody new nothing is new, and the test app says what it is', (t) => {
  const folder = temporary(t);
  const builds = [build(26, [card('a')])];
  for (const channel of ['stable', 'nightly', 'canary', 'dev'] as const) {
    const file = join(folder, channel);
    const app = new NewsOnce(file, builds);
    const opens = channel === 'dev' ? NEWS_PLACE : null;
    assert.equal(app.welcome(channel), opens, channel);
    assert.equal(app.hasNews, false);
    assert.equal(app.next(), null);
    assert.equal(new NewsOnce(file, builds).next(), null);
  }
});

test('it says that something is new until the page was open', (t) => {
  const file = join(temporary(t), 'news.json');
  const builds = [build(26, [line('a')])];
  let changes = 0;
  const app = new NewsOnce(file, builds, () => {
    changes += 1;
  });
  assert.equal(app.hasNews, true);
  app.seen();
  assert.equal(app.hasNews, false);
  app.seen();
  assert.equal(changes, 1);
  assert.equal(new NewsOnce(file, builds).hasNews, false);
  assert.equal(new NewsOnce(file, []).hasNews, false);
  const newer = [build(27, [line('b')]), ...builds];
  assert.equal(new NewsOnce(file, newer).hasNews, true);
});

test('a file that is damaged, older or not writable opens it once', (t) => {
  const file = join(temporary(t), 'news.json');
  const warn = t.mock.method(console, 'warn', () => {});
  const builds = [build(26, [card('a')])];
  for (const text of [
    '',
    'null',
    '[]',
    '{"build":7}',
    '{"last":"2026-12-25"}',
  ]) {
    writeFileSync(file, text);
    assert.equal(new NewsOnce(file, builds).next(), NEWS_PLACE, text);
  }
  assert.equal(warn.mock.callCount(), 0);
  const app = new NewsOnce('/dev/null/news.json', builds);
  assert.equal(app.next(), NEWS_PLACE);
  assert.equal(app.next(), null);
  assert.equal(warn.mock.callCount(), 1);
});

test('one card at most, and everything else stays as a line', () => {
  const { headline: _, ...unnamed } = card('no-headline');
  const changes = [
    line('a'),
    ...['b', 'c', 'd', 'e'].map(card),
    unnamed,
    { ...card('no-picture'), pictures: [] },
  ];
  const { cards, lines } = partsOf(build(26, changes));
  assert.deepEqual(
    cards.map(({ id }) => id),
    ['b']
  );
  assert.deepEqual(
    lines.map(({ id }) => id),
    ['a', 'c', 'd', 'e', 'no-headline', 'no-picture']
  );
});

test('a missing picture is replaced by the nearest one', () => {
  const all = {
    ...card('a'),
    pictures: [picture('dark', 'vi'), picture('light', 'en')],
  };
  assert.equal(pictureOf(all, false, 'en')?.file, 'light-en.webp');
  assert.equal(pictureOf(all, true, 'vi')?.file, 'dark-vi.webp');
  // Light or dark counts more than the language.
  assert.equal(pictureOf(all, false, 'vi')?.file, 'light-en.webp');
  assert.equal(pictureOf(all, true, 'en')?.file, 'dark-vi.webp');
});

test('every change is whole in both languages, and leads somewhere', () => {
  const ids = CHANGES.map(({ id }) => id);
  assert.equal(new Set(ids).size, ids.length);
  const pages = new URL('../pages/src/ui/app/pages.ts', import.meta.url);
  const found = readFileSync(pages, 'utf8').matchAll(
    /^ {4}app: '([a-z]+)',$/gm
  );
  const own = [...found].map(([, app]) => app);
  assert.ok(own.length > 0);
  for (const change of CHANGES) {
    const { id, about, channels, headline, kind, open, picture, shows, text } =
      change;
    assert.match(id, /^[a-z0-9]+(?:-[a-z0-9]+)*$/);
    assert.ok(KINDS.includes(kind), id);
    assert.notEqual(channels?.length, 0, id);
    for (const words of [text, headline, shows])
      if (words) {
        assert.ok(words.en.trim() && words.vi.trim(), id);
        assert.notEqual(words.en, words.vi, id);
      }
    for (const words of [text.en, text.vi]) {
      for (const [, to = ''] of words.matchAll(/\]\(([^)\s]*)/g))
        assert.match(
          to,
          /^(?:https:\/\/\S+|\/apps|\/settings\/[a-z-]+|\/news\/[a-z0-9-]+\.webp)$/,
          id
        );
      // Without a headline there is no card, so the text shows the picture.
      const shown = [...words.matchAll(/\/news\/([a-z0-9-]+)\.webp/g)];
      const own = picture && !headline ? [picture] : [];
      assert.deepEqual([...new Set(shown.map(([, name]) => name))], own, id);
    }
    // A card needs its picture, and words for somebody who can't see it.
    if (headline) assert.ok(picture, id);
    assert.equal(Boolean(headline), Boolean(shows), id);
    // The files are found when a build is made.
    assert.equal(isCard(change), false, id);
    if (open === 'app') assert.ok(own.includes(about), id);
    else if (open) assert.match(open, /^\/(?:apps|settings\/[a-z-]+)$/, id);
  }
});

test('without a list of builds it shows the changes of this source', () => {
  const [only, ...others] = buildsHere();
  assert.deepEqual(others, []);
  assert.equal(only?.number, null);
  assert.ok(only?.changes.length);
  assert.deepEqual(
    only.changes,
    CHANGES.filter((change) => isIn(CHANNEL, change))
  );
  assert.equal(isIn('nightly', { ...line('a'), channels: ['dev'] }), false);
  assert.equal(isIn('dev', { ...line('a'), channels: ['dev'] }), true);
});
