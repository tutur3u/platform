import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import { renderToString } from 'react-dom/server';
import type { AppsState } from '../../src/shared/apps/calls';
import {
  APP_IDS,
  type AppId,
  isAnotherHere,
  PART_IDS,
} from '../../src/shared/apps/list';
import { isAvailable } from '../../src/shared/apps/native-availability';
import { isInBuild } from '../../src/shared/apps/only-in-dev';
import { findApps, findTiles } from '../../src/shared/apps/search';
import { tileInfo } from '../../src/shared/apps/tile-info';
import { appName, nameHere } from '../../src/shared/apps/words';
import { APP_PAGES } from '../src/ui/app/pages';
import { en, vi } from '../src/ui/app/texts/apps';
import { I18nProvider } from '../src/ui/i18n';
import { AppsPage } from '../src/ui/routes/apps';
import { canOfferSignIn } from '../src/ui/routes/apps/app-sign-in';
import { appsQuery } from '../src/ui/routes/apps/apps-api';

const BASE: AppsState = {
  signedIn: false,
  here: false,
  pins: ['tasks', 'calendar'],
  open: null,
  hasOwn: false,
  own: [
    'tasks',
    'notes',
    'lumen',
    'habits',
    'vision',
    'track',
    'tools',
    'storefront',
    'worlds',
  ],
  kept: [],
  offline: false,
};

const LANGUAGES = [
  ['en', en],
  ['vi', vi],
] as const;

