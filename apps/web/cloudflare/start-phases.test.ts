import { describe, expect, it } from 'vitest';
import {
  claimStartRoutes,
  loadStartPhases,
  type PhaseRoute,
  START_FAMILY,
  type StartPhase,
  validateStartPhases,
} from './start-phases';

const routes: PhaseRoute[] = [
  { family: 'public-auth', localized: true, pattern: '/ui' },
  { family: 'web-rest', localized: true, pattern: '/uikit' },
  { family: 'public-auth', localized: true, pattern: '/ui/components/[id]' },
  { family: 'dashboard', localized: true, pattern: '/[wsId]/[[...rest]]' },
  { family: 'public-auth', localized: false, pattern: '/ui/[[...rest]]' },
  { family: 'web-rest', localized: true, pattern: '/visualizations/horse' },
];

const phase = (overrides: Partial<StartPhase> = {}): StartPhase => ({
  id: 'ui-docs',
  enabled: true,
  exact: [],
  prefix: ['/ui'],
  ...overrides,
});

describe('start phases', () => {
  it('claims every entry under a prefix in place and records the previous family', () => {
    const claimed = claimStartRoutes(routes, [phase()]);
    expect(claimed).toEqual([
      {
        family: START_FAMILY,
        localized: true,
        pattern: '/ui',
        previous: 'public-auth',
        phase: 'ui-docs',
      },
      routes[1],
      {
        family: START_FAMILY,
        localized: true,
        pattern: '/ui/components/[id]',
        previous: 'public-auth',
        phase: 'ui-docs',
      },
      routes[3],
      {
        family: START_FAMILY,
        localized: false,
        pattern: '/ui/[[...rest]]',
        previous: 'public-auth',
        phase: 'ui-docs',
      },
      routes[5],
    ]);
  });

  it('gives back the input table when every claimed family is replaced by previous', () => {
    const claimed = claimStartRoutes(routes, [
      phase({ prefix: ['/ui', '/visualizations'] }),
    ]);
    const restored = claimed.map(({ previous, phase: _phase, ...route }) =>
      previous ? { ...route, family: previous } : route
    );
    expect(restored).toEqual(routes);
  });

  it('claims exact patterns without their subtree', () => {
    const claimed = claimStartRoutes(routes, [
      phase({ exact: ['/ui'], prefix: [] }),
    ]);
    expect(claimed.filter((route) => route.family === START_FAMILY)).toEqual([
      {
        family: START_FAMILY,
        localized: true,
        pattern: '/ui',
        previous: 'public-auth',
        phase: 'ui-docs',
      },
    ]);
  });

  it('leaves the table unchanged while a phase is disabled', () => {
    expect(claimStartRoutes(routes, [phase({ enabled: false })])).toEqual(
      routes
    );
  });

  it('refuses a phase that claims no route', () => {
    expect(() =>
      claimStartRoutes(routes, [phase({ prefix: ['/no-such-page'] })])
    ).toThrow('claims no gateway route');
  });

  it('refuses two phases claiming the same entry', () => {
    expect(() =>
      claimStartRoutes(routes, [
        phase(),
        phase({
          id: 'ui-components',
          exact: ['/ui/components/[id]'],
          prefix: [],
        }),
      ])
    ).toThrow('both claim /ui/components/[id]');
  });

  it('refuses API, locale-prefixed, empty and malformed patterns', () => {
    const config = (patterns: string[]) => ({
      note: '',
      worker: 'tuturuuu-web-start',
      activated: false,
      phases: [phase({ prefix: patterns })],
    });
    for (const bad of [
      ['/api'],
      ['/api/v1/users'],
      ['/[locale]/ui'],
      ['ui'],
      ['/ui/'],
      ['/ui//x'],
      ['/u i'],
      [],
    ]) {
      expect(() => validateStartPhases(config(bad)), bad.join()).toThrow();
    }
    expect(() =>
      validateStartPhases({ ...config(['/ui']), worker: 'tuturuuu-web-vinext' })
    ).toThrow('tuturuuu-web-start');
    expect(() =>
      validateStartPhases({
        ...config(['/ui']),
        phases: [phase(), phase()],
      })
    ).toThrow('Duplicate');
    expect(() =>
      validateStartPhases({
        ...config(['/ui']),
        phases: [phase({ id: 'UI docs' })],
      })
    ).toThrow('Invalid start phase id');
    expect(() =>
      validateStartPhases({
        ...config(['/ui']),
        activated: 'yes' as unknown as boolean,
      })
    ).toThrow('boolean activated');
  });

  it('loads the committed phases with every phase disabled', () => {
    const { activated, phases, worker } = loadStartPhases();
    expect(worker).toBe('tuturuuu-web-start');
    expect(activated).toBe(false);
    expect(phases.map(({ id, enabled }) => [id, enabled])).toEqual([
      ['ui-docs', false],
    ]);
  });
});
