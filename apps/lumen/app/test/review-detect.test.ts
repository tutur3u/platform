import { describe, expect, test } from 'bun:test';
import { detect, LIMITS } from '../src/review/detect';
import type { Finding, Input, Source } from '../src/review/types';

function source(id: string, title: string, fields: Record<string, string> = {}, extra: Partial<Source> = {}): Source {
  return { id, title, collectionId: 'c1', revision: 1, synthetic: false, fields, ...extra };
}

function review(records: Source[], rest: Partial<Omit<Input, 'records'>> = {}): Finding[] {
  return detect({ records, links: [], removed: [], ...rest });
}

const kind = (findings: Finding[], wanted: Finding['kind']) => findings.filter((finding) => finding.kind === wanted);

const mentioner = () => source('a', 'Orion launch plan', { body: 'Ask Marta Kowalczyk about the vendor contract.' });
const person = () => source('b', 'Marta Kowalczyk', { about: 'Vendor lead' }, { collectionId: 'people' });

describe('title mentions', () => {
  test('a unique multiword title named in a body is a strong connect from the mentioning record', () => {
    const [found, ...rest] = kind(review([person(), mentioner()]), 'connect');
    expect(rest).toEqual([]);
    expect(found?.left.id).toBe('a');
    expect(found?.right?.id).toBe('b');
    expect(found?.strong).toBe(true);
    expect(found?.evidence).toContainEqual({ kind: 'mention', value: 'left-names-right' });
    expect(found?.evidence).toContainEqual({ kind: 'title', value: 'unique-multiword' });
  });

  test('an ambiguous title is never a quick apply', () => {
    const twin = source('c', 'Marta Kowalczyk', {}, { collectionId: 'archive' });
    const found = review([person(), mentioner(), twin]);
    expect(found.some((finding) => finding.strong)).toBe(false);
    expect(kind(found, 'connect')).toEqual([]);
  });

  test('a single-word title is not a distinctive mention', () => {
    const found = review([source('a', 'Plan', { body: 'We should call Orion tomorrow' }), source('b', 'Orion', { about: 'Customer' })]);
    expect(kind(found, 'connect')).toEqual([]);
  });

  test('accents and case are folded for English and Vietnamese', () => {
    const found = review([
      source('a', 'Hop dong', { body: 'Liên hệ Nguyễn Văn Hưng về hợp đồng mới' }),
      source('b', 'nguyen van hung', {}, { collectionId: 'people' }),
    ]);
    const [connect] = kind(found, 'connect');
    expect(connect?.left.id).toBe('a');
    expect(connect?.right?.id).toBe('b');
    expect(connect?.strong).toBe(true);
  });

  test('connected and removed pairs are skipped in either direction', () => {
    const records = [mentioner(), person()];
    expect(kind(review(records, { links: [{ source: 'b', target: 'a' }] }), 'connect')).toEqual([]);
    expect(kind(review(records, { links: [{ source: 'a', target: 'b' }] }), 'connect')).toEqual([]);
    expect(kind(review(records, { removed: [{ source: 'b', target: 'a' }] }), 'connect')).toEqual([]);
    expect(kind(review(records), 'connect')).toHaveLength(1);
  });

  test('synthetic and real records are never mixed', () => {
    const mixed = review([mentioner(), { ...person(), synthetic: true }]);
    expect(kind(mixed, 'connect')).toEqual([]);
    const both = review([{ ...mentioner(), synthetic: true }, { ...person(), synthetic: true }]);
    expect(kind(both, 'connect')).toHaveLength(1);
  });
});

