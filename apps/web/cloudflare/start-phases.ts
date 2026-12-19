// Start route phases: which gateway route entries move from a vinext family
// Worker to the TanStack Start Worker. See start-phases.json and
// WEB-STACK-PLAN.md ("Mechanism").
import { readFileSync } from 'node:fs';

export const START_FAMILY = 'start';

export interface StartPhase {
  id: string;
  enabled: boolean;
  /** Route patterns claimed exactly (no leading `[locale]` segment). */
  exact: string[];
  /** Subtrees claimed with every route entry below them. */
  prefix: string[];
}

export interface StartPhasesConfig {
  note: string;
  worker: string;
  /** Admits the Start family to GATEWAY_WEB_FAMILIES (gateway deploy config). */
  activated: boolean;
  phases: StartPhase[];
}

export interface PhaseRoute {
  family: string;
  localized: boolean;
  pattern: string;
  /** Family that served the route before its phase claimed it. */
  previous?: string;
  /** Start phase that claimed the route. */
  phase?: string;
}

const PHASE_ID = /^[a-z][a-z0-9-]*$/u;
const PATTERN = /^\/[^\s]*[^/\s]$/u;

export const START_PHASES_FILE = new URL(
  './start-phases.json',
  import.meta.url
);

export function loadStartPhases(
  text = readFileSync(START_PHASES_FILE, 'utf8')
): StartPhasesConfig {
  const config = JSON.parse(text) as StartPhasesConfig;
  validateStartPhases(config);
  return config;
}

export function validateStartPhases(config: StartPhasesConfig) {
  if (!/^tuturuuu-web-start$/u.test(config.worker)) {
    throw new Error('Start phases must name the tuturuuu-web-start Worker');
  }
  if (typeof config.activated !== 'boolean') {
    throw new Error('Start phases need a boolean activated');
  }
  const ids = new Set<string>();
  for (const phase of config.phases) {
    if (!PHASE_ID.test(phase.id)) {
      throw new Error(`Invalid start phase id: ${phase.id}`);
    }
    if (ids.has(phase.id)) {
      throw new Error(`Duplicate start phase id: ${phase.id}`);
    }
    ids.add(phase.id);
    if (typeof phase.enabled !== 'boolean') {
      throw new Error(`Start phase ${phase.id} needs a boolean enabled`);
    }
    const patterns = [...phase.exact, ...phase.prefix];
    if (patterns.length === 0) {
      throw new Error(`Start phase ${phase.id} claims no route patterns`);
    }
    for (const pattern of patterns) {
      if (
        !PATTERN.test(pattern) ||
        pattern.startsWith('/[locale]') ||
        pattern.includes('//') ||
        pattern === '/api' ||
        pattern.startsWith('/api/')
      ) {
        throw new Error(
          `Start phase ${phase.id} has an invalid pattern: ${pattern}`
        );
      }
    }
  }
}

function claims(phase: StartPhase, pattern: string) {
  return (
    phase.exact.includes(pattern) ||
    phase.prefix.some(
      (subtree) => pattern === subtree || pattern.startsWith(`${subtree}/`)
    )
  );
}

/**
 * Returns the routes with each entry an enabled phase claims reassigned to the
 * Start family in its original position, keeping pattern, locale flag and
 * order. Setting every claimed entry's family back to its `previous` and
 * dropping its `previous` and `phase` keys gives back the input routes
 * exactly (the generated table then also drops the `start` family entry).
 * Unmatched paths under a claimed subtree keep their current owner: no route
 * is added. Fails when an enabled phase claims nothing (a stale or misspelled
 * pattern) or two phases claim the same entry.
 */
export function claimStartRoutes<T extends PhaseRoute>(
  routes: T[],
  phases: StartPhase[]
): T[] {
  const enabled = phases.filter((phase) => phase.enabled);
  const claimed = new Map<number, string>();
  for (const phase of enabled) {
    let count = 0;
    routes.forEach((route, index) => {
      if (!claims(phase, route.pattern)) return;
      if (route.family === START_FAMILY) {
        throw new Error(`Route ${route.pattern} is already a Start route`);
      }
      const other = claimed.get(index);
      if (other) {
        throw new Error(
          `Start phases ${other} and ${phase.id} both claim ${route.pattern}`
        );
      }
      claimed.set(index, phase.id);
      count += 1;
    });
    if (count === 0) {
      throw new Error(`Start phase ${phase.id} claims no gateway route`);
    }
  }
  return routes.map((route, index) => {
    const phase = claimed.get(index);
    if (!phase) return route;
    return {
      ...route,
      family: START_FAMILY,
      previous: route.family,
      phase,
    };
  });
}
