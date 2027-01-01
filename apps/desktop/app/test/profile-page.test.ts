import assert from 'node:assert/strict';
import test from 'node:test';
import { isChoice, menuPageUrl } from '../src/main/profile/menu-page.ts';
import { initialsOf, profileWords } from '../src/shared/profile/words.ts';

const ALL = { news: true, settings: true, offline: true };

test('the menu has only the person, the news, Offline mode and Settings', () => {
  const entries = (has: typeof ALL) => {
    const html = decodeURIComponent(menuPageUrl('en', has));
    return [...html.matchAll(/ data-choice="([\w-]+)"/g)].map(([, it]) => it);
  };
  assert.deepEqual(entries(ALL), [
    ...['profile', 'notifications', 'news', 'offline', 'settings'],
  ]);
  // Without Settings, nothing else leads to them.
  assert.deepEqual(entries({ news: false, settings: false, offline: false }), [
    ...['profile', 'notifications', 'plan', 'accounts', 'signOut'],
  ]);
  const html = decodeURIComponent(menuPageUrl('en', ALL));
  // It is a switch, and says so to a screen reader.
  assert.match(html, /role="menuitemcheckbox"[^>]* data-choice="offline"/);
  assert.match(html, /data-choice="settings" aria-keyshortcuts="Meta\+,"/);
  // The mark says what it means, and is there only once the preload shows it.
  assert.match(html, /<b class="new" role="img" aria-label="New" hidden><\/b>/);
  // In a low window it scrolls.
  const [, card = ''] = /\nmain \{([^}]*)\}/.exec(html) ?? [];
  assert.match(
    card,
    / max-height: calc\(100vh - .*; overflow-y: auto; scrollbar-width: thin;/
  );
});

test('the page of the menu names nobody and can load nothing', () => {
  for (const language of ['en', 'vi'] as const) {
    const html = decodeURIComponent(menuPageUrl(language, ALL));
    assert.match(
      html,
      /default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"/
    );
    assert.doesNotMatch(html, /<script|https?:|url\(/);
    const waits = decodeURIComponent(
      menuPageUrl(language, { ...ALL, offline: 'waits' })
    );
    const without = decodeURIComponent(
      menuPageUrl(language, { news: false, settings: false })
    );
    for (const word of Object.values(profileWords(language)))
      if (!word.includes('{n}'))
        assert.ok(`${html}${waits}${without}`.includes(word), word);
    assert.doesNotMatch(without, /"(news|settings|offline)"/);
  }
});

test('initials are whole characters of the first and the last word', () => {
  for (const [name, initials] of [
    ['Mai Anh Nguyễn', 'MN'],
    ['  linh  ', 'L'],
    ['E\u0302ran O\u0323', 'ÊỌ'],
    ['😀 Fox', '😀F'],
    ['', ''],
  ] as const)
    assert.equal(initialsOf(name), initials.normalize('NFC'));
});
