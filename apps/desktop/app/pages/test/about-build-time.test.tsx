import { afterEach, expect, setSystemTime, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import type { AppFacts } from '../../src/shared/settings';
import { AppCard } from '../src/ui/app/settings/about';
import { BuildTime, builtAgo } from '../src/ui/app/settings/build-time';
import { Installed, NewHere, Updates } from '../src/ui/app/settings/updates';
import { I18nProvider } from '../src/ui/i18n';
import { en as appEn, vi as appVi } from '../src/ui/app/texts/frame';
import { drawNews } from './news-drawn';

const BUILT = Date.parse('2026-12-29T13:00:00Z');
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const body = (html: string) =>
  parseHTML(`<!doctype html><html><body>${html}</body></html>`).document.body;
const updates: AppFacts['updates'] = {
  update: null,
  channels: {
    current: 'canary',
    choices: ['stable', 'nightly'],
    ready: [],
    canOpen: false,
    opening: null,
  },
};
const facts: AppFacts = {
  name: 'Tuturuuu (Canary)',
  version: '1.0.1',
  channel: 'canary',
  build: 27,
  time: '2026-12-29T13:00:00Z',
  commit: null,
  system: null,
  runtime: { electron: null, chrome: null, chromium: null, node: null, v8: null },
  updates,
  isFolded: false,
  hasLumen: false,
  hasEngine: false,
  models: false,
  signedIn: null,
  isHere: true,
  apps: [],
};
afterEach(() => setSystemTime());

test('the age of a build in both languages, and none from the future', () => {
  const at = (passed: number, language: string) =>
    builtAgo(BUILT, language, BUILT + passed);
  expect(at(10 * HOUR + 59 * MINUTE, 'en')).toBe('10 hours ago');
  expect(at(10 * HOUR, 'vi')).toBe('10 giờ trước');
  expect(at(5 * MINUTE, 'en')).toBe('5 minutes ago');
  expect(at(5 * MINUTE, 'vi')).toBe('5 phút trước');
  expect(at(0, 'en')).toBe('now');
  expect(at(23 * HOUR + 59 * MINUTE, 'en')).toBe('23 hours ago');
  expect(at(5 * 24 * HOUR, 'en')).toBe('5 days ago');
  expect(at(5 * 24 * HOUR, 'vi')).toBe('5 ngày trước');
  expect(at(-1, 'en')).toBeNull();
  expect(at(Number.NaN, 'en')).toBeNull();
});

test('About shows the age and the exact local time', () => {
  for (const [language, ago] of [
    ['en', '10 hours ago'],
    ['vi', '10 giờ trước'],
  ] as const) {
    setSystemTime(BUILT + 10 * HOUR);
    const time = body(drawNews(<AppCard facts={facts} />, language)).querySelector(
      'time'
    );
    expect(time?.getAttribute('dateTime')).toBe('2026-12-29T13:00:00.000Z');
    const [first, second] = [...(time?.querySelectorAll('span') ?? [])];
    expect(first?.textContent).toBe(ago);
    expect(second?.textContent).toMatch(/2026.*\d\d:\d\d$/);
    expect(second?.className).toContain('text-xs');
    expect(time?.getAttribute('title')).toContain('2026');
    // The clock of the computer is behind the build.
    setSystemTime(BUILT - HOUR);
    const wrong = body(drawNews(<AppCard facts={facts} />, language));
    expect(wrong.querySelectorAll('time span')).toHaveLength(1);
    expect(wrong.querySelector('time')?.textContent).toMatch(/2026/);
  }
  const none = body(drawNews(<AppCard facts={{ ...facts, time: null }} />));
  expect(none.querySelector('time')).toBeNull();
  expect(none.textContent).toContain('Unavailable');
});

test('the age goes on while the page is open', async () => {
  const { window, document } = parseHTML(
    '<!doctype html><html><body><div id="root"></div></body></html>'
  );
  const pretend = {
    window,
    document,
    navigator: { language: 'en', userAgent: '' },
    localStorage: { getItem: () => null, setItem() {} },
    HTMLElement: window.HTMLElement,
    Element: window.Element,
    Node: window.Node,
    HTMLIFrameElement: window.HTMLIFrameElement ?? class {},
  };
  const before = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries(pretend)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  const real = globalThis.setInterval;
  const ticks: (() => void)[] = [];
  globalThis.setInterval = ((run: () => void, ms: number) => {
    if (ms !== MINUTE) return real(run, ms);
    ticks.push(run);
    return real(() => {}, 1_000_000);
  }) as typeof setInterval;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 40));
  const { createRoot } = await import('react-dom/client');
  const root = createRoot(document.getElementById('root') as never);
  try {
    setSystemTime(BUILT + 58 * MINUTE);
    root.render(
      <I18nProvider>
        <BuildTime at={BUILT} />
      </I18nProvider>
    );
    await settle();
    expect(document.querySelector('time')?.textContent).toContain('58 minutes');
    expect(ticks).toHaveLength(1);
    setSystemTime(BUILT + 61 * MINUTE);
    ticks[0]?.();
    await settle();
    expect(document.querySelector('time')?.textContent).toContain('1 hour ago');
  } finally {
    root.unmount();
    await settle();
    globalThis.setInterval = real;
    for (const [name, own] of before)
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
  }
});

