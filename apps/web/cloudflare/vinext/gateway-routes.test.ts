import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import {
  buildGatewayRouteTable,
  entryPattern,
  GATEWAY_ROUTES_FILE,
} from './gateway-routes';
import { loadStartPhases, START_FAMILY } from '../start-phases';

describe('gateway route table', () => {
  it('matches the committed apps/gateway table', () => {
    expect(JSON.parse(readFileSync(GATEWAY_ROUTES_FILE, 'utf8'))).toEqual(
      buildGatewayRouteTable()
    );
  });

  it('maps metadata entries to the URLs Next.js serves', () => {
    expect(entryPattern('sitemap.ts')).toBe('/sitemap.xml');
    expect(entryPattern('robots.ts')).toBe('/robots.txt');
    expect(entryPattern('manifest.ts')).toBe('/manifest.webmanifest');
    expect(
      entryPattern('[locale]/(marketing)/partners/opengraph-image.png')
    ).toBe('/[locale]/partners/opengraph-image.png');
    expect(
      entryPattern('[locale]/(marketing)/branding/twitter-image.tsx')
    ).toBe('/[locale]/branding/twitter-image/[[...metadata]]');
    expect(entryPattern('api/health/route.ts')).toBe('/api/health');
  });

  it('moves only the enabled phase routes to Start and keeps every other entry', () => {
    const base = buildGatewayRouteTable();
    const phases = loadStartPhases().phases.map((phase) => ({
      ...phase,
      enabled: true,
    }));
    const moved = buildGatewayRouteTable(phases);
    expect(moved.fallback).toBe(base.fallback);
    expect(moved.families.map((family) => family.id)).toEqual([
      START_FAMILY,
      ...base.families.map((family) => family.id),
    ]);
    expect(moved.families[0]).toEqual({
      id: START_FAMILY,
      binding: 'WEB_FAMILY_START',
      assetPrefix: '/_f/start',
    });
    const start = moved.routes.filter((route) => route.family === START_FAMILY);
    expect(start.length).toBeGreaterThan(0);
    for (const route of start) {
      expect(route.phase).toBe('ui-docs');
      expect(route.pattern).toMatch(/^\/(?:ui|visualizations)(?:\/|$)/u);
      expect(['public-auth', 'web-rest']).toContain(route.previous);
    }
    expect(
      start.some(
        (route) =>
          route.pattern === '/visualizations/horse-racing' &&
          route.previous === 'web-rest'
      )
    ).toBe(true);
    expect(
      start.some(
        (route) =>
          route.pattern === '/ui/[[...rest]]' &&
          route.previous === 'public-auth'
      )
    ).toBe(true);
    // Replacing Start with each route's previous family is the table before.
    expect(
      moved.routes.map(({ previous, phase: _phase, ...route }) =>
        previous ? { ...route, family: previous } : route
      )
    ).toEqual(base.routes);
  });
});
