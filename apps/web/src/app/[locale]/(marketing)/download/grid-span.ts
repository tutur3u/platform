// The platform grid is 1 column on phones, 2 from `sm` and 3 from `lg`. The
// recommended platform is pulled out first, so the card count varies by
// device; the last card stretches over whatever a partial final row leaves
// empty, so every row ends flush.
export const GRID_COLUMNS = { sm: 2, lg: 3 } as const;

export function lastCardSpan(count: number, columns: number) {
  const remainder = count % columns;
  return remainder === 0 ? 1 : columns - remainder + 1;
}

const SM_SPAN: Record<number, string> = { 1: '', 2: 'sm:col-span-2' };
const LG_SPAN: Record<number, string> = {
  1: 'lg:col-span-1',
  2: 'lg:col-span-2',
  3: 'lg:col-span-3',
};

// Class names for card `index` of `count`; only the last card ever spans.
export function gridSpanClass(index: number, count: number) {
  if (count === 0 || index !== count - 1) return '';
  const sm = lastCardSpan(count, GRID_COLUMNS.sm);
  const lg = lastCardSpan(count, GRID_COLUMNS.lg);
  // `lg:col-span-1` resets an inherited `sm:col-span-2`; skip it otherwise.
  const lgClass = lg === 1 && sm === 1 ? '' : LG_SPAN[lg];
  return [SM_SPAN[sm], lgClass].filter(Boolean).join(' ');
}