test('an app without an updater says how its versions come', () => {
  const said = (current: 'dev' | 'canary', name: string, language: string) => {
    const channels = { ...updates.channels, current };
    const part = <Updates updates={{ update: null, channels }} name={name} />;
    return body(drawNews(part, language)).textContent;
  };
  const dev = (language: string) => said('dev', 'Tuturuuu (Dev)', language);
  expect(dev('en')).toContain('We install new versions of this app');
  expect(dev('en')).toContain('Tuturuuu (Dev) can’t look for updates');
  expect(dev('vi')).toContain('Chúng tôi cài phiên bản mới');
  for (const [language, words] of [
    ['en', appEn],
    ['vi', appVi],
  ] as const) {
    const other = said('canary', facts.name, language);
    expect(other).toContain(words['appAbout.updatesByHand']);
    expect(other).not.toContain(words['appAbout.updatesByUs']);
  }
});

test('Updates names the build here and leaves out what is unknown', () => {
  const said = (more: Partial<AppFacts>, language: string) =>
    body(drawNews(<Installed facts={{ ...facts, ...more }} />, language))
      .textContent;
  expect(said({}, 'en')).toContain('Tuturuuu (Canary) 1.0.1');
  expect(said({}, 'en')).toMatch(/Build 27 · Made .*2026/);
  expect(said({}, 'vi')).toMatch(/Bản dựng 27 · Tạo lúc .*2026/);
  expect(said({ build: null }, 'en')).not.toContain('Build');
  expect(said({ time: null }, 'en')).not.toContain('Made');
  expect(said({ version: null }, 'en')).not.toContain('null');
});

test('Updates counts the changes of this build and leads to What’s new, without repeating them', () => {
  const changes = Array.from({ length: 7 }, (_, at) => ({
    id: `change-${at}`,
    about: at === 0 ? ('tuturuuu' as const) : ('habits' as const),
    kind: 'new' as const,
    text: { en: `**English ${at}**`, vi: `Tiếng Việt ${at}` },
  }));
  const build = { version: '1.0.1', number: 27, at: facts.time ?? '', changes };
  for (const [language, count, link_] of [
    ['en', 'Changes in this version: 7', 'What’s new'],
    ['vi', 'Thay đổi trong phiên bản này: 7', 'Có gì mới'],
  ] as const) {
    const part = <NewHere build={build} running={27} />;
    const page = body(drawNews(part, language));
    expect(page.textContent).toContain(count);
    expect(page.textContent).not.toContain('English 0');
    expect(page.textContent).not.toContain('Tiếng Việt 0');
    const link = page.querySelector('a');
    expect(link?.getAttribute('href')).toBe('#/settings/whats-new');
    expect(link?.textContent).toBe(link_);
  }
  const empty = { ...build, changes: [] };
  for (const [none, running] of [
    [undefined, 27],
    [empty, 27],
    // Another build, and one that doesn't know its own number.
    [build, 28],
    [build, null],
    [{ ...build, number: null }, null],
  ] as const) {
    const page = drawNews(<NewHere build={none} running={running} />);
    expect(body(page).textContent).toBe('');
  }
});
