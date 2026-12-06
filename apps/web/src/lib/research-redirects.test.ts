import { NextRequest } from 'next/server';
import { describe, expect, it } from 'vitest';
import {
  handleResearchAppRedirectRoute,
  handleResearchHostRedirect,
  SATELLITE_REDIRECT_ROUTES,
} from './apex-app-redirects';
import { RESEARCH_ROUTING_ENABLED } from './research-routing';

const location = (response: Response | null) =>
  response?.headers.get('location') ?? null;

const enabled = { enabled: true } as const;

describe('Research routing switch', () => {
  it('is dormant by default', () => {
    expect(RESEARCH_ROUTING_ENABLED).toBe(false);
  });

  it.each([
    'https://research.tuturuuu.com/',
    'https://research.tuturuuu.com/x',
    'https://research.tuturuuu.com/vi/internal/lumen/review?x=1',
    'https://RESEARCH.tuturuuu.com/en',
    'https://tuturuuu.com/vi/internal/research/lumen/home?x=1',
    'https://tuturuuu.com/en/personal/research',
    'https://tuturuuu.com/vi/labs/research/x',
  ])('sends no Research traffic from %s while dormant', (url) => {
    const req = new NextRequest(url);
    expect(handleResearchHostRedirect(req)).toBeNull();
    expect(handleResearchAppRedirectRoute(req)).toBeNull();
    for (const satelliteRedirect of SATELLITE_REDIRECT_ROUTES) {
      expect(location(satelliteRedirect(req)) ?? '').not.toContain(
        'tuturuuu.com/research'
      );
    }
  });
});

describe('research.tuturuuu.com with routing enabled', () => {
  it.each([
    ['https://research.tuturuuu.com/', 'https://tuturuuu.com/research'],
    [
      'https://research.tuturuuu.com/vi/internal/lumen/review',
      'https://tuturuuu.com/research/vi/internal/lumen/review',
    ],
    [
      'https://research.tuturuuu.com/en/internal/lumen/explore?q=a%2Fb&q=c',
      'https://tuturuuu.com/research/en/internal/lumen/explore?q=a%2Fb&q=c',
    ],
    [
      'https://research.tuturuuu.com/internal?tab=all',
      'https://tuturuuu.com/research/internal?tab=all',
    ],
    ['https://RESEARCH.tuturuuu.com/en', 'https://tuturuuu.com/research/en'],
  ])('308s %s to %s, keeping path, locale and query', (from, to) => {
    const response = handleResearchHostRedirect(new NextRequest(from), enabled);
    expect(response?.status).toBe(308);
    expect(location(response)).toBe(to);
  });

  it('never redirects other hosts', () => {
    for (const url of [
      'https://tuturuuu.com/research',
      'https://tuturuuu.com/en/internal/research',
      'https://researcher.tuturuuu.com/en',
      'https://research.tuturuuu.com.evil.example/en',
      'https://evil-research.tuturuuu.com/en',
    ]) {
      expect(
        handleResearchHostRedirect(new NextRequest(url), enabled)
      ).toBeNull();
    }
  });

  it('keeps the fragment in the browser: the target never carries one', () => {
    const response = handleResearchHostRedirect(
      new NextRequest('https://research.tuturuuu.com/en/internal/lumen/home'),
      enabled
    );
    expect(location(response)).not.toContain('#');
  });
});

describe('/<locale>/<ws>/research on Web with routing enabled', () => {
  it.each([
    [
      'https://tuturuuu.com/vi/internal/research/lumen/home?x=1',
      'https://tuturuuu.com/research/vi/internal/lumen/home?x=1',
    ],
    [
      'https://tuturuuu.com/en/personal/research',
      'https://tuturuuu.com/research/en/personal',
    ],
    [
      'https://tuturuuu.com/internal/research/lumen',
      'https://tuturuuu.com/research/internal/lumen',
    ],
    [
      'https://tuturuuu.com/en/00000000-0000-0000-0000-000000000000/research/lumen/quality',
      'https://tuturuuu.com/research/en/00000000-0000-0000-0000-000000000000/lumen/quality',
    ],
  ])('308s %s to %s', (from, to) => {
    const response = handleResearchAppRedirectRoute(
      new NextRequest(from),
      enabled
    );
    expect(response?.status).toBe(308);
    expect(location(response)).toBe(to);
  });

  it('leaves non-workspace and other routes alone', () => {
    for (const url of [
      'https://tuturuuu.com/en/blog/research',
      'https://tuturuuu.com/en/internal/researcher',
      'https://tuturuuu.com/research',
      'https://tuturuuu.com/en/internal/tasks',
    ]) {
      expect(
        handleResearchAppRedirectRoute(new NextRequest(url), enabled)
      ).toBeNull();
    }
  });

  it('runs with the other satellite redirects before the auth proxy', () => {
    expect(SATELLITE_REDIRECT_ROUTES).toContain(handleResearchAppRedirectRoute);
  });
});
