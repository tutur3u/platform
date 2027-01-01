/** What a person closed, folded or turned on. Each stays so on this Mac. */
export const KEPT = [
  'notice.trying',
  // Each group of the list, and Lumen inside the apps.
  ...(['fold.tuturuuu', 'fold.account', 'fold.ai'] as const),
  ...(['fold.apps', 'fold.lumen', 'fold.activity'] as const),
  // Chat opens with its thinking and tool details shown.
  'chat.details',
] as const;
export type KeptName = (typeof KEPT)[number];
/** Only what somebody chose. What is missing is as it comes. */
export type Kept = Readonly<Partial<Record<KeptName, boolean>>>;

export const isKeptName = (value: unknown): value is KeptName =>
  KEPT.some((name) => name === value);

/** The known names with a clear yes or no. Everything else is left out. */
export const keptIn = (value: unknown): Kept =>
  typeof value === 'object' && value !== null
    ? Object.fromEntries(
        KEPT.flatMap((name) => {
          const it = Object.getOwnPropertyDescriptor(value, name)?.value;
          return typeof it === 'boolean' ? [[name, it]] : [];
        })
      )
    : {};
