import { describe, expect, it } from 'vitest';
import { labsCopy, resolveLabsCopy } from '../components/labs/surface-copy.ts';
import { mindCopy, resolveMindCopy } from '../components/mind/surface-copy.ts';
import {
  resolveStudioCopy,
  studioCopy,
} from '../components/studio/surface-copy.ts';
import {
  createWorldsTranslator,
  flattenWorldsMessages,
  getWorldsMessages,
  resolveWorldsLocale,
  WORLDS_LOCALES,
} from './messages.ts';

const flat = Object.fromEntries(
  WORLDS_LOCALES.map((locale) => [
    locale,
    flattenWorldsMessages(getWorldsMessages(locale)),
  ])
) as Record<(typeof WORLDS_LOCALES)[number], Record<string, unknown>>;

describe('Worlds message bundles', () => {
  it('has identical key sets in English and Vietnamese', () => {
    expect(Object.keys(flat.vi).sort()).toEqual(Object.keys(flat.en).sort());
  });

  it('has no empty or non-string values', () => {
    for (const locale of WORLDS_LOCALES) {
      for (const [key, value] of Object.entries(flat[locale])) {
        expect(typeof value, `${locale}:${key}`).toBe('string');
        expect((value as string).trim(), `${locale}:${key}`).not.toBe('');
      }
    }
  });

  it('keeps the same interpolation parameters in both languages', () => {
    const params = (text: unknown) =>
      [...String(text).matchAll(/\{(\w+)\}/g)].map((match) => match[1]).sort();
    for (const key of Object.keys(flat.en)) {
      expect(params(flat.vi[key]), key).toEqual(params(flat.en[key]));
    }
  });

  it('covers every Worlds surface namespace with placeholders', () => {
    expect(Object.keys(getWorldsMessages('en')).sort()).toEqual([
      'common',
      'explore',
      'featured',
      'hub',
      'labs',
      'mind',
      'share-with-workspace',
      'shell',
      'studio',
    ]);
    for (const surface of ['labs', 'mind', 'studio']) {
      expect(flat.en[`${surface}.search_placeholder`]).toBeTypeOf('string');
      expect(flat.en[`${surface}.prompt_placeholder`]).toBeTypeOf('string');
    }
    expect(flat.vi['shell.search_placeholder']).toBeTypeOf('string');
    expect(flat.vi['explore.booth_search_placeholder']).toBeTypeOf('string');
  });
});

describe('createWorldsTranslator', () => {
  it('translates and interpolates parameters', () => {
    const t = createWorldsTranslator('vi');
    expect(t('explore.booth', { number: 12 })).toBe('Gian 12');
    expect(t('explore.booth_matches', { count: 2, total: 55 })).toBe(
      '2/55 gian phù hợp'
    );
    expect(createWorldsTranslator('en')('shell.tabs.labs')).toBe('Labs');
  });

  it('falls back to English for unknown locales', () => {
    expect(resolveWorldsLocale('fr')).toBe('en');
    expect(resolveWorldsLocale('vi')).toBe('vi');
  });
});

describe('surface copy backed by the message bundles', () => {
  const surfaces = [
    ['mind', resolveMindCopy, mindCopy],
    ['labs', resolveLabsCopy, labsCopy],
    ['studio', resolveStudioCopy, studioCopy],
  ] as const;

  it.each(surfaces)('%s.surface keeps EN and VI key parity', (surface) => {
    const keys = (locale: (typeof WORLDS_LOCALES)[number]) =>
      Object.keys(flat[locale])
        .filter((key) => key.startsWith(`${surface}.surface.`))
        .sort();
    expect(keys('en').length).toBeGreaterThan(0);
    expect(keys('vi')).toEqual(keys('en'));
  });

  it.each(surfaces)(
    '%s copy resolves the bundle values and honors overrides',
    (surface, resolve, table) => {
      for (const locale of WORLDS_LOCALES) {
        const bundle = getWorldsMessages(locale)[surface].surface;
        expect(resolve(locale)).toEqual(bundle);
        expect(table[locale]).toEqual(bundle);
        const [firstKey] = Object.keys(bundle);
        expect(
          (resolve as (l: typeof locale, o: object) => Record<string, string>)(
            locale,
            { [firstKey as string]: 'Override' }
          )[firstKey as string]
        ).toBe('Override');
      }
    }
  );

  it('localizes every surface placeholder in both languages', () => {
    for (const [surface] of surfaces) {
      const keys = Object.keys(getWorldsMessages('en')[surface].surface).filter(
        (key) => key.endsWith('Placeholder')
      );
      expect(keys.length, surface).toBeGreaterThan(0);
      for (const key of keys) {
        const path = `${surface}.surface.${key}`;
        expect(String(flat.en[path]).trim(), path).not.toBe('');
        expect(String(flat.vi[path]).trim(), path).not.toBe('');
      }
    }
    expect(flat.vi['mind.surface.searchPlaceholder']).not.toBe(
      flat.en['mind.surface.searchPlaceholder']
    );
  });
});
