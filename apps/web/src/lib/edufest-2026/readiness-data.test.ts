import { describe, expect, it } from 'vitest';
import { EDUFEST_READINESS } from './readiness-data';
import {
  countByStatus,
  isStale,
  latestCheck,
  PRODUCTS,
  READINESS_STATUSES,
  SEGMENTS,
  sortReadiness,
} from './readiness-types';

describe('EduFest 2026 readiness data', () => {
  it('has unique ids, known enums and ICT timestamps', () => {
    const ids = EDUFEST_READINESS.map((item) => item.id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const item of EDUFEST_READINESS) {
      expect(READINESS_STATUSES).toContain(item.status);
      expect(PRODUCTS).toContain(item.product);
      if (item.segment) expect(SEGMENTS).toContain(item.segment);
      expect(item.lastVerifiedAt).toMatch(
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+07:00$/
      );
      expect(Number.isNaN(Date.parse(item.lastVerifiedAt))).toBe(false);
    }
  });

  it('is bilingual, names teams not people, and links only public https URLs', () => {
    for (const item of EDUFEST_READINESS) {
      for (const text of [item.feature, item.fallback, item.blocker])
        if (text) expect(text.en.trim() && text.vi.trim()).toBeTruthy();
      expect(item.ownerLane).toMatch(/\b(team|deploy)\b/i);
      for (const link of item.evidence)
        expect(link.url).toMatch(
          /^https:\/\/(github\.com\/tutur3u\/platform\/|showcase\.ieeai\.net\/|tuturuuu\.com\/|ttr\.gg\/)/
        );
      // Open source: no security detail, tokens or personal contact data.
      expect(JSON.stringify(item)).not.toMatch(
        /accountId|leak|vulnerab|exploit|bypass|password|token|\bsecrets?\b|\bkeys?\b|bot check|turnstile|consent fix|load[- ]test|@[a-z0-9-]+\.[a-z]{2,}|\b(Iris|Claude|Codex|Gemini)\b/i
      );
    }
  });

  it('counts, sorts by step then urgency, and flags checks older than 24 hours', () => {
    const counts = countByStatus(EDUFEST_READINESS);
    expect(Object.values(counts).reduce((a, b) => a + b, 0)).toBe(
      EDUFEST_READINESS.length
    );
    const sorted = sortReadiness(EDUFEST_READINESS);
    expect(sorted[0]?.segment).toBe('s0');
    expect(sorted.at(-1)?.segment).toBeNull();
    const now = Date.parse('2026-11-29T03:00:00+07:00');
    expect(isStale({ lastVerifiedAt: '2026-11-28T02:59:00+07:00' }, now)).toBe(
      true
    );
    expect(isStale({ lastVerifiedAt: '2026-11-28T03:01:00+07:00' }, now)).toBe(
      false
    );
    expect(latestCheck([])).toBeNull();
    const newest = Math.max(
      ...EDUFEST_READINESS.map((item) => Date.parse(item.lastVerifiedAt))
    );
    expect(Date.parse(latestCheck(EDUFEST_READINESS) ?? '')).toBe(newest);
  });
});
