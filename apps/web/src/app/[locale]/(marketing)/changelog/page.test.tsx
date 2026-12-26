import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import vietnamese from '../../../../../messages/vi.json';
import type { ProductReleaseList } from './components/product-releases';

const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'vi',
  answer: {} as { data: unknown[] | null; error: unknown },
  list: {
    desktop: null as unknown,
    lumen: [] as unknown[],
    mac: [] as unknown[],
  },
  liveMac: null as { version: string; publishedAt?: string } | Error | null,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/seo/marketing-metadata', () => ({
  createLocalizedMarketingMetadata: () => async () => ({}),
}));
vi.mock('@/data/product-releases.json', () => ({ default: state.list }));
vi.mock('../download/new-desktop.server', () => ({
  getNewDesktop: async (system: string) => {
    if (state.liveMac instanceof Error) throw state.liveMac;
    return system === 'macos' ? state.liveMac : null;
  },
}));
vi.mock('@tuturuuu/supabase/next/server', () => ({
  createClient: async () => {
    const query = {
      from: () => query,
      select: () => query,
      eq: () => query,
      not: () => query,
      order: async () => state.answer,
    };
    return query;
  },
}));
vi.mock('next-intl/server', async () => {
  const { createTranslator } = await import('next-intl');
  return {
    getLocale: async () => state.locale,
    getTranslations: async (namespace: 'changelog-page') =>
      createTranslator({
        locale: state.locale,
        messages: state.locale === 'vi' ? vietnamese : en,
        namespace,
      }),
  };
});

import ChangelogPage from './page';

const lumen = {
  version: '0.6.1',
  publishedAt: '2026-12-23T21:30:50Z',
  notes: {
    en: ['One', 'Two', 'Three', 'Four', 'Five', 'Six'],
    vi: ['Một', 'Hai', 'Ba', 'Bốn', 'Năm', 'Sáu'],
  },
};
const desktop = { version: '0.27.59', publishedAt: '2026-12-15T22:26:15Z' };
const macText = (language: string) => ({
  intro: `Intro ${language}`,
  notes: [`Tasks ${language}`, `Calendar ${language}`],
  sections: [{ title: `Copy ${language}`, items: [`Keys ${language}`] }],
  beforeInstall: [`Sign-in ${language}`, `Replaces ${language}`],
  runsOn: `Apple silicon ${language}`,
});
const mac = {
  version: '1.0.0',
  publishedAt: '2026-12-25T13:00:00Z',
  text: { en: macText('en'), vi: macText('vi') },
};
const entry = {
  id: '1',
  title: 'A written update',
  slug: 'a-written-update',
  summary: 'Summary',
  category: 'feature',
  version: null,
  cover_image_url: null,
  published_at: '2026-12-20T00:00:00Z',
};

const copyOf = (locale: 'en' | 'vi') =>
  (locale === 'vi' ? vietnamese : en)['changelog-page'];

async function open(locale: 'en' | 'vi', app?: string | string[]) {
  state.locale = locale;
  // React writes an apostrophe as an entity; the messages hold the character.
  const html = renderToStaticMarkup(
    await ChangelogPage({ searchParams: Promise.resolve({ app }) })
  ).replaceAll('&#x27;', "'");
  return { html, copy: copyOf(locale) };
}

beforeEach(() => {
  state.answer = { data: [], error: null };
  state.list.desktop = desktop;
  state.list.lumen = [lumen];
  state.list.mac = [];
  state.liveMac = null;
});

