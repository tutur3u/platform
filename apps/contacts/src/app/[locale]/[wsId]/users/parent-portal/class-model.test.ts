import { describe, expect, it, vi } from 'vitest';
import type { ClassFamilies, ClassFamily, ClassItem } from './class-api';
import {
  type Filters,
  isTicked,
  itemKey,
  itemMatches,
  NO_FILTERS,
  plain,
  planSend,
  sendable,
  sharedItems,
  shownFamilies,
  shownPending,
  statusOf,
  tickState,
  withTicks,
} from './class-model';

vi.mock('@/lib/education-extras', () => ({ CONTACTS_EDUCATION_EXTRAS: true }));

const digest = 'a'.repeat(64);
const item = (id: string, over: Partial<ClassItem> = {}): ClassItem => ({
  kind: 'metric',
  source_id: id,
  title: id,
  grade: '8',
  amount: null,
  paid_amount: null,
  currency: null,
  digest,
  release_id: null,
  release_state: 'unpublished',
  published_at: null,
  shared_details: null,
  month: '2026-12',
  day: null,
  older: false,
  homework: false,
  seen: false,
  ...over,
});
const family = (
  name: string,
  items: ClassItem[] = [],
  over: Partial<ClassFamily> = {}
): ClassFamily => ({
  contactId: `contact-${name}`,
  childName: name,
  linkId: `link-${name}`,
  parentId: `parent-${name}`,
  parentName: `Parent ${name}`,
  verificationId: `family-${name}`,
  revoked: false,
  eligible: true,
  learningUsed: 0,
  invoicesUsed: 0,
  items,
  pending: [],
  ...over,
});
const inClass = (...families: ClassFamily[]): ClassFamilies => ({
  families,
  listLimit: 50,
  canViewDaily: true,
  canViewInvoices: true,
  canViewReports: true,
  canViewScores: true,
  canViewPosts: true,
  canViewAttendance: true,
  canComment: true,
});
const none = new Map<string, boolean>();
const only = (over: Partial<Filters>): Filters => ({ ...NO_FILTERS, ...over });
const ids = (plan: ReturnType<typeof planSend>) =>
  plan.families.flatMap(({ items }) => items.map((one) => one.source_id));

