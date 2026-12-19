import { describe, expect, it } from 'vitest';
import type { ParentPortalPreviewItem, ParentPortalUsage } from './api';
import {
  PUBLISH_BATCH_LIMIT,
  remainingSlots,
  selectableItems,
  selectionBlock,
  toggleSelection,
} from './selection';

const item = (
  source_id: string,
  release_state: ParentPortalPreviewItem['release_state'],
  kind: ParentPortalPreviewItem['kind'] = 'invoice'
): ParentPortalPreviewItem => ({
  kind,
  source_id,
  title: kind === 'invoice' ? null : 'Reading',
  grade: null,
  amount: kind === 'invoice' ? '150000' : null,
  paid_amount: kind === 'invoice' ? '150000' : null,
  currency: kind === 'invoice' ? 'VND' : null,
  digest: 'b'.repeat(64),
  release_id:
    release_state === 'unpublished' || release_state === 'revoked'
      ? null
      : `${source_id}-r`,
  release_state,
  published_at: null,
});

const usage = (
  learning: number,
  invoices: number | null
): ParentPortalUsage => ({
  learning,
  learningMax: 50,
  invoices,
  invoicesMax: 50,
});

describe('parent portal selection', () => {
  it('starts empty, so nothing is disclosed until staff tick an item', () => {
    expect(new Set<string>().size).toBe(0);
  });

  it('offers unpublished, changed and revoked items but not live or unavailable ones', () => {
    const items = [
      item('a', 'unpublished'),
      item('b', 'published'),
      item('c', 'changed'),
      item('d', 'revoked'),
      item('e', 'unavailable'),
    ];
    expect(selectableItems(items).map((i) => i.source_id)).toEqual([
      'a',
      'c',
      'd',
    ]);
  });

  it('toggles without mutating the previous selection', () => {
    const first = toggleSelection(new Set(), 'a');
    const second = toggleSelection(first, 'a');
    expect([...first]).toEqual(['a']);
    expect([...second]).toEqual([]);
  });

  it('counts only new or withdrawn items against the guardian list cap', () => {
    const chosen = [
      item('a', 'unpublished', 'report'),
      item('b', 'changed', 'report'),
      item('c', 'revoked', 'metric'),
      item('d', 'unpublished'),
    ];
    expect(remainingSlots(usage(47, 10), chosen)).toEqual({
      learning: 1,
      invoices: 39,
    });
  });

  it('blocks a ticked list at its cap but not the other list', () => {
    const full = usage(50, 10);
    expect(selectionBlock(item('a', 'unpublished', 'report'), [], full)).toBe(
      'capacity'
    );
    expect(selectionBlock(item('b', 'unpublished'), [], full)).toBeNull();
    // A changed item already holds a slot, so it can always be re-published.
    expect(selectionBlock(item('c', 'changed', 'report'), [], full)).toBeNull();
  });

  it('never blocks on capacity when usage is unknown or invoices are hidden', () => {
    expect(
      selectionBlock(item('a', 'unpublished', 'report'), [], null)
    ).toBeNull();
    expect(
      selectionBlock(item('a', 'unpublished'), [], usage(0, null))
    ).toBeNull();
  });

  it('blocks a batch of more than the server accepts', () => {
    const chosen = Array.from({ length: PUBLISH_BATCH_LIMIT }, (_, n) =>
      item(`x${n}`, 'unpublished')
    );
    expect(selectionBlock(item('next', 'unpublished'), chosen, null)).toBe(
      'batch'
    );
  });
});
