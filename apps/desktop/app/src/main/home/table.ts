import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Home, Target } from './home.ts';

const FAILED: OwnAnswer = { ok: false, why: 'failed' };

/** Exactly these fields, all of them texts. Null for anything else. */
function fields(
  value: unknown,
  ...names: string[]
): Record<string, string> | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  const given = Object.entries(value);
  const isRight =
    given.length === names.length &&
    given.every(
      ([name, one]) => names.includes(name) && typeof one === 'string'
    );
  return isRight ? Object.fromEntries(given) : null;
}

/**
 * What the page of Home may ask. It names a row or a place and never an
 * address. A new name or field needs a security review.
 */
export const homeTable = (
  /** Null while the switch in Labs is off. Then nothing is answered. */
  now: () => Pick<Home, 'state' | 'look' | 'target' | 'see'> | null,
  /** Builds the address and opens it. False if that did not work. */
  open: (target: Target | 'website') => boolean,
  openHabits: () => boolean = () => false
): OwnTable => ({
  names: ['home.state', 'home.refresh', 'home.open'],
  afterClick: ['home.open'],
  run(name, value) {
    const home = now();
    if (!home) return FAILED;
    if (name === 'home.open') {
      const row = fields(value, 'what', 'key');
      const place = fields(value, 'see');
      // The website's Home needs nothing of what this one knows.
      if (place?.see === 'habits')
        return openHabits() ? { ok: true, value: null } : FAILED;
      const seen = place?.see === 'website' ? place.see : home.see(place?.see);
      const target = row ? home.target(row.what, row.key) : seen;
      return target && open(target) ? { ok: true, value: null } : FAILED;
    }
    if (!fields(value)) return FAILED;
    if (name === 'home.state') return { ok: true, value: home.state };
    if (name !== 'home.refresh') return FAILED;
    // Its answer comes by `home.state`, so nobody waits here.
    void home.look();
    return { ok: true, value: null };
  },
});
