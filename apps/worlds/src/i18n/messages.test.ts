import { describe, expect, it } from 'vitest';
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
      'hub',
      'labs',
      'mind',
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
