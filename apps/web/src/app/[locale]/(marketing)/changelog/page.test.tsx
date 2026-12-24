import { renderToStaticMarkup } from 'react-dom/server';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import en from '../../../../../messages/en.json';
import vietnamese from '../../../../../messages/vi.json';

const state = vi.hoisted(() => ({
  locale: 'en' as 'en' | 'vi',
  answer: {} as { data: unknown[] | null; error: unknown },
  list: { desktop: null as unknown, lumen: [] as unknown[] },
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/seo/marketing-metadata', () => ({
  createLocalizedMarketingMetadata: () => async () => ({}),
}));
vi.mock('@/data/product-releases.json', () => ({ default: state.list }));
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
