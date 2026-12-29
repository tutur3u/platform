import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { Change } from '../../src/shared/news/entries';
import { type AppFacts, LUMEN_PAGES } from '../../src/shared/settings';
import { factLines } from '../src/ui/app/settings/fact-lines';
import {
  linkedSettingsPage,
  settingsAddress,
  settingsAt,
  settingsFound,
  settingsHere,
} from '../src/ui/app/settings/list';
import { leaveFor } from '../src/ui/app/settings/mac-api';
import NewsMarkdown from '../src/ui/app/settings/news-markdown';
import Shortcuts from '../src/ui/app/settings/shortcuts';
import { News } from '../src/ui/app/settings/whats-new';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { drawNews } from './news-drawn';

test('even stale app facts cannot preload, find or deep-link to the old window', () => {
  for (const lumen of [false, true]) {
    const has = { lumen, lock: true };
    const pages = settingsHere(has).map(({ id }) => id);
    for (const id of [
      'appearance',
      'shortcuts',
      'notifications',
      'privacy',
      'storage',
      'labs',
      'tasks',
      'calendar',
      'contacts',
      'whats-new',
      'about',
    ]) {
      expect(pages).toContain(id);
      expect(settingsAt(has, id)?.id).toBe(id);
    }
    expect(pages).not.toContain('lumen');
    for (const words of [en, vi]) {
      const found = (text: string) =>
        settingsFound(has, text, (key) => words[key]).flatMap((group) =>
          group.places.map(({ id }) => id)
        );
      expect(found('Lumen')).not.toContain('lumen');
      expect(found(words['place.labs'])).toContain('labs');
    }
    for (const tab of LUMEN_PAGES) {
      const address = settingsAddress('lumen', tab);
      expect(settingsAt(has, address.id)).toBe(settingsAt(has));
      expect(linkedSettingsPage(`/settings/lumen/${tab}`)).toBeUndefined();
    }
    expect(linkedSettingsPage('/settings/updates')?.id).toBe('about');
    expect(linkedSettingsPage('/settings/labs')?.id).toBe('labs');
    expect(linkedSettingsPage('/settings/labs/lumen')).toBeUndefined();
    const icons = linkedSettingsPage('/settings/appearance/icons');
    expect(icons?.id).toBe('appearance');
  }
});

test('Models needs its own availability signal in both languages', () => {
  for (const has of [
    { lumen: true, lock: false },
    { lumen: true, lock: false, models: false },
    { lumen: false, lock: false, models: true },
  ]) {
    const available = has.models === true;
    for (const part of ['models-chat', 'models-keys']) {
      const address = settingsAddress('models', part);
      expect(address.part).toBe(part);
      expect(settingsAt(has, address.id)?.id === 'models').toBe(available);
    }
    for (const [words, terms] of [
      [en, ['model', 'key']],
      [vi, ['mô hình', 'khóa', 'mo hinh']],
    ] as const) {
      const search = [...terms, 'API key', 'OpenAI', 'Anthropic', 'Google'];
      for (const term of search) {
        const groups = settingsFound(has, term, (key) => words[key]);
        const ids = groups.flatMap(({ places }) => places.map(({ id }) => id));
        expect(ids.includes('models')).toBe(available);
      }
    }
  }
});

test('About still shows the packaged engine version without its window', () => {
  const facts: AppFacts = {
    name: 'Tuturuuu',
    version: '1.0.1',
    channel: 'canary',
    build: 15,
    commit: null,
    time: null,
    engine: '1.2.3',
    system: null,
    runtime: {
      electron: null,
      chrome: null,
      chromium: null,
      node: null,
      v8: null,
    },
    updates: {
      update: null,
      channels: {
        current: 'canary',
        choices: ['stable', 'nightly', 'canary'],
        ready: [],
        canOpen: false,
        opening: null,
      },
    },
    hasLumen: false,
    hasEngine: true,
    models: false,
    signedIn: false,
    isHere: true,
    apps: ['chat'],
  };
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const lines = factLines(facts, (key) => words[key], language);
    expect(lines).toContainEqual([words['appAbout.engine'], '1.2.3']);
  }
});

test('stale choices stop before IPC while native Chat and sign-in still work', async () => {
  const before = Object.getOwnPropertyDescriptor(globalThis, 'window');
  const sent: unknown[] = [];
  const call = async (name: string, value: unknown) => {
    sent.push([name, value]);
    return { ok: true, value: null };
  };
  Object.defineProperty(globalThis, 'window', {
    value: { tuturuuu: { call } },
    configurable: true,
  });
  try {
    const denied = { ok: false, why: 'not-allowed' } as const;
    for (const page of LUMEN_PAGES)
      expect(await leaveFor({ to: 'lumen', page })).toEqual(denied);
    expect(await leaveFor({ to: 'app', app: 'lumen' })).toEqual(denied);
    expect(sent).toEqual([]);
    await leaveFor({ to: 'app', app: 'chat' });
    await leaveFor({ to: 'sign-in' });
    expect(sent).toEqual([
      ['settings.go', { to: 'app', app: 'chat' }],
      ['settings.go', { to: 'sign-in' }],
    ]);
  } finally {
    if (before) Object.defineProperty(globalThis, 'window', before);
    else Reflect.deleteProperty(globalThis, 'window');
  }
});

