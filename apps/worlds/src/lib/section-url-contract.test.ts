import {
  resolveCanonicalWorldsPath,
  WORLDS_BASE_PATH,
  WORLDS_LEGACY_SECTION_REDIRECTS,
  WORLDS_SECTIONS as CANONICAL_SECTIONS,
} from '@tuturuuu/worlds';
import { describe, expect, it } from 'vitest';
import {
  withWorldsLocale,
  WORLDS_SECTIONS as SHELL_SECTIONS,
  worldsSectionForPath,
  worldsSectionHref,
} from '../components/shell/paths.ts';
import { worldsLabsRedirect } from '../mount.ts';
import { worldsSectionForRoute } from './route-state.ts';

describe('Worlds section URL contract', () => {
  it('aligns every canonical section across @tuturuuu/worlds, shell paths, and router state', () => {
    const shellNonHubIds = SHELL_SECTIONS.filter(
      (section) => section.id !== 'hub'
    ).map((section) => section.id);
    expect(shellNonHubIds).toEqual([...CANONICAL_SECTIONS]);

    expect(resolveCanonicalWorldsPath(worldsSectionHref('hub'))).toBe(
      WORLDS_BASE_PATH
    );
    expect(worldsSectionForPath(WORLDS_BASE_PATH)).toBe('hub');
    expect(worldsSectionForRoute('/', false)).toBe('explore');
    expect(worldsSectionForRoute('/', true)).toBe('hub');

    for (const section of CANONICAL_SECTIONS) {
      const href = worldsSectionHref(section);
      expect(href).toBe(`${WORLDS_BASE_PATH}/${section}`);
      expect(resolveCanonicalWorldsPath(href)).toBe(href);
      expect(worldsSectionForPath(href)).toBe(section);
      expect(worldsSectionForRoute(`/${section}`, true)).toBe(section);
      expect(worldsSectionForRoute(`/${section}`, false)).toBe(section);

      const nested = `${href}/ws_1/item-2`;
      expect(resolveCanonicalWorldsPath(nested)).toBe(nested);
      expect(worldsSectionForPath(nested)).toBe(section);
      expect(worldsSectionForRoute(`/${section}/ws_1/item-2`, true)).toBe(
        section
      );

      for (const locale of ['en', 'vi'] as const) {
        const localized = withWorldsLocale(nested, locale);
        const url = new URL(localized, 'https://tuturuuu.com');
        expect(url.searchParams.get('lang')).toBe(locale);
        expect(resolveCanonicalWorldsPath(url.pathname)).toBe(nested);
      }
    }
  });

  it('keeps legacy hive redirects aligned with canonical path resolution', () => {
    expect(WORLDS_LEGACY_SECTION_REDIRECTS).toEqual({ hive: 'labs' });
    const legacyPaths = [
      '/worlds/hive',
      '/worlds/hive/server-1',
      '/worlds/hive/server_1/sessions/run-2',
    ];
    for (const legacy of legacyPaths) {
      const redirected = worldsLabsRedirect(legacy);
      const canonical = resolveCanonicalWorldsPath(legacy);
      expect(redirected).toBeDefined();
      expect(redirected).toBe(canonical);
      expect(resolveCanonicalWorldsPath(redirected!)).toBe(redirected);
      expect(worldsSectionForPath(redirected!)).toBe('labs');
    }
  });

  it.each([
    '/worlds/unknown',
    '/worlds/labs-extra',
    '/worlds/mind2',
    '/worlds/studio_legacy',
    '/worlds/explore_v2',
    '/worlds/Explore',
    '/worlds/Hive',
    '/worlds/api/labs/room',
    '/worlds/login',
    '/worlds/toString',
    '/worlds/__proto__',
    '//worlds/labs',
  ])(
    'rejects unknown or lookalike section path %s across contract helpers',
    (badPath) => {
      expect(resolveCanonicalWorldsPath(badPath)).toBeNull();
      expect(worldsLabsRedirect(badPath)).toBeUndefined();
      expect(worldsSectionForPath(badPath)).toBe('hub');
    }
  );

  it.each([
    '/worlds/labs/../mind',
    '/worlds/labs/%2e%2e/mind',
    '/worlds/hive/../labs',
  ])('rejects traversal path %s in canonical path resolution', (badPath) => {
    expect(resolveCanonicalWorldsPath(badPath)).toBeNull();
  });
});
