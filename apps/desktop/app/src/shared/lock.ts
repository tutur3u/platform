/** Minutes away until the app locks. 0: as soon as another app is in front. */
export const TIMES = [
  ...[0, 1, 5, 15, 60],
  ...[120, 240, 480, 720, 1440],
] as const;
/** A day. Nobody can choose a longer time. */
export const LONGEST = 1440;

/** Any whole minute up to a day, so also one that somebody typed. */
export const isLockTime = (value: unknown): value is number =>
  Number.isInteger(value) &&
  (value as number) >= 0 &&
  (value as number) <= LONGEST;

/** "2 hours 30 minutes", for the menu, the settings and the box of macOS. */
export function lockSpan(after: number, language: 'en' | 'vi'): string {
  const parts = [
    { n: Math.floor(after / 60), en: 'hour', vi: 'giờ' },
    { n: after % 60, en: 'minute', vi: 'phút' },
  ];
  return parts
    .filter(({ n }) => n > 0)
    .map(({ n, en, vi }) =>
      language === 'vi' ? `${n} ${vi}` : `${n} ${en}${n === 1 ? '' : 's'}`
    )
    .join(' ');
}

/** The times to choose from, with the one that somebody typed among them. */
export const timesWith = (after: number): number[] =>
  [...new Set([...TIMES, after])].sort((a, b) => a - b);

/** What the page of the settings gets for `appLock`. Null: no lock here. */
export type AppLockSetting = {
  on: boolean;
  after: number;
  hasTouchId: boolean;
};