function draw(
  ui: ReactNode,
  language: 'en' | 'vi' = 'en',
  state?: Partial<AppsState>
) {
  const client = new QueryClient();
  if (state)
    client.setQueryData<AppsState>(appsQuery.queryKey, { ...BASE, ...state });
  // Bun has no page and no language; the texts and hotkeys ask for them.
  const globals = ['navigator', 'document'] as const;
  const before = globals.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name)
  );
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language, platform: 'MacIntel', userAgent: '' },
  });
  Object.defineProperty(globalThis, 'document', {
    configurable: true,
    value: { documentElement: { lang: '' } },
  });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <TooltipProvider>{ui}</TooltipProvider>
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    for (const [index, name] of globals.entries()) {
      const own = before[index];
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

type HtmlNode = {
  readonly nodeType: number;
  readonly nodeValue?: string | null;
  readonly childNodes?: Iterable<unknown>;
  getAttribute?: (name: string) => string | null;
};

function readText(
  node: HtmlNode,
  skip: (element: HtmlNode) => boolean
): string {
  if (node.nodeType === 3) return node.nodeValue ?? '';
  if (node.nodeType !== 1 || skip(node)) return '';
  const parts: string[] = [];
  for (const child of node.childNodes ?? []) {
    if (child && typeof child === 'object' && 'nodeType' in child) {
      const text = readText(child as HtmlNode, skip);
      if (text) parts.push(text);
    }
  }
  return parts.join(' ');
}

const isSrOnly = (element: HtmlNode) =>
  (element.getAttribute?.('class') ?? '').split(/\s+/).includes('sr-only');

const visibleText = (node: HtmlNode) => readText(node, isSrOnly);

const pageOf = (html: string) =>
  parseHTML(`<!doctype html><html><head></head><body>${html}</body></html>`)
    .document;
const tilesOf = (html: string, app: string) => [
  ...pageOf(html).querySelectorAll(`[data-app-tile="${app}"]`),
];
/** What a screen reader adds to the name of a tile. */
const hintOf = (tile: ReturnType<typeof tilesOf>[number] | undefined) => {
  const id = tile?.getAttribute('aria-describedby') ?? '';
  return tile?.ownerDocument.getElementById(id)?.textContent;
};
/** What each tile of this app shows. */
const shows = (html: string, app: string) =>
  tilesOf(html, app).map((tile) => visibleText(tile));

test('Habits and Vision Board have no tile without their local page', () => {
  for (const app of ['habits', 'vision']) {
    const own = BASE.own.filter((one) => one !== app);
    const html = draw(<AppsPage />, 'en', { signedIn: true, own });
    expect(tilesOf(html, app)).toHaveLength(0);
  }
});

test('with the account chosen, no name stands there twice, and there are no groups', () => {
  for (const [language, words] of LANGUAGES) {
    const html = draw(<AppsPage />, language, { signedIn: true });
    const page = pageOf(html);
    expect(page.querySelectorAll('h2')).toHaveLength(0);
    expect(page.querySelector('ul')?.getAttribute('aria-label')).toBe(
      words['apps.title']
    );
    const names = [...page.querySelectorAll('[data-app-tile] .font-bold')].map(
      (name) => name.textContent
    );
    const expected = APP_IDS.filter((app) => app !== 'git');
    expect(names).toHaveLength(expected.length);
    const ids = [...page.querySelectorAll('[data-app-tile]')].map((tile) =>
      tile.getAttribute('data-app-tile')
    );
    expect([...new Set(ids)]).toEqual(expected);
    expect(ids).toContain('lumen');
    expect(ids).toContain('habits');
    expect(tilesOf(html,'track')).toHaveLength(1);
    expect(new Set(names).size).toBe(names.length);
    expect(shows(html, 'notes')).toEqual([
      `${appName('notes', language)} ${language === 'en' ? 'Write notes' : 'Ghi ý tưởng'}`,
    ]);
    expect(shows(html, 'chat')).toEqual([
      `${appName('chat', language)} ${language === 'en' ? 'Message your team' : 'Nhắn tin nhóm'}`,
    ]);
    expect(shows(html, 'lumen')).toEqual([
      `${nameHere('lumen', language)} ${language === 'en' ? 'Chat, records and graph' : 'Trò chuyện, bản ghi và đồ thị'}`,
    ]);
    expect(shows(html, 'worlds')).toEqual([
      `${appName('worlds', language)} ${language === 'en' ? 'Explore worlds' : 'Khám phá thế giới'}`,
    ]);
    expect(shows(html, 'tools')).toEqual([
      `${appName('tools', language)} ${language === 'en' ? 'QR and random IDs' : 'Mã QR và ID'}`,
    ]);
  }
});

test('an app with entries on this Mac offers them on its one tile', () => {
  for (const [language, words] of LANGUAGES)
    for (const typed of ['', appName('notes', language)]) {
      const kept = ['notes', 'contacts'] as const;
      const own = [...BASE.own, 'contacts'] as const;
      const state = { signedIn: true, own, kept };
      const html = draw(<AppsPage typed={typed} />, language, state);
      const [tile, ...others] = tilesOf(html, 'notes');
      expect(others).toHaveLength(0);
      const row = tile?.closest('li');
      const also = [...(row?.querySelectorAll('button') ?? [])].find(
        (button) => button.textContent === words['apps.also']
      );
      // Its name for a screen reader says which app it means.
      expect(also?.getAttribute('aria-label')).toBe(
        words['apps.alsoOf'].replace('{app}', appName('notes', language))
      );
      // An app without entries here doesn't have it.
      const count = html.split(`>${words['apps.also']}<`).length - 1;
      expect(count).toBe(typed ? 1 : 2);
    }
});

test('signed out or with this Mac chosen, an app with a page here stands once, here', () => {
  for (const [language, words] of LANGUAGES)
    for (const state of [{ signedIn: false }, { signedIn: true, here: true }]) {
      const html = draw(<AppsPage />, language, state);
      const heading = pageOf(html).querySelector('h2');
      expect(heading?.textContent).toBe(words['apps.here']);
      expect(tilesOf(html, 'lumen')).toHaveLength(1);
      for (const app of ['notes', 'storefront', 'tools'] as const) {
        const brief = {
          notes: language === 'en' ? 'Write notes' : 'Ghi ý tưởng',
          storefront: language === 'en' ? 'Open a shop' : 'Mở cửa hàng',
          tools: language === 'en' ? 'QR and random IDs' : 'Mã QR và ID',
        }[app];
        expect(shows(html, app)).toEqual([
          `${appName(app, language)} ${brief}`,
        ]);
      }
      expect(shows(html, 'lumen')).toEqual([
        `Mira ${language === 'en' ? 'Chat, records and graph' : 'Trò chuyện, bản ghi và đồ thị'}`,
      ]);
      expect(shows(html, 'chat')).toEqual([
        `${appName('chat', language)} ${language === 'en' ? 'Message your team' : 'Nhắn tin nhóm'}`,
      ]);
      expect(html).not.toContain(words['apps.also']);
    }
});

test('Mira stands once, and neither Mira nor Rewise leads to the website', () => {
  for (const [language] of LANGUAGES)
    for (const signedIn of [true, false]) {
      const html = draw(<AppsPage typed="Mira" />, language, { signedIn });
      expect(shows(html, 'lumen')).toHaveLength(1);
      expect(shows(html, 'mira')).toHaveLength(0);
      const rewise = draw(<AppsPage typed="Rewise" />, language, { signedIn });
      expect(shows(rewise, 'rewise')).toHaveLength(0);
      expect(shows(rewise, 'lumen')).toHaveLength(1);
    }
});

test('old sign-in links cannot offer an unavailable destination', () => {
  for (const app of ['research', 'lumen', 'mira', 'rewise', 'tasks', 'constructor', '/chat'])
    expect(canOfferSignIn(app)).toBe(false);
  for (const app of ['chat', 'mail', 'nova'])
    expect(canOfferSignIn(app)).toBe(true);
});

test('Lumen and team Chat have independent pin buttons', () => {
  for (const [language, words] of LANGUAGES)
    for (const signedIn of [true, false]) {
      const html = draw(<AppsPage />, language, { signedIn, pins: ['lumen'] });
      for (const app of ['lumen', 'chat'] as const) {
        const row = tilesOf(html, app)[0]?.closest('li');
        const text = words[app === 'lumen' ? 'apps.unpin' : 'apps.pin'].replace(
          '{app}',
          appName(app, language)
        );
        expect(row?.querySelector(`button[aria-label="${text}"]`)).toBeTruthy();
      }
    }
});

test('offline, only what is on this Mac stands there', () => {
  for (const signedIn of [false, true]) {
    const html = draw(<AppsPage />, 'en', { signedIn, offline: true });
    expect(shows(html, 'notes')).toHaveLength(1);
    expect(tilesOf(html,'track')).toHaveLength(1);
    expect(shows(html, 'chat')).toHaveLength(0);
    expect(shows(html, 'lumen')).toEqual([
      expect.stringContaining(nameHere('lumen', 'en')),
    ]);
    expect(shows(html, 'mail')).toHaveLength(0);
    expect(tilesOf(html, 'lumen')).toHaveLength(1);
  }
});

test('the search finds each of the two apps with one name by its own words', () => {
  for (const [language, words] of LANGUAGES) {
    const search = (typed: string, state: Partial<AppsState>) =>
      draw(<AppsPage typed={typed} />, language, state);
    const signedIn = { signedIn: true };
    const ask = `${nameHere('lumen', language)} ${language === 'en' ? 'Chat, records and graph' : 'Trò chuyện, bản ghi và đồ thị'}`;
    const team = `${appName('chat', language)} ${language === 'en' ? 'Message your team' : 'Nhắn tin nhóm'}`;
    for (const state of [signedIn, { signedIn: true, here: true }]) {
      for (const name of ['Mira', 'Lumen', 'Ask Lumen', 'research', 'chat'])
        expect(shows(search(name, state), 'lumen')).toEqual([ask]);
      expect(shows(search(appName('chat', language), state), 'chat')).toEqual([
        team,
      ]);
    }
    const none = { signedIn: true, own: [] };
    expect(shows(search('Lumen', none), 'chat')).toEqual([]);
    expect(shows(search('Lumen', none), 'lumen')).toEqual([]);
    // In search the hint belongs to the icon, never to a third line.
    const out = search(appName('mail', language), { signedIn: false });
    expect(hintOf(tilesOf(out, 'mail')[0])).toBe(words['apps.online']);
    expect(shows(out, 'mail')).toEqual([
      `${appName('mail', language)} ${language === 'en' ? 'Read and send email' : 'Đọc và gửi thư'}`,
    ]);
  }
});

test('both languages have every Apps page text', () => {
  expect(Object.keys(vi)).toEqual(Object.keys(en));
  for (const text of [...Object.values(en), ...Object.values(vi)])
    expect(text.trim()).not.toBe('');
});

const editors = [
  'notes',
  'contacts',
  'docs',
  'sheets',
  'slides',
  'whiteboards',
  'forms',
  'cms',
] as const;

test('every offline claim has a local destination in this build', () => {
  // Review each new page. A local launcher alone does not count.
  const pages: AppId[] = [
    ...editors,
    'tasks',
    'calendar',
    'habits',
    'vision',
    'track',
    'tools',
    'chat',
    'worlds',
    'lms',
    'storefront',
  ];
  expect(APP_PAGES.map(({ app }) => app).sort()).toEqual(
    pages.filter((app) => isInBuild(app)).sort()
  );
  const both = new Set<string>(['tasks', 'calendar', 'track', ...editors]);
  for (const app of APP_IDS) {
    for (const here of [true, false]) {
      const info = tileInfo(app, here);
      if (app === 'git') {
        expect(info).toBeNull();
        continue;
      }
      if (!info) throw new Error(app);
      expect(info.connection).toBe(
        ['tools', 'habits', 'vision'].includes(app)
          ? 'offline'
          : (both.has(app) && isInBuild(app)) || app === 'lumen'
            ? 'both'
            : 'online'
      );
      for (const brief of [info.en, info.vi]) {
        expect(brief.trim().length).toBeGreaterThan(0);
        if (app === 'lumen' && brief === info.vi)
          expect(brief).toBe('Trò chuyện, bản ghi và đồ thị');
        else expect(brief.length).toBeLessThanOrEqual(24);
      }
    }
  }
  for (const part of PART_IDS) {
    for (const here of [true, false]) {
      if (!isAvailable(part)) expect(tileInfo(part, here)).toBeNull();
      else expect(tileInfo(part, here)?.connection).toBe('online');
    }
  }
});

test('short descriptions find each visible tile once in either language', () => {
  for (const [language] of LANGUAGES) {
    for (const app of [...APP_IDS, ...PART_IDS]) {
      if (!isAvailable(app)) continue;
      for (const here of isAnotherHere(app) ? [true, false] : [false]) {
        const info = tileInfo(app, here);
        if (!info) throw new Error(app);
        const found = findTiles(info[language], language);
        expect(
          found.filter((row) => row.app === app && row.isHere === here)
        ).toEqual([{ app, isHere: here }]);
      }
    }
    expect(findApps('Documents', language)[0]).toBe('docs');
    expect(findApps('AI', language)).not.toContain('mira');
  }
  expect(findApps('calendar', 'vi')[0]).toBe('calendar');
  expect(findApps('qr codes', 'en')).toEqual(['tools']);
  expect(findApps('quan ly ton kho', 'vi')).toContain('inventory');
  expect(findTiles('Ask a model', 'en')).toContainEqual({
    app: 'lumen',
    isHere: false,
  });
  expect(findTiles('Chat, records and graph', 'en')).toContainEqual({
    app: 'lumen',
    isHere: false,
  });
});

test('connection hints stay the same across groups and sessions', () => {
  for (const [language, words] of LANGUAGES) {
    const own = APP_PAGES.map(({ app }) =>
      app === 'chat' ? ('lumen' as const) : app
    );
    for (const state of [
      { signedIn: false },
      { signedIn: true },
      { signedIn: true, here: true },
      { signedIn: true, offline: true },
    ]) {
      const html = draw(<AppsPage />, language, { ...state, own });
      const page = pageOf(html);
      const tiles = [...page.querySelectorAll('[data-app-tile]')];
      const icons = [...page.querySelectorAll('button[data-connection]')];
      expect(icons).toHaveLength(tiles.length);
      expect(tiles.length).toBeGreaterThan(10);
      for (const tile of tiles) {
        const icon = tile.closest('li')?.querySelector('[data-connection]');
        const mode = icon?.getAttribute('data-connection');
        const name = tile.querySelector('.font-bold')?.textContent;
        const id = tile.getAttribute('data-app-tile');
        const questions = name === nameHere('lumen', language);
        const local = ['tools', 'habits', 'vision'].includes(id ?? '');
        const both =
          questions ||
          ['tasks', 'calendar', 'track', ...editors].some((app) => app === id);
        expect(mode).toBe(local ? 'offline' : both ? 'both' : 'online');
        const hint = questions
          ? words['apps.model']
          : words[
              local ? 'apps.localOnly' : both ? 'apps.both' : 'apps.online'
            ];
        expect(hintOf(tile)).toBe(hint);
        expect(icon?.getAttribute('aria-label')).toBe(`${name} · ${hint}`);
        expect(icon?.getAttribute('tabindex')).toBe(
          tile.getAttribute('tabindex')
        );
        expect(icon?.querySelector('svg')).toBeTruthy();
        expect(tile.textContent).not.toContain(hint);
      }
    }
    const wiki = draw(<AppsPage typed="Wiki" />, language, {
      signedIn: true,
    });
    expect(hintOf(tilesOf(wiki, 'wiki')[0])).toBe(words['apps.online']);
  }
});
