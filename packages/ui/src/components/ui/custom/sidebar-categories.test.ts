import { describe, expect, it } from 'vitest';
import {
  getSidebarCategory,
  getSidebarCategoryRank,
  getSidebarItemRank,
  SIDEBAR_CATEGORIES,
} from './sidebar-categories';

describe('sidebar categories', () => {
  it('assigns every app to exactly one category', () => {
    const ids = SIDEBAR_CATEGORIES.flatMap((category) => [...category.itemIds]);

    expect(new Set(ids).size).toBe(ids.length);
  });

  it('places dashboard and mira in the header-less overview category', () => {
    expect(getSidebarCategory('dashboard')).toBe('overview');
    expect(getSidebarCategory('mira')).toBe('overview');
  });

  it('falls back to Utilities for unknown apps and sorts them last', () => {
    expect(getSidebarCategory('something-new')).toBe('utilities');
    expect(getSidebarCategory(undefined)).toBe('utilities');
    expect(getSidebarItemRank('something-new')).toBeGreaterThan(
      getSidebarItemRank('link_shortener')
    );
    expect(getSidebarCategoryRank('overview')).toBeLessThan(
      getSidebarCategoryRank('utilities')
    );
  });
});