describe('shared evidence', () => {
  test('an email held by exactly two records is strong and never echoed', () => {
    const found = review([
      source('p1', 'Dana Whitfield', { contact: 'dana@acme-labs.io', note: 'secret-token-xyz' }, { collectionId: 'people' }),
      source('p2', 'Invoice 2291', { notes: 'Send to Dana@Acme-Labs.io' }, { collectionId: 'billing' }),
    ]);
    const [connect] = kind(found, 'connect');
    expect(connect?.strong).toBe(true);
    expect(connect?.evidence).toContainEqual({ kind: 'shared', value: 'email' });
    const text = JSON.stringify(found);
    expect(text).not.toContain('acme-labs.io');
    expect(text).not.toContain('secret-token-xyz');
  });

  test('an email held by three records is corroboration, not a quick apply', () => {
    const found = review([
      source('p1', 'Dana Whitfield', { contact: 'dana@acme-labs.io' }),
      source('p2', 'Invoice 2291', { notes: 'dana@acme-labs.io' }, { collectionId: 'billing' }),
      source('p3', 'Lunch plan', { notes: 'dana@acme-labs.io' }, { collectionId: 'events' }),
    ]);
    expect(kind(found, 'connect').length).toBeGreaterThan(0);
    expect(found.some((finding) => finding.strong)).toBe(false);
  });

  test('role mailboxes are not identities', () => {
    const found = review([
      source('p1', 'Dana Whitfield', { contact: 'info@acme-labs.io' }),
      source('p2', 'Invoice 2291', { notes: 'info@acme-labs.io' }, { collectionId: 'billing' }),
    ]);
    expect(found.some((finding) => finding.strong)).toBe(false);
    expect(found.some((finding) => finding.evidence.some((fact) => fact.value === 'email'))).toBe(false);
  });

  test('a rare shared phrase connects without a quick apply', () => {
    const found = review([
      source('a', 'Wind farm log', { body: 'Notes on zephyr turbine calibration schedule' }),
      source('b', 'Maintenance manual', { body: 'Follow the zephyr turbine calibration steps' }, { collectionId: 'docs' }),
    ]);
    const [connect] = kind(found, 'connect');
    expect(connect?.strong).toBe(false);
    expect(connect?.evidence.some((fact) => fact.kind === 'shared' && fact.value.startsWith('phrases:'))).toBe(true);
    expect(JSON.stringify(found)).not.toContain('zephyr');
  });

  test('dates and generic filler do not connect records', () => {
    const body = 'Meeting notes from Monday 12 March 2026: todo list';
    const found = review([source('a', 'Alpha', { body }), source('b', 'Bravo', { body })]);
    expect(kind(found, 'connect')).toEqual([]);
  });

  test('a common phrase is not distinctive', () => {
    const records = Array.from({ length: 20 }, (_, index) => source(`r${index}`, `Entry${index}`, { body: 'quarterly harvest forecast' }));
    expect(kind(review(records), 'connect')).toEqual([]);
  });

  test('common neighbours corroborate a weaker shared phrase', () => {
    const records = [
      source('a', 'Alpha', { body: 'rotor alignment' }),
      source('b', 'Bravo', { body: 'rotor alignment' }, { collectionId: 'docs' }),
      source('hub', 'Hub', { body: 'unrelated text here' }),
    ];
    const links = [
      { source: 'a', target: 'hub' },
      { source: 'b', target: 'hub' },
    ];
    expect(kind(review(records), 'connect')).toEqual([]);
    const [connect] = kind(review(records, { links }), 'connect');
    expect(connect?.evidence).toContainEqual({ kind: 'neighbor', value: 'common:1' });
  });
});

describe('duplicates and gaps', () => {
  test('identical titles in one collection are consolidation candidates', () => {
    const found = review([
      source('a', 'Quarterly Budget', { body: 'north region spend' }),
      source('b', 'quarterly budget', { body: 'North region spend' }),
      source('c', 'Quarterly Budget', { body: 'another' }, { collectionId: 'other' }),
    ]);
    const [duplicate, ...rest] = kind(found, 'duplicate');
    expect(rest).toEqual([]);
    expect(duplicate?.strong).toBe(false);
    expect(duplicate?.evidence).toContainEqual({ kind: 'duplicate', value: 'same-title' });
    expect(duplicate?.evidence).toContainEqual({ kind: 'duplicate', value: 'same-content' });
  });

  test('generic titles are not duplicates', () => {
    const found = review([source('a', 'Untitled'), source('b', 'Untitled'), source('c', 'New note'), source('d', 'new note')]);
    expect(kind(found, 'duplicate')).toEqual([]);
  });

  test('an unlinked record with substance is an isolated gap and an empty one is missing content', () => {
    const found = review(
      [
        source('a', 'Harbor survey', { body: 'tidal measurements across the northern harbor entrance' }),
        source('b', 'Blank record'),
        source('c', 'Linked one', { body: 'something about gardening tools' }),
        source('d', 'Linked two', { body: 'something about cooking' }),
      ],
      { links: [{ source: 'c', target: 'd' }] }
    );
    const gaps = kind(found, 'gap');
    expect(gaps.find((gap) => gap.left.id === 'a')?.evidence).toEqual([{ kind: 'isolated', value: 'no-links' }]);
    expect(gaps.find((gap) => gap.left.id === 'b')?.evidence).toContainEqual({ kind: 'missing', value: 'content' });
    expect(gaps.some((gap) => gap.left.id === 'c' || gap.left.id === 'd')).toBe(false);
  });
});

