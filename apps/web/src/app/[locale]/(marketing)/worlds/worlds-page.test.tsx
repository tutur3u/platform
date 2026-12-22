import { edufestHall } from '@tuturuuu/worlds/edufest-hall';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import enMessages from '../../../../../messages/en.json';
import viMessages from '../../../../../messages/vi.json';
import WorldsPage from './page';
import { WorldsHallSchematic } from './worlds-hall-schematic';

type Values = Record<string, string | number>;

function lookup(path: string): string {
  const value = path
    .split('.')
    .reduce<unknown>(
      (node, key) => (node as Record<string, unknown> | undefined)?.[key],
      enMessages
    );
  if (typeof value !== 'string') throw new Error(`Missing message ${path}`);
  return value;
}

function translator(namespace: string) {
  return (key: string, values?: Values) =>
    lookup(`${namespace}.${key}`).replace(/\{(\w+)\}/gu, (_, name: string) =>
      String(values?.[name] ?? `{${name}}`)
    );
}

const page = vi.hoisted(() => ({ locale: 'en' }));
vi.mock('next-intl', () => ({ useTranslations: translator }));
vi.mock('next-intl/server', () => ({
  getLocale: async () => page.locale,
  getTranslations: async (namespace: string) => translator(namespace),
}));

async function renderPage() {
  return renderToStaticMarkup(await WorldsPage());
}

function useProductionMounts(mounts: string) {
  vi.stubEnv('NODE_ENV', 'production');
  vi.stubEnv('NEXT_PUBLIC_TUTURUUU_ACTIVE_APP_MOUNTS', mounts);
  vi.stubEnv('WORLDS_CONSOLIDATION_URL', '');
  vi.stubEnv('NEXT_PUBLIC_WORLDS_APP_URL', '');
}

beforeEach(() => {
  page.locale = 'en';
  useProductionMounts('');
});
afterEach(() => vi.unstubAllEnvs());

describe('Worlds marketing page', () => {
  it('presents the four consolidated sections', async () => {
    const html = await renderPage();
    for (const id of ['explore', 'mind', 'labs', 'studio']) {
      expect(html).toContain(`data-pillar="${id}"`);
      expect(html).toContain(lookup(`worlds_marketing.${id}.name`));
    }
    expect(html).toContain(lookup('worlds_marketing.title'));
  });

  // Nothing publishes a world, and no host answers on worlds.tuturuuu.com.
  it('promises no publishing and no world address', async () => {
    const copy = [enMessages, viMessages].map((messages) =>
      JSON.stringify(messages.worlds_marketing)
    );
    for (const text of [await renderPage(), ...copy])
      expect(text).not.toMatch(
        /worlds\.tuturuuu\.com|publish|domain|xuất bản|tên miền/iu
      );
  });

  it('offers no link while Worlds is not mounted', async () => {
    const html = await renderPage();
    expect(html).not.toContain('href=');
    expect(html).not.toContain(lookup('worlds_marketing.explore.open'));
  });

  it.each(['en', 'vi'])(
    'links every %s section on the shared origin once Worlds is mounted',
    async (locale) => {
      page.locale = locale;
      useProductionMounts('worlds');
      const html = await renderPage();
      for (const path of ['explore', 'mind', 'labs', 'studio']) {
        expect(html).toContain(
          `href="https://tuturuuu.com/worlds/${path}?lang=${locale}"`
        );
      }
      expect(html).not.toContain('worlds.tuturuuu.com/?');
    }
  );
});

describe('Worlds hall schematic', () => {
  it('draws every booth and the stage from the shared hall geometry', () => {
    const html = renderToStaticMarkup(<WorldsHallSchematic />);
    const booths = edufestHall.objects.filter((o) => o.kind === 'booth');
    expect(booths).toHaveLength(55);
    expect(html.match(/data-booth="/gu)).toHaveLength(55);
    for (const booth of booths) {
      expect(html).toContain(`data-booth="${booth.id}"`);
    }
    expect(html).toContain('data-stage="stage"');
    expect(html).toContain(
      'aria-label="EduFest B10 hall plan with 55 booths and a stage"'
    );
  });

  it('turns booths facing 90 degrees so their footprint matches the room', () => {
    const html = renderToStaticMarkup(<WorldsHallSchematic />);
    const sideways = edufestHall.objects.find((o) => o.id === 'b55');
    expect(sideways?.heading).toBe(90);
    // b55 is 2.8 m wide and 1.8 m deep; at heading 90 it spans 1.8 m east-west.
    expect(html).toMatch(
      /data-booth="b55"><rect x="18\.45" y="26\.6" width="1\.8" height="2\.8"/u
    );
  });
});