describe('choosing what to send', () => {
  it('finds names without accents, đ included', () => {
    expect(plain('Đặng Trần')).toBe('dang tran');
    const rows = [family('Trần Đức Huy'), family('Minh An')];
    expect(shownFamilies(rows, only({ search: 'tran duc' }))).toEqual([
      rows[0],
    ]);
    expect(shownFamilies(rows, only({ search: 'parent minh' }))).toEqual([
      rows[1],
    ]);
  });

  it.each([
    [item('new'), 'waiting', true],
    [item('changed', { release_state: 'changed' }), 'changed', true],
    [item('taken back', { release_state: 'revoked' }), 'withdrawn', false],
    [item('shared', { release_state: 'published' }), 'sent', false],
    [item('read', { release_state: 'published', seen: true }), 'seen', false],
    [
      item('edited invoice', {
        kind: 'invoice',
        release_state: 'published',
        shared_details: 'edited',
      }),
      'changed',
      true,
    ],
    [
      item('invoice without details', {
        kind: 'invoice',
        release_state: 'published',
        shared_details: 'missing',
      }),
      'sent',
      false,
    ],
    [item('gone', { release_state: 'unavailable' }), 'unavailable', false],
  ] as const)('%o starts as %s', (one, status, ticked) => {
    expect(statusOf(one)).toBe(status);
    expect(isTicked(family('Sam', [one]), one, none)).toBe(ticked);
  });

  it('sends homework or exams alone, with reports and invoices as they are', () => {
    const data = inClass(
      family('Sam', [
        item('btvn', { homework: true }),
        item('midterm', { kind: 'attempt' }),
        item('report', { kind: 'report' }),
      ])
    );
    const sent = (marks: Filters['marks']) =>
      ids(planSend([data], only({ marks }), none));
    expect(sent('all')).toEqual(['btvn', 'midterm', 'report']);
    expect(sent('homework')).toEqual(['btvn', 'report']);
    expect(sent('exam')).toEqual(['midterm', 'report']);
  });

  it('sends only what the filters show', () => {
    const data = inClass(
      family('Sam', [item('nov', { month: '2026-11' }), item('dec')]),
      family('Mia', [item('mia')])
    );
    const plan = planSend(
      [data],
      only({ search: 'sam', month: '2026-12' }),
      none
    );
    expect(ids(plan)).toEqual(['dec']);
    expect(plan).toMatchObject({ parents: 1, total: 1, held: [] });
  });

  it('shows only approved reports when asked, whether sent or not', () => {
    const sam = family(
      'Sam',
      [
        item('waiting', { kind: 'report' }),
        item('had', { kind: 'daily', release_state: 'published' }),
        item('hidden', { kind: 'report', release_state: 'unavailable' }),
        item('mark'),
      ],
      {
        pending: [
          {
            kind: 'daily',
            id: 'draft',
            title: null,
            month: '2026-12',
            day: '2026-12-29',
            reason: 'pending',
          },
        ],
      }
    );
    const filters = only({ status: 'approved' });
    expect(
      sam.items
        .filter((one) => itemMatches(one, filters))
        .map((one) => one.source_id)
    ).toEqual(['waiting', 'had']);
    expect(shownPending(sam, filters)).toEqual([]);
    expect(shownPending(sam, NO_FILTERS, 'daily')).toHaveLength(1);
    expect(shownPending(sam, NO_FILTERS, 'report')).toEqual([]);
  });

  it('leaves reports from before sharing began for staff to choose', () => {
    const old = item('old', { kind: 'report', older: true });
    const sam = family('Sam', [old]);
    expect(ids(planSend([inClass(sam)], NO_FILTERS, none))).toEqual([]);
    expect(
      ids(
        planSend(
          [inClass(sam)],
          NO_FILTERS,
          withTicks(none, [{ family: sam, item: old }], true)
        )
      )
    ).toEqual(['old']);
  });

  it('sends daily reports past the limit of the other results', () => {
    const plan = planSend(
      [
        inClass(
          family('Sam', [item('mark'), item('day', { kind: 'daily' })], {
            learningUsed: 50,
          })
        ),
      ],
      NO_FILTERS,
      none
    );
    expect(ids(plan)).toEqual(['day']);
    expect(plan.counts).toEqual({ report: 0, daily: 1, mark: 0, invoice: 0 });
    expect(plan.held).toMatchObject([{ reason: 'full', count: 1 }]);
  });

  it('names everyone it holds back, and why', () => {
    const left = item('left out');
    const sam = family('Sam', [item('sent'), left], {
      pending: [
        {
          kind: 'report',
          id: 'draft',
          title: 'Draft',
          month: '2026-12',
          day: null,
          reason: 'pending',
        },
      ],
    });
    const plan = planSend(
      [
        inClass(
          sam,
          family('Mia', [], { verificationId: null }),
          family('Kim', [], { linkId: null, verificationId: null }),
          family('Lee', [item('never')], { eligible: false })
        ),
      ],
      NO_FILTERS,
      withTicks(none, [{ family: sam, item: left }], false)
    );
    expect(ids(plan)).toEqual(['sent']);
    expect(
      plan.held.map(({ count, family: who, reason }) => [
        who.childName,
        reason,
        count,
      ])
    ).toEqual([
      ['Sam', 'pending', 1],
      ['Sam', 'unticked', 1],
      ['Mia', 'verify', 0],
      ['Kim', 'none', 0],
      ['Lee', 'ineligible', 0],
    ]);
  });

  it('counts a student of two classes, and a parent of two children, once', () => {
    const invoice = item('fees', { kind: 'invoice' });
    const sam = (own: ClassItem) =>
      family('Sam', [invoice, own], { parentId: 'shared' });
    const plan = planSend(
      [
        inClass(
          sam(item('math')),
          family('Mia', [item('mia')], { parentId: 'shared' })
        ),
        inClass(sam(item('art'))),
      ],
      NO_FILTERS,
      none
    );
    expect(plan).toMatchObject({
      counts: { invoice: 1, mark: 3, report: 0 },
      parents: 1,
      total: 4,
    });
    expect(plan.families).toHaveLength(2);
  });

  it('fills a nearly full list with the newest items and holds the rest', () => {
    const plan = planSend(
      [
        inClass(
          family(
            'Sam',
            [
              item('old', { month: '2026-01' }),
              item('new', { month: '2026-12' }),
              // Already holds a place, so it needs no other.
              item('fixed', { month: '2025-12', release_state: 'changed' }),
            ],
            { learningUsed: 49 }
          )
        ),
      ],
      NO_FILTERS,
      none
    );
    expect(ids(plan)).toEqual(['new', 'fixed']);
    expect(plan.held).toMatchObject([{ reason: 'full', count: 1 }]);
  });

  it('never carries a tick over to another version', () => {
    const before = item('mark', { release_state: 'revoked' });
    const sam = family('Sam', [before]);
    const ticks = withTicks(none, [{ family: sam, item: before }], true);
    expect(isTicked(sam, before, ticks)).toBe(true);
    const after = { ...before, digest: 'b'.repeat(64) };
    expect(itemKey(sam, after)).not.toBe(itemKey(sam, before));
    expect(isTicked(sam, after, ticks)).toBe(false);
  });

  it('ticks one test for the whole class', () => {
    const rows = [
      family('Sam', [item('m1', { title: 'Midterm', month: '2026-11' })]),
      family('Mia', [item('m1', { title: 'Midterm' }), item('m2')]),
    ];
    const [midterm, other] = sharedItems(rows, NO_FILTERS, 'mark').sort(
      (a, b) => b.picks.length - a.picks.length
    );
    expect(midterm).toMatchObject({ title: 'Midterm', month: '2026-12' });
    expect(other?.picks).toHaveLength(1);
    const ticks = withTicks(none, midterm?.picks ?? [], false);
    const all = sendable(rows, NO_FILTERS);
    expect(tickState(all, none)).toBe(true);
    expect(tickState(all, ticks)).toBe('indeterminate');
    expect(tickState(midterm?.picks ?? [], ticks)).toBe(false);
  });
});