describe('verify', () => {
  const pairRecords = (extra: Partial<Source> = {}) => [
    source('a', 'Alpha survey', { body: 'north shore' }, extra),
    source('b', 'Bravo ledger', { body: 'tide tables' }),
  ];

  test('a weak unlabelled direct link is flagged and echoed without claiming it false', () => {
    const direct = { id: 'l1', revision: 1, label: '' };
    const [found, ...rest] = kind(review(pairRecords(), { links: [{ source: 'a', target: 'b', direct }] }), 'verify');
    expect(rest).toEqual([]);
    expect(found?.link).toEqual(direct);
    expect(found?.strong).toBe(false);
    expect(found?.evidence).toContainEqual({ kind: 'missing', value: 'label' });
  });

  test('a reciprocal link corroborates an unlabelled one', () => {
    const direct = { id: 'l1', revision: 1, label: '' };
    const links = [
      { source: 'a', target: 'b', direct },
      { source: 'b', target: 'a' },
    ];
    expect(kind(review(pairRecords(), { links }), 'verify')).toEqual([]);
  });

  test('a labelled link whose record was edited since is flagged', () => {
    const direct = { id: 'l1', revision: 1, label: 'cites' };
    const [found] = kind(review(pairRecords({ revision: 3 }), { links: [{ source: 'a', target: 'b', direct }] }), 'verify');
    expect(found?.evidence).toEqual([{ kind: 'changed', value: 'left-edited' }]);
  });

  test('a labelled, unchanged link is left alone', () => {
    const direct = { id: 'l1', revision: 1, label: 'cites' };
    expect(kind(review(pairRecords(), { links: [{ source: 'a', target: 'b', direct }] }), 'verify')).toEqual([]);
  });
});

function shuffled<T>(items: T[], seed: number): T[] {
  const out = [...items];
  let state = seed;
  for (let index = out.length - 1; index > 0; index--) {
    state = (state * 1664525 + 1013904223) >>> 0;
    const pick = state % (index + 1);
    [out[index], out[pick]] = [out[pick] as T, out[index] as T];
  }
  return out;
}

describe('determinism and bounds', () => {
  const people = Array.from({ length: 40 }, (_, index) =>
    source(
      `r${String(index).padStart(2, '0')}`,
      `Name${index} Surname${index}`,
      {
        body:
          index % 2 === 0
            ? `Follow up with Name${(index + 1) % 40} Surname${(index + 1) % 40} soon. Contact: p${index >> 2}@firm.example.org`
            : `Contact: p${index >> 2}@firm.example.org`,
      },
      { collectionId: index % 3 === 0 ? 'x' : 'y' }
    )
  );

  test('the result does not depend on input order', () => {
    const baseline = review(people);
    expect(baseline.length).toBeGreaterThan(0);
    for (const seed of [1, 7, 99]) expect(review(shuffled(people, seed))).toEqual(baseline);
  });

  test('the input is not mutated', () => {
    const before = JSON.stringify(people);
    review(people);
    expect(JSON.stringify(people)).toBe(before);
  });

  test('3000 records stay bounded per kind and per record', () => {
    let state = 12345;
    const next = () => (state = (state * 1664525 + 1013904223) >>> 0);
    const records = Array.from({ length: 3000 }, (_, index) =>
      source(
        `s${index}`,
        `Entry ${index} item${next() % 400}`,
        { body: Array.from({ length: 14 }, () => `lex${next() % 700}x`).join(' ') },
        { collectionId: `c${index % 5}` }
      )
    );
    const found = review(records);
    for (const wanted of ['connect', 'duplicate', 'gap', 'verify'] as const) {
      const ofKind = kind(found, wanted);
      expect(ofKind.length).toBeLessThanOrEqual(LIMITS.perKind);
      const used = new Map<string, number>();
      for (const finding of ofKind) {
        for (const id of [finding.left.id, finding.right?.id]) if (id) used.set(id, (used.get(id) ?? 0) + 1);
      }
      expect(Math.max(0, ...used.values())).toBeLessThanOrEqual(6);
    }
  }, 60_000);

  test('items carry only identity fields', () => {
    const [connect] = kind(review([mentioner(), person()]), 'connect');
    expect(Object.keys(connect?.left ?? {}).sort()).toEqual(['collectionId', 'id', 'revision', 'synthetic', 'title']);
  });
});
