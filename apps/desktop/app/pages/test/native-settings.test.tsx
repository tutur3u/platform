import { SKILLS } from '../../src/shared/skills';
import { BUILTIN_KEYS, builtinBody } from '../src/studio/builtin';
import Skills from '../src/ui/app/settings/skills';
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
    for (const old of ['updates', 'about/updates'])
      expect(linkedSettingsPage(`/settings/${old}`)?.id).toBe('updates');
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
    for (const [part, id] of [
      ['models-chat', 'models'],
      ['models-keys', 'api-keys'],
    ] as const) {
      const address = settingsAddress('models', part);
      expect(address.id).toBe(id);
      expect(settingsAt(has, address.id)?.id === id).toBe(available);
    }
    for (const [words, terms] of [
      [en, ['model', 'key']],
      [vi, ['mô hình', 'khóa', 'mo hinh']],
    ] as const) {
      const search = [...terms, 'OpenAI', 'Anthropic', 'Google'];
      for (const term of search) {
        const groups = settingsFound(has, term, (key) => words[key]);
        const ids = groups.flatMap(({ places }) => places.map(({ id }) => id));
        expect(ids.includes('models')).toBe(available);
        expect(ids.includes('api-keys')).toBe(available);
      }
      const keys = settingsFound(has, 'API key', (key) => words[key]);
      expect(keys.flatMap(({ places }) => places.map(({ id }) => id))).toEqual(
        available ? ['api-keys'] : []
      );
    }
  }
});

test('About shows only the app release even with a legacy engine number', () => {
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
    isFolded: false,
    apps: ['chat'],
  };
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const lines = factLines(facts, (key) => words[key], language);
    expect(lines.flat()).not.toContain('1.2.3');
    expect(lines.flat()).toContain('1.0.1');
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
    const rows = [...news.querySelectorAll('li[data-change]')];
    // The two about Tuturuuu stand together, before the one about Chat.
    expect(rows.map((row) => row.querySelector('button,a')?.localName)).toEqual(
      [undefined, undefined, 'a', 'button']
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
      for (const id of ['models', 'lumen-memory', 'skills'])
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
    // Before the app has said what it is made of, there is no link to a source.
    expect(
      [...page.querySelectorAll('a')].map((a) => a.getAttribute('href'))
    ).toEqual(['https://github.com/pingdotgg/t3code']);
    expect(page.textContent).toContain(words['openSource.settings']);
  }
});

test('each page has the name that was asked for, and is found by its old one', () => {
  const has = { lumen: false, lock: true, engine: true, models: true };
  const names = (words: Record<string, string>, id: string) =>
    settingsFound(has, '', (key) => words[key] ?? '')
      .find((group) => group.id === id)
      ?.places.map(({ name }) => words[name]);
  expect(names(en, 'tuturuuu')).toEqual([
    ...['Appearance', 'Shortcuts', 'Privacy', 'Sync', 'Storage', 'Labs'],
  ]);
  expect(names(en, 'account')).toEqual([
    ...['Profile', 'Security', 'Plan & billing', 'Accounts', 'Notifications'],
  ]);
  expect(names(en, 'ai')).toEqual([
    ...['Models', 'API Keys', 'Chat', 'Memory', 'Skills'],
  ]);
  expect(names(en, 'activity')).toEqual([
    ...[en['changes.title'], 'Updates', 'Open source', 'About'],
  ]);
  expect(names(en, 'apps')?.slice(-6)).toEqual([
    ...['Projects', 'Datasets', 'Data', 'Backups', 'History', 'Profiles'],
  ]);
  for (const [words, old] of [
    [
      en,
      {
        'AI models and keys': ['models', 'api-keys'],
        'Chat display': ['chat-display'],
        'Data and backup': ['data', 'backups'],
        'My profile': ['profile'],
        'Privacy and lock': ['privacy'],
        'Sync and storage': ['sync', 'storage'],
        'Account & security': ['account-security'],
      },
    ],
    [
      vi,
      {
        'Mô hình và khóa AI': ['models', 'api-keys'],
        'Hiển thị trò chuyện': ['chat-display'],
        'Dữ liệu và sao lưu': ['data', 'backups'],
        'Hồ sơ của tôi': ['profile'],
        'Riêng tư và khóa': ['privacy'],
        'Đồng bộ và lưu trữ': ['sync', 'storage'],
      },
    ],
  ] as const)
    for (const [name, ids] of Object.entries(old)) {
      const found = settingsFound(has, name, (key) => words[key]).flatMap(
        ({ places }) => places.map(({ id }) => id)
      );
      expect([name, found]).toEqual([name, [...ids]]);
    }
});

test('the six project pages appear together only with a packaged engine', () => {
  for (const engine of [false, true]) {
    const pages = settingsHere({ lumen: !engine, lock: true, engine });
    for (const id of [
      ...['projects', 'datasets', 'data', 'backups', 'history', 'profile'],
    ]) {
      const found = pages.filter((page) => page.id === id);
      expect(found).toHaveLength(engine ? 1 : 0);
      if (engine) expect(found[0]?.group).toBe('lumen');
    }
  }
});

test('Settings finds everything that the short profile menu leaves to it', () => {
  const has = { lumen: false, lock: true };
  for (const [words, account, appearance] of [
    [en, ['Accounts', 'Sign out'], ['Sidebar mode', 'Light or dark']],
    [vi, ['Tài khoản', 'Đăng xuất'], ['Chế độ thanh bên', 'Sáng hoặc tối']],
  ] as const)
    for (const [id, names] of [
      ['account-security', account],
      ['appearance', appearance],
    ] as const)
      for (const name of names) {
        const found = settingsFound(has, name, (key) => words[key]);
        expect(
          found.flatMap(({ places }) => places.map((place) => place.id))
        ).toContain(id);
        expect(Object.values(words)).toContain(name);
      }
});

test('account security and the local Lumen profile have distinct routes and modules', async () => {
  const has = { engine: true, lumen: false, lock: true };
  const pages = settingsHere(has);
  expect(new Set(pages.map((page) => page.id)).size).toBe(pages.length);
  const account = settingsAt(has, 'account-security');
  const local = settingsAt(has, 'profile');
  for (const id of ['public-profile', 'plan', 'security'])
    expect(settingsAt(has, id)?.group).toBe('account');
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

test('Skills previews every built-in in both languages without waiting for a library', () => {
  expect(SKILLS).toEqual(BUILTIN_KEYS);
  for (const language of ['en', 'vi'] as const) {
    const page = body(drawNews(<Skills />, language));
    expect(page.querySelectorAll('details > summary')).toHaveLength(8);
    for (const key of SKILLS)
      expect(page.textContent).toContain(builtinBody(key, language));
    expect(page.querySelectorAll('a, form, script')).toHaveLength(0);
  }
});
