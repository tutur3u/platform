import { describe, expect, it } from 'vitest';
import en from '../messages/en.json';
import vi from '../messages/vi.json';
import { format } from './i18n';

function keys(value: unknown, prefix = ''): string[] {
  if (typeof value !== 'object' || value === null) return [prefix];
  return Object.entries(value).flatMap(([key, child]) =>
    keys(child, prefix ? `${prefix}.${key}` : key)
  );
}

function leaves(value: unknown): Map<string, string> {
  const out = new Map<string, string>();
  const walk = (node: unknown, path: string) => {
    if (typeof node === 'string') out.set(path, node);
    else if (node && typeof node === 'object')
      for (const [k, v] of Object.entries(node))
        walk(v, path ? `${path}.${k}` : k);
  };
  walk(value, '');
  return out;
}

describe('message bundles', () => {
  it('have the same keys in English and Vietnamese', () => {
    expect(keys(vi).sort()).toEqual(keys(en).sort());
  });

  it('keep the same placeholders in every translation', () => {
    const viLeaves = leaves(vi);
    for (const [path, text] of leaves(en)) {
      const names = (s: string) => (s.match(/\{\w+\}/gu) ?? []).sort();
      expect(names(viLeaves.get(path) ?? ''), path).toEqual(names(text));
    }
  });

  it('has no empty strings', () => {
    for (const bundle of [en, vi])
      for (const [path, text] of leaves(bundle))
        expect(text.trim(), path).not.toBe('');
  });

  it('labels the home destination Home, never with the brand', () => {
    expect(en.nav.home).toBe('Home');
    expect(vi.nav.home).toBe('Trang chủ');
  });
});

describe('format', () => {
  it('fills placeholders and groups numbers per locale', () => {
    expect(format('en', '{count} files added', { count: 41700 })).toBe(
      '41,700 files added'
    );
    expect(format('vi', 'Đã thêm {count} tệp', { count: 41700 })).toBe(
      'Đã thêm 41.700 tệp'
    );
  });

  it('leaves unknown placeholders visible', () => {
    expect(format('en', '{missing} left', {})).toBe('{missing} left');
  });
});
