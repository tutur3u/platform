const YES_NO = ['yes', 'no'] as const;

/**
 * What an account can choose for Tasks, Calendar and Contacts, and the values of each.
 * Only choices that the pages of these apps read. The names are for this app
 * alone; `main/choices/stored.ts` knows what the account calls them.
 */
export const APP_CHOICES = {
  'tasks.sendKey': ['enter', 'cmd-enter'],
  'tasks.drafts': YES_NO,
  'tasks.reviewDates': YES_NO,
  'tasks.sounds': YES_NO,
  'tasks.volume': ['soft', 'balanced', 'lively', 'bold'],
  'calendar.lunar': YES_NO,
  'contacts.link': ['everybody', 'linked', 'virtual'],
  'contacts.groups': ['any-groups', 'some-group', 'one-group', 'no-group'],
  'contacts.attention': [
    ...(['red', 'orange', 'yellow', 'green', 'blue'] as const),
    ...(['purple', 'pink', 'indigo', 'cyan', 'gray'] as const),
  ],
} as const;
export type AppChoice = keyof typeof APP_CHOICES;
export type ValueOf<Name extends AppChoice> =
  (typeof APP_CHOICES)[Name][number];
/** One that is missing isn't known. */
export type AppChoices = { [Name in AppChoice]?: ValueOf<Name> };

export const CHOOSING_APPS = ['tasks', 'calendar', 'contacts'] as const;
export type ChoosingApp = (typeof CHOOSING_APPS)[number];
export const isChoosingApp = (app: unknown): app is ChoosingApp =>
  CHOOSING_APPS.some((one) => one === app);

/** In the order in which the page shows them. */
export const choicesOf = (app: ChoosingApp): AppChoice[] =>
  (Object.keys(APP_CHOICES) as AppChoice[]).filter((name) =>
    name.startsWith(`${app}.`)
  );

export const isAppChoice = (name: unknown): name is AppChoice =>
  typeof name === 'string' && Object.hasOwn(APP_CHOICES, name);

export const isValueOf = <Name extends AppChoice>(
  name: Name,
  value: unknown
): value is ValueOf<Name> =>
  (APP_CHOICES[name] as readonly unknown[]).includes(value);

export type ChoicesState = {
  signedIn: boolean;
  /** What the account said last. Null if it never said anything here. */
  known: AppChoices | null;
};
export type ChoicesLoaded = {
  known: AppChoices;
  /** The account gave no answer about these. */
  failed: AppChoice[];
};

/** What a page about the choices of an app may ask for. */
export type ChoicesCalls = {
  /** At once and without the internet. */
  state: { given: Record<never, never>; answer: ChoicesState };
  /**
   * Asks the account. `ahead`: nobody has opened the page yet, so the answer
   * stays in memory, and the sign-in is not renewed for it.
   */
  load: { given: { app: ChoosingApp; ahead?: true }; answer: ChoicesLoaded };
  set: { given: { choice: AppChoice; value: string }; answer: AppChoices };
};
export type ChoicesCall = keyof ChoicesCalls;
