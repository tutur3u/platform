import assert from 'node:assert/strict';
import test from 'node:test';
import { isChoice, menuPageUrl } from '../src/main/profile/menu-page.ts';
import { initialsOf, profileWords } from '../src/shared/profile/words.ts';

const ALL = { news: true, settings: true };

test('each entry has a name of its own, and the way out stays in sight', () => {
  const html = decodeURIComponent(menuPageUrl('en', ALL));
  assert.deepEqual(
    [...html.matchAll(/ data-choice="([\w-]+)"/g)].map(([, name]) => name),
    [
      ...['workspace', 'publicProfile', 'settings', 'news'],
      ...['sidebar-open', 'sidebar-folded'],
      ...['theme-system', 'theme-light', 'theme-dark'],
      ...['notifications', 'plan', 'accounts', 'signOut'],
    ]
  );
  assert.equal(isChoice('profile'), false);
  assert.doesNotMatch(html, /data-choice="profile"/);
  assert.match(html, /data-choice="settings" aria-keyshortcuts="Meta\+,"/);
  // The chosen one of a row is filled as well, so the keyboard gets an edge of its own.
  assert.match(
    html,
    /\n\[role=menuitemradio\]:focus-visible \{ box-shadow: inset 0 0 0 1px var\(--ink\); \}/
  );
  // In a low window the list scrolls behind it.
  const [, card = ''] = /\nmain \{([^}]*)\}/.exec(html) ?? [];
  assert.match(
    card,
    / max-height: calc\(100vh - .*; overflow-y: auto; scrollbar-width: thin;/
  );
  assert.match(html, /\n\.last \{ position: sticky; bottom: 0;/);
  const [, last = ''] = /<div class="last">(.*?)<\/div>/s.exec(html) ?? [];
  assert.match(last, /data-choice="signOut"/);
});

test('the page of the menu names nobody and can load nothing', () => {
  for (const language of ['en', 'vi'] as const) {
    const html = decodeURIComponent(menuPageUrl(language, ALL));
    assert.match(
      html,
      /default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:"/
    );
    assert.doesNotMatch(html, /<script|https?:|url\(/);
    for (const word of Object.values(profileWords(language)))
      if (!word.includes('{n}')) assert.ok(html.includes(word), word);
    const without = decodeURIComponent(
      menuPageUrl(language, { news: false, settings: false })
    );
    assert.doesNotMatch(without, /"(news|settings)"/);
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