const body = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`).document.body;

test('news keeps native actions and shows unavailable destinations as text', () => {
  const item = (
    id: string,
    about: Change['about'],
    open: Change['open']
  ): Change => ({
    id,
    about,
    open,
    kind: 'new',
    text: { en: id, vi: id },
  });
  const changes = [
    item('old', 'lumen', 'app'),
    item('tab', 'tuturuuu', '/settings/lumen/models'),
    item('current', 'chat', 'app'),
    item('switches', 'tuturuuu', '/settings/labs'),
  ];
  const build = {
    version: '1',
    number: 15,
    at: '2026-01-01T00:00:00Z',
    changes,
  };
  for (const language of ['en', 'vi']) {
    const news = body(
      drawNews(<News builds={[build]} />, language, ['lumen', 'chat'])
    );
    const rows = [...news.querySelectorAll('li[tabindex]')];
    expect(rows.map((row) => row.querySelector('button,a')?.localName)).toEqual(
      [undefined, undefined, 'button', 'a']
    );
    const text = [
      '[Old](/settings/lumen)',
      '[Models](/settings/lumen/models)',
      '[Storage](/settings/storage)',
    ].join(' ');
    const markdown = body(
      drawNews(<NewsMarkdown change={{}} text={text} />, language)
    );
    expect(markdown.textContent).toContain('Old');
    expect(markdown.textContent).toContain('Models');
    const links = [...markdown.querySelectorAll('a')];
    expect(links.map((a) => a.getAttribute('href'))).toEqual([
      '#/settings/storage',
    ]);
  }
});

test('shortcuts describe the desktop without advertising an unavailable window', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const shortcuts = body(drawNews(<Shortcuts />, language));
    expect(shortcuts.textContent).toContain(words['frame.keySettings']);
    expect(shortcuts.textContent).not.toContain(words['frame.keysLumen']);
  }
});

test('one app-wide home for each local preference, regardless of account', () => {
  for (const words of [en, vi]) {
    for (const engine of [false, true]) {
      const has = { lumen: false, engine, models: engine, lock: false };
      const groups = settingsFound(has, 'Lumen', (key) => words[key]);
      const ids = groups.flatMap(({ places }) => places.map(({ id }) => id));
      const app = groups
        .find((group) => group.id === 'tuturuuu')
        ?.places.map(({ id }) => id);
      expect(app).toContain('appearance');
      expect(app).toContain('storage');
      expect(ids.filter((id) => id === 'storage')).toHaveLength(1);
      expect(ids).not.toContain('lumen-storage');
      for (const id of ['models', 'lumen-memory'])
        expect(
          groups.some(
            (group) =>
              group.id === 'ai' && group.places.some((place) => place.id === id)
          )
        ).toBe(engine);
      expect(ids.includes('chat-display')).toBe(engine);
      const old = settingsAddress('lumen-storage');
      expect(settingsAt(has, old.id)?.id).toBe('storage');
      expect(old.part).toBe('chat');
    }
  }
});

test('the old licence address and search find one Open source page', async () => {
  const { default: OpenSource } =
    await import('../src/ui/app/settings/open-source');
  expect(settingsAddress('about', 'licences').id).toBe('open-source');
  expect(linkedSettingsPage('/settings/about/licences')?.id).toBe(
    'open-source'
  );
  expect(linkedSettingsPage('/settings/open-source')?.id).toBe('open-source');
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const found = settingsFound(
      { lock: false, lumen: false },
      'T3 Code',
      (key) => words[key]
    );
    expect(
      found.flatMap((group) => group.places.map((place) => place.id))
    ).toEqual(['open-source']);
    const page = body(drawNews(<OpenSource />, language));
    expect(
      page.querySelector('#licences button')?.getAttribute('aria-label')
    ).toBe(words['about.notices']);
    expect(page.querySelector('a')?.getAttribute('href')).toBe(
      'https://github.com/pingdotgg/t3code'
    );
    expect(page.textContent).toContain(words['openSource.settings']);
  }
});

test('the five project pages appear together only with a packaged engine', () => {
  for (const engine of [false, true]) {
    const pages = settingsHere({ lumen: !engine, lock: true, engine });
    for (const id of ['projects', 'datasets', 'data', 'history', 'profile']) {
      const found = pages.filter((page) => page.id === id);
      expect(found).toHaveLength(engine ? 1 : 0);
      if (engine) expect(found[0]?.group).toBe('lumen');
    }
  }
});

test('account security and the local Lumen profile have distinct routes and modules', async () => {
  const has = { engine: true, lumen: false, lock: true };
  const pages = settingsHere(has);
  expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
  const account = settingsAt(has, 'account-security');
  const local = settingsAt(has, 'profile');
  expect(account?.id).toBe('account-security');
  expect(local?.id).toBe('profile');
  expect((await account?.page?.())?.default).not.toBe(
    (await local?.page?.())?.default
  );
  if (!account || !local) throw new Error('Missing profile');
  for (const words of [en, vi]) {
    expect(words[account.name]).not.toBe(words[local.name]);
    for (const page of [account, local]) {
      expect(
        settingsFound(has, words[page.name], (key) => words[key]).flatMap(
          (group) => group.places
        )
      ).toContain(page);
    }
  }
});