describe.each(['en', 'vi'] as const)('changelog in %s', (locale) => {
  it('shows product versions while no update is written', async () => {
    const { html, copy } = await open(locale);
    expect(html).toContain(copy.releases_title);
    expect(html.indexOf('0.6.1')).toBeLessThan(html.indexOf('0.27.59'));
    for (const note of lumen.notes[locale]) expect(html).toContain(note);
    for (const note of lumen.notes[locale === 'en' ? 'vi' : 'en'])
      expect(html).not.toContain(`>${note}<`);
    expect(html).toContain(copy.desktop_summary);
    expect(html).toContain('href="/download#lumen-title"');
    expect(html).toContain('href="#releases"');
    expect(html).not.toContain('github.com/tutur3u/platform/releases');
  });

  it('shows the new Mac app with what to know before installing', async () => {
    const newerMac = {
      ...mac,
      version: '1.1.0',
      publishedAt: '2027-01-05T10:00:00Z',
    };
    state.list.mac = [newerMac, mac];
    // The app it replaces stays below every Mac version, also when newer.
    state.list.desktop = { ...desktop, publishedAt: '2027-01-06T00:00:00Z' };
    const other = locale === 'en' ? 'vi' : 'en';
    for (const app of [undefined, 'tuturuuu']) {
      const { html, copy } = await open(locale, app);
      const { intro, notes, sections, beforeInstall, runsOn } =
        mac.text[locale];
      const parts = [
        `>${copy.mac_name}</h3>`,
        '>1.1.0<',
        intro,
        ...notes,
        ...sections.flatMap(({ title, items }) => [`>${title}</h4>`, ...items]),
        `>${copy.before_install}</h4>`,
        ...beforeInstall,
        `>${copy.runs_on}</span> ${runsOn}`,
        '>1.0.0<',
        `>${copy.desktop_name}</h3>`,
        copy.desktop_summary_previous,
      ].map((part) => html.indexOf(part));
      expect(parts).not.toContain(-1);
      expect(parts).toEqual([...parts].sort((a, b) => a - b));
      expect(html).not.toContain(copy.desktop_summary);
      expect(html).not.toContain(mac.text[other].intro);
    }
    expect((await open(locale, 'lumen')).html).not.toContain('1.0.0');
  });

  it('hides an undated Mac app until latest.json names it', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.list.mac = [{ ...mac, version: '1.1.0', publishedAt: null }];
    for (const live of [
      null,
      { version: '1.0.0', publishedAt: '2026-12-25T13:00:00Z' },
      { version: '1.1.0' },
      new Error('offline'),
    ]) {
      state.liveMac = live;
      const { html, copy } = await open(locale);
      expect(html).not.toContain(copy.mac_name);
      expect(html).not.toContain('>1.1.0<');
      expect(html).not.toContain(mac.text[locale].intro);
      expect(html).toContain(copy.desktop_summary);
    }
    expect(report).toHaveBeenCalledOnce();
    report.mockRestore();

    state.liveMac = { version: '1.1.0', publishedAt: '2027-01-05T10:00:00Z' };
    const { html, copy } = await open(locale);
    expect(html).toContain(copy.mac_name);
    expect(html).toContain('>1.1.0<');
    expect(html).toContain(mac.text[locale].intro);
    expect(html).toContain('dateTime="2027-01-05T10:00:00Z"');
    expect(html).toContain(copy.desktop_summary_previous);
  });

  it('shows the shipped 1.0.0 above the app it replaces', async () => {
    type Shipped = { default: ProductReleaseList };
    const { default: shipped } = await vi.importActual<Shipped>(
      '@/data/product-releases.json'
    );
    const mac100 = shipped.mac.find(({ version }) => version === '1.0.0');
    expect(mac100).toBeDefined();
    expect(shipped.desktop).not.toBeNull();
    if (!mac100 || !shipped.desktop) return;
    state.list.desktop = shipped.desktop;
    state.list.lumen = shipped.lumen;
    state.list.mac = shipped.mac;

    // Its own date counts, also while latest.json cannot be read.
    const { html } = await open(locale);
    const { intro, notes, beforeInstall, runsOn } = mac100.text[locale];
    const order = [
      '>1.0.0<',
      intro,
      ...notes,
      ...beforeInstall,
      runsOn,
      `>${shipped.desktop.version}<`,
    ].map((part) => html.indexOf(part));
    expect(order).not.toContain(-1);
    expect(order).toEqual([...order].sort((a, b) => a - b));
    expect(html).toContain(`dateTime="${mac100.publishedAt}"`);
    const articles = html.split('<article');
    expect(articles.at(-1)).toContain(`>${shipped.desktop.version}<`);
  });

  it('links to the full notes of Lumen from 0.6.5 on', async () => {
    state.list.lumen = ['0.10.0', '0.6.5', '0.6.2', '0.6.1'].map((version) => ({
      ...lumen,
      version,
    }));
    const { html, copy } = await open(locale);
    expect(html.split(`>${copy.full_notes}<`)).toHaveLength(3);
    expect(
      html.match(/github\.com\/tutur3u\/platform\/releases[^"]*/gu)
    ).toEqual([
      'github.com/tutur3u/platform/releases/tag/lumen-v0.10.0',
      'github.com/tutur3u/platform/releases/tag/lumen-v0.6.5',
    ]);
  });

  it('puts written updates above the versions', async () => {
    state.answer = { data: [entry], error: null };
    const { html, copy } = await open(locale);
    expect(html).toContain('/changelog/a-written-update');
    expect(html.indexOf(entry.title)).toBeLessThan(
      html.indexOf(copy.releases_title)
    );
  });

  it('shows one app when the address names it', async () => {
    state.answer = { data: [entry], error: null };
    const all = await open(locale);
    expect(all.html).toContain(copyOf(locale).all_apps);
    expect(all.html).toContain('href="?app=tuturuuu"');
    const only = await open(locale, 'lumen');
    expect(only.html).toMatch(/aria-current="page"[^>]*href="\?app=lumen"/u);
    expect(only.html).toContain('0.6.1');
    expect(only.html).not.toContain('0.27.59');
    expect(only.html).not.toContain(entry.title);
    const platform = await open(locale, 'tuturuuu');
    expect(platform.html).toContain('0.27.59');
    expect(platform.html).toContain(entry.title);
    expect(platform.html).not.toContain('0.6.1');
  });

  it('shows everything for an app it does not know', async () => {
    for (const app of ['tasks', '', ['lumen', 'tuturuuu']]) {
      const { html } = await open(locale, app);
      expect(html).toContain('0.6.1');
      expect(html).toContain('0.27.59');
    }
  });

  it('offers no choice between apps when only one has releases', async () => {
    state.list.desktop = null;
    expect((await open(locale)).html).not.toContain('?app=');
  });

  it('leaves out every part without content', async () => {
    const report = vi.spyOn(console, 'error').mockImplementation(() => {});
    state.list.desktop = null;
    state.list.lumen = [];
    for (const answer of [
      { data: [], error: null },
      { data: null, error: { message: 'private diagnostic' } },
    ]) {
      state.answer = answer;
      const { html, copy } = await open(locale);
      expect(html).toContain(copy.hero_title);
      expect(html).not.toContain(copy.latest_release);
      expect(html).not.toContain(copy.releases_title);
      expect(html).not.toContain('#releases');
      expect(html).not.toContain('private diagnostic');
    }
    expect(report).toHaveBeenCalledOnce();
    report.mockRestore();
  });
});
