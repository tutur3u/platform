import { type FlagValue, InvalidFlagError } from './args';

type ActionRule = {
  /** Words after the action, such as a lot id. */
  ids: number;
  /** Names on one line mean the same option. */
  options: readonly (readonly string[])[];
};

/** Read before any certificate action runs. */
const commonOptions = new Set([
  'dry-run',
  'h',
  'help',
  'json',
  'no-update-check',
  'workspace',
  'ws',
]);

export const instrumentActions: Readonly<Record<string, ActionRule>> = {
  'products list': { ids: 0, options: [] },
  'products get': { ids: 1, options: [] },
  'products create': {
    ids: 0,
    options: [
      ['issuer', 'issuer-name'],
      ['name', 'product-name'],
      ['holding-wallet', 'wallet'],
      ['currency'],
      ['face-value'],
    ],
  },
  'series list': { ids: 0, options: [] },
  'series upsert': {
    ids: 0,
    options: [['product'], ['code', 'series'], ['dates'], ['coupon-rate']],
  },
  'rates list': { ids: 0, options: [['product']] },
  'rates get': { ids: 1, options: [] },
  'rates create': {
    ids: 0,
    options: [
      ['product'],
      ['effective', 'effective-from'],
      ['effective-to'],
      ['file'],
      ['active'],
      ['note'],
    ],
  },
  'lots list': { ids: 0, options: [['status']] },
  'lots get': { ids: 1, options: [] },
  'lots add': {
    ids: 0,
    options: [
      ['product'],
      ['qty', 'quantity'],
      ['date', 'purchase-date'],
      ['price-paid'],
      ['tier'],
      ['from-wallet'],
      ['link-from-transaction'],
      ['link-transaction'],
      ['rate-table'],
      ['series-id'],
      ['series'],
      ['coupon-anchor'],
      ['seller'],
      ['ref'],
      ['confidential'],
      ['id'],
    ],
  },
  'lots sell': {
    ids: 1,
    options: [
      ['one'],
      ['all'],
      ['date'],
      ['counterparty'],
      ['to-wallet'],
      ['received'],
      ['accept-bank-figure'],
      ['id'],
      ['yes'],
    ],
  },
  'lots void': { ids: 1, options: [['yes']] },
  'lots void-sale': { ids: 1, options: [['sale'], ['yes']] },
  'coupons list': { ids: 1, options: [] },
  'coupons add': {
    ids: 1,
    options: [
      ['date'],
      ['amount'],
      ['total'],
      ['to-wallet'],
      ['description'],
      ['id'],
    ],
  },
  'coupons void': { ids: 1, options: [['coupon'], ['yes']] },
  'coupons review': {
    ids: 1,
    options: [['coupon'], ['confirm'], ['dismiss'], ['to-wallet']],
  },
  'links add': {
    ids: 0,
    options: [
      ['purchase'],
      ['deposit'],
      ['coupon'],
      ['transaction'],
      ['replaces'],
      ['difference'],
    ],
  },
  'links remove': {
    ids: 0,
    options: [['purchase'], ['deposit'], ['coupon'], ['transaction'], ['yes']],
  },
  value: { ids: 1, options: [['on'], ['changes']] },
  optimise: {
    ids: 0,
    options: [['horizon'], ['need'], ['from'], ['alt-rate'], ['rollover']],
  },
};

/**
 * Refuses whatever the action would not read. An ignored `--qty` on a sale, or
 * a second name for one option, would record another entry than the one typed.
 */
export function refuseUnusedInput(
  flags: Record<string, FlagValue>,
  words: readonly string[]
) {
  const [section = '', sub = 'list'] = words;
  const name = Object.hasOwn(instrumentActions, section)
    ? section
    : `${section} ${sub}`;
  // An unknown action gets its own message from the command.
  if (!Object.hasOwn(instrumentActions, name)) return;
  const { ids, options } = instrumentActions[name]!;

  for (const names of [['workspace', 'ws'], ...options]) {
    const given = names.filter((option) => Object.hasOwn(flags, option));
    if (given.length > 1) {
      throw new InvalidFlagError(
        `--${given.join(' and --')} mean the same. Pass only one of them.`
      );
    }
  }
  const known = new Set(options.flat());
  for (const option of Object.keys(flags)) {
    if (known.has(option) || commonOptions.has(option)) continue;
    const list = options.map(([first]) => `--${first}`).join(', ');
    throw new InvalidFlagError(
      `"${name}" does not use --${option}, so nothing was done. ${
        list ? `It takes ${list}.` : 'It takes no options of its own.'
      }`
    );
  }
  const extra = words[name.split(' ').length + ids];
  if (extra !== undefined) {
    throw new InvalidFlagError(
      `"${name}" does not use "${extra}", so nothing was done.`
    );
  }
}
