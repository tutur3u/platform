/** Commands that share the bar beside Archive, most used first. */
const RANKED = [
  'reply',
  'trash',
  'reply_all',
  'forward',
  'read',
  'star',
  'labels',
  'preferences',
] as const;

/** Reading order on the bar and in More. */
const ORDER = [
  'reply',
  'reply_all',
  'forward',
  'read',
  'star',
  'labels',
  'preferences',
  'trash',
] as const;

export type MailThreadBarCommand = (typeof RANKED)[number];

export type MailThreadBarPlan = {
  bar: MailThreadBarCommand[];
  labelled: boolean;
  more: MailThreadBarCommand[];
};

/** Side padding of the bar's row plus the bar's own padding, in pixels. */
const CHROME = 36;
const GAP = 4;
/** Room for the words "Archive" and "Reply" beside their icons. */
const LABELS = 160;

/**
 * Splits an open conversation's commands between the floating bar and its
 * More menu, so each command has exactly one home at every width. `width` is
 * null until the bar is measured, which plans for a phone.
 */
export function mailThreadBarPlan({
  available,
  control = 32,
  fixed,
  width,
}: {
  available: ReadonlySet<MailThreadBarCommand>;
  /** Width of one icon button, larger on touch screens. */
  control?: number;
  /** Buttons that always show: Back, Archive, More and any extra. */
  fixed: number;
  width: number | null;
}): MailThreadBarPlan {
  const room = (width ?? 360) - CHROME + GAP;
  const slots = Math.max(1, Math.floor(room / (control + GAP)) - fixed);
  const ranked = RANKED.filter((command) => available.has(command));
  const onBar = new Set(ranked.slice(0, slots));
  const bar = ORDER.filter((command) => onBar.has(command));
  return {
    bar,
    labelled: room >= (fixed + bar.length) * (control + GAP) + LABELS,
    more: ORDER.filter(
      (command) => available.has(command) && !onBar.has(command)
    ),
  };
}
