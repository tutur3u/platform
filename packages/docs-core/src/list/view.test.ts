import { describe, expect, it } from 'vitest';
import { filterDocs, groupDocs, parseDocsListParams, sortDocs } from './view';
import type { DocsListItem } from './view';

type Item = DocsListItem & {
  name: string | null;
  content: unknown;
  is_public: boolean | null;
};

function item(id: string, patch: Partial<Item> = {}): Item {
  return {
    id,
    name: id,
    content: null,
    is_public: false,
    created_at: '2026-12-01T00:00:00.000Z',
    ...patch,
  };
}

const mine = item('mine', {
  owner_is_viewer: true,
  owner: { user_id: 'a', full_name: 'A' },
});
const theirs = item('theirs', {
  owner_is_viewer: false,
  owner: { user_id: 'b', full_name: 'B' },
});
const orphan = item('orphan', { owner: null });
const meeting = item('m', {
  name: 'Design review',
  owner_is_viewer: true,
  source: 'meeting',
});
// A person may call an ordinary doc anything, including Meet's default name.
const lookalike = item('lookalike', {
  name: 'Untitled meeting',
  source: null,
});

describe('parseDocsListParams', () => {
  it('reads known values and falls back on anything else', () => {
    const params = new URLSearchParams('filter=shared&sort=name&view=grid');
    expect(parseDocsListParams(params)).toEqual({
      filter: 'shared',
      sort: 'name',
      view: 'grid',
    });
    expect(parseDocsListParams(new URLSearchParams('filter=x&view='))).toEqual({
      filter: 'all',
      sort: 'edited',
      view: 'list',
    });
  });
});

describe('filterDocs', () => {
  const docs = [mine, theirs, orphan, meeting];
  it('only narrows what Web returned', () => {
    expect(filterDocs(docs, 'all')).toBe(docs);
    expect(filterDocs(docs, 'mine').map((d) => d.id)).toEqual(['mine', 'm']);
    // A doc without a visible owner is never labelled as shared.
    expect(filterDocs(docs, 'shared').map((d) => d.id)).toEqual(['theirs']);
    expect(filterDocs(docs, 'meetings').map((d) => d.id)).toEqual(['m']);
  });

  it('lists meeting docs by the source Web returns, not by name', () => {
    const unnamedTab = item('tab', { name: 'Notes', source: 'meeting' });
    const all = [...docs, lookalike, unnamedTab];
    expect(filterDocs(all, 'meetings').map((d) => d.id)).toEqual(['m', 'tab']);
    expect(filterDocs([lookalike], 'meetings')).toEqual([]);
  });
});

describe('sortDocs and groupDocs', () => {
  const now = new Date(2026, 11, 4, 15, 0);
  const at = (days: number, hour = 10) =>
    new Date(2026, 11, 4 - days, hour).toISOString();
  const docs = [
    item('old', { updated_at: at(30) }),
    item('today', { updated_at: at(0) }),
    item('legacy', { created_at: at(1) }),
    item('week', { updated_at: at(5) }),
  ];

  it('orders by last edit, using created time when no edit time exists', () => {
    const sorted = sortDocs(docs, 'edited', (d) => d.id, 'en');
    expect(sorted.map((d) => d.id)).toEqual(['today', 'legacy', 'week', 'old']);
  });

  it('orders by name with the locale collator', () => {
    const sorted = sortDocs(
      [item('bê'), item('Ánh'), item('an')],
      'name',
      (d) => d.id,
      'vi'
    );
    expect(sorted.map((d) => d.id)).toEqual(['an', 'Ánh', 'bê']);
  });

  it('buckets by day relative to now and drops empty groups', () => {
    const sorted = sortDocs(docs, 'edited', (d) => d.id, 'en');
    expect(
      groupDocs(sorted, 'edited', now).map((g) => [
        g.key,
        g.docs.map((d) => d.id),
      ])
    ).toEqual([
      ['today', ['today']],
      ['yesterday', ['legacy']],
      ['week', ['week']],
      ['earlier', ['old']],
    ]);
    expect(groupDocs(sorted, 'name', now)).toEqual([
      { key: null, docs: sorted },
    ]);
  });

  it('reads calendar days in the given time zone', () => {
    // 00:30 on 5 December in Ho Chi Minh City, still 4 December in UTC.
    const instant = Date.parse('2026-12-04T17:30:00Z');
    const late = [item('late', { updated_at: '2026-12-04T16:00:00Z' })];
    expect(groupDocs(late, 'edited', instant, 'UTC')[0]?.key).toBe('today');
    expect(groupDocs(late, 'edited', instant, 'Asia/Ho_Chi_Minh')[0]?.key).toBe(
      'yesterday'
    );
  });
});
