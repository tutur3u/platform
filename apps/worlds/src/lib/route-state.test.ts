import { expect, it, vi } from 'vitest';
import {
  useConsolidationEnabled,
  useWorldsLocale,
  useWorldsLocation,
  validateWorldsSearch,
  worldsSectionForRoute,
} from './route-state.ts';

const router = vi.hoisted(() => ({
  location: {
    search: {} as Record<string, unknown>,
    publicHref: '/worlds?lang=vi',
  },
  matches: [] as Array<{ fullPath: string }>,
  context: {} as Record<string, unknown>,
}));

vi.mock('@tanstack/react-router', () => ({
  getRouteApi: () => ({
    useRouteContext: ({
      select,
    }: {
      select: (context: typeof router.context) => unknown;
    }) => select(router.context),
  }),
  useRouterState: ({ select }: { select: (state: typeof router) => unknown }) =>
    select(router),
}));

it.each([undefined, null, 1, 'VI', '', ['vi']].map((lang) => ({ lang })))(
  'strips unsupported locale %j and surplus search',
  ({ lang }) => {
    expect(validateWorldsSearch({ lang, extra: 'ignored' })).toEqual({});
  }
);
it.each(['en', 'vi'])('retains only supported locale %s', (lang) => {
  expect(validateWorldsSearch({ lang, extra: 'ignored' })).toEqual({ lang });
});

it.each([
  ['/', false, 'explore'],
  ['/', true, 'hub'],
  ['/labs/server/', true, 'labs'],
  ['/studio/drafts', true, 'studio'],
  ['/mind', true, 'mind'],
  ['/explore', false, 'explore'],
  ['/labs-lookalike', true, 'hub'],
] as const)('maps %s with consolidation %s', (path, enabled, section) => {
  expect(worldsSectionForRoute(path, enabled)).toBe(section);
});

it('selects the leaf and public href, falling back to the root without matches', () => {
  router.matches = [];
  expect(useWorldsLocation()).toEqual({
    fullPath: '/',
    href: '/worlds?lang=vi',
  });
  router.matches = [{ fullPath: '/' }, { fullPath: '/labs/$serverId' }];
  expect(useWorldsLocation()).toEqual({
    fullPath: '/labs/$serverId',
    href: '/worlds?lang=vi',
  });
});

it('uses English fallback and requires a boolean consolidation flag', () => {
  router.location.search.lang = 'unsupported';
  router.context.consolidationEnabled = 'true';
  expect(useWorldsLocale()).toBe('en');
  expect(useConsolidationEnabled()).toBe(false);
  router.location.search.lang = 'vi';
  router.context.consolidationEnabled = true;
  expect(useWorldsLocale()).toBe('vi');
  expect(useConsolidationEnabled()).toBe(true);
});
