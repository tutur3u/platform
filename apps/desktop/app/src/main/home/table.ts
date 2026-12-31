import type { OwnAnswer } from '../../shared/own-calls.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import { HOME_MORE } from '../../shared/home.ts';
import type { Home, Target } from './home.ts';

const FAILED: OwnAnswer = { ok: false, why: 'failed' };
/** As long as the field allows. */
const MOST_TYPED = 200;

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
  now: () => Pick<
    Home,
    | 'state'
    | 'look'
    | 'again'
    | 'find'
    | 'want'
    | 'layoutScope'
    | 'target'
    | 'see'
  > | null,
  /** Builds the address and opens it. False if that did not work. */
  open: (target: Target | 'website') => boolean,
  openHabits: () => boolean = () => false
): OwnTable => ({
  names: [
    ...['home.state', 'home.refresh', 'home.open', 'home.again'],
    ...['home.find', 'home.want'],
  ],
  afterClick: ['home.open', 'home.again'],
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
    if (name === 'home.find') {
      const asked = fields(value, 'session', 'typed');
      // A page of an earlier visit finds nothing of this one.
      if (!asked || asked.session !== home.layoutScope?.session) return FAILED;
      const { typed = '' } = asked;
      const found = typed.length <= MOST_TYPED ? home.find(typed) : null;
      return found ? { ok: true, value: found } : FAILED;
    }
    if (name === 'home.want') {
      const asked = fields(value, 'session', 'what');
      if (!asked || asked.session !== home.layoutScope?.session) return FAILED;
      // All that the widgets on Home need now, in the order of the list.
      const what = HOME_MORE.filter((one) =>
        asked.what?.split(',').includes(one)
      );
      if (what.join() !== asked.what) return FAILED;
      home.want(what);
      return { ok: true, value: null };
    }
    if (!fields(value)) return FAILED;
    if (name === 'home.state') return { ok: true, value: home.state };
    // The answer of both comes by `home.state`, so nobody waits here.
    if (name === 'home.again') void home.again();
    else if (name === 'home.refresh') void home.look();
    else return FAILED;
    return { ok: true, value: null };
  },
});
