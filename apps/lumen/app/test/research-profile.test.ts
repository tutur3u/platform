import { test, expect } from 'bun:test';
import { fieldCoverage, researchProfile, researchScope } from '../src/ui/lib/research-profile';

test('field profiles distinguish missing, repeated and zero-valued observations', () => {
  const rows = ['An', ' an ', '  ', 'Mai'].map((name, index) => ({
    id: String(index), collectionId: 'data', createdAt: 0, updatedAt: 0,
    data: { name, cost: [7, 0, 3, 5][index]!, active: false },
  }));
  const [names, costs, active] = researchProfile([
    { key: 'name', type: 'text', label: 'Name' }, { key: 'cost', type: 'number', label: 'Cost' },
    { key: 'active', type: 'boolean', label: 'Active' },
  ], rows);
  expect(names?.distinct).toBe(2);
  expect(names?.missing.map((r) => r.id)).toEqual(['2']);
  expect(names?.repeats.map((r) => r.id)).toEqual(['0', '1']);
  expect(costs?.range).toEqual({ min: 0, median: 4, max: 7 });
  expect(active?.present).toBe(4);
  expect(active?.distinct).toBe(1);
});

function observations(values: (string | number | boolean | null)[]) {
  return values.map((value, i) => ({
    id: String(i), collectionId: 'data', createdAt: 0, updatedAt: 0, data: { value },
  }));
}

test('counts only the supplied rows, preserves record identity and keeps free text out of chart labels', () => {
  const rows = observations(['É', 'other', ' E\u0301 ', 'é', ' ', null]);
  const field = { key: 'value', type: 'text', label: 'Value' } as const;
  const selected = rows.filter((_, i) => i !== 0);
  const [profile] = researchProfile([field], selected);
  expect(fieldCoverage([field], selected)).toEqual([{ field, present: 3 }]);
  expect(profile?.present).toBe(3);
  expect(profile?.distinct).toBe(2);
  expect(profile?.distribution).toHaveLength(1);
  expect(profile?.distribution[0]?.label).toBeUndefined();
  expect(profile?.distribution[0]?.rows[0]).toBe(rows[2]!);
  expect(profile?.repeats.map((r) => r.id)).toEqual(['2', '3']);
  expect(profile?.missing.map((r) => r.id)).toEqual(['4', '5']);
});

test('choice labels keep their exact identities and boolean false has a bar', () => {
  const field = { key: 'value', label: 'Value' };
  const [choices] = researchProfile([{ ...field, type: 'choice', options: ['A', 'a'] }], observations(['A', 'a', 'a', null]));
  expect(choices?.distribution.map((g) => [g.label, g.rows.length])).toEqual([['a', 2], ['A', 1]]);
  const [flags] = researchProfile([{ ...field, type: 'boolean' }], observations([false, true, false]));
  expect(flags?.distribution.map((g) => [g.label, g.rows.length])).toEqual([[false, 2], [true, 1]]);
});

test('relation groups compare sets of case-sensitive record IDs without showing them', () => {
  const [links] = researchProfile([{ key: 'value', label: 'Links', type: 'relation' }], observations(['a,b', 'A,b', 'b,a']));
  expect(links?.distinct).toBe(2);
  expect(links?.distribution[0]?.label).toBeUndefined();
  expect(links?.repeats.map((r) => r.id)).toEqual(['0', '2']);
});

test('summaries handle empty scopes, non-finite values and extreme medians', () => {
  const field = { key: 'value', label: 'Value', type: 'number' } as const;
  expect(researchProfile([field], [])[0]?.range).toBeUndefined();
  const rows = observations([null, NaN, Infinity, -3, 0, 1]);
  expect(fieldCoverage([field], rows)[0]?.present).toBe(3);
  expect(researchProfile([field], rows)[0]?.range).toEqual({ min: -3, median: 0, max: 1 });
  const large = Number.MAX_VALUE;
  expect(researchProfile([field], observations([large, large]))[0]?.range?.median).toBe(large);
});

test('chat uses exact scoped IDs only and refuses empty or oversized scopes', () => {
  const rows = observations(Array.from({ length: 201 }, (_, i) => i));
  expect(researchScope([])).toBeUndefined();
  expect(researchScope(rows)).toBeUndefined();
  expect(researchScope(rows.slice(1))?.ids).toHaveLength(200);
  expect(researchScope(rows.slice(3, 5))).toEqual({ kind: 'records', ids: ['3', '4'] });
});
