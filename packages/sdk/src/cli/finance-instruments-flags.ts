import type { FlagValue } from './args';
import { argumentFlags } from './argument-flags';
import { instrumentActions } from './finance-instruments-actions';

/**
 * Every option `ttr finance instruments` reads. Elsewhere its own ones stay
 * unknown, so a mistyped `--date` on another command is refused, not ignored.
 */
export const instrumentArgumentFlags: ReadonlySet<string> = new Set([
  ...argumentFlags,
  ...Object.values(instrumentActions).flatMap(({ options }) => options.flat()),
]);

// An option typed without a usable value is refused, not taken as left out.

export function strFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  for (const name of names) {
    const val = flags[name];
    if (val === undefined) continue;
    if (typeof val === 'string' && val.trim().length > 0) return val.trim();
    throw new Error(`Pass a value to --${name}.`);
  }
  return undefined;
}

export function boolFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  for (const name of names) {
    const val = flags[name];
    if (val === undefined || val === 'false') continue;
    if (val === true || val === 'true') return true;
    throw new Error(`Pass --${name} without a value.`);
  }
  return false;
}

export function numFlag(flags: Record<string, FlagValue>, ...names: string[]) {
  const raw = strFlag(flags, ...names);
  if (raw === undefined) return undefined;
  const n = Number(raw);
  if (!Number.isFinite(n)) {
    throw new Error(`Expected a number for --${names[0]}.`);
  }
  return n;
}

/** Tiers are shown from T1, and sent from 0. */
export function tierFlag(flags: Record<string, FlagValue>) {
  const raw = strFlag(flags, 'tier');
  if (raw === undefined) return undefined;
  const tier = /^t?([1-9]|10)$/iu.exec(raw)?.[1];
  if (!tier) {
    throw new Error('Use --tier T1, T2 and so on, as the rate table shows it.');
  }
  return Number(tier) - 1;
}

export function pricePaidFlag(flags: Record<string, FlagValue>) {
  const raw = strFlag(flags, 'price-paid');
  if (raw === undefined) return undefined;
  const total = /^\d+$/u.test(raw) ? Number(raw) : 0;
  if (!Number.isSafeInteger(total) || total < 1) {
    throw new Error(
      '--price-paid must be the total paid for the lot, as a whole number.'
    );
  }
  return total;
}

const LINK_ROLES = {
  coupon: 'coupon',
  deposit: 'purchase_in',
  purchase: 'purchase_out',
} as const;

/** The entries of one link. One transaction is for one kind of entry. */
export function linkedEntries(
  given: Record<keyof typeof LINK_ROLES, string | undefined>
) {
  const kinds = (Object.keys(LINK_ROLES) as (keyof typeof LINK_ROLES)[]).filter(
    (kind) => given[kind]
  );
  const [kind] = kinds;
  if (!kind || kinds.length > 1) {
    throw new Error(
      'Use one of --purchase <lot-ids>, --deposit <lot-ids> and --coupon <coupon-ids>, with commas between ids.'
    );
  }
  return {
    entry_ids: given[kind]!.split(',').map((id) => id.trim()),
    role: LINK_ROLES[kind],
  };
}
