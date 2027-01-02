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
/**
 * Only the pages of this Mac follow these. No account has a name for them, so
 * they are never asked for or sent, and work with an account and without one.
 */
export const MAC_CHOICES = {
  'calendar.firstDay': ['monday', 'sunday', 'saturday'],
  'calendar.hours': ['24', '12'],
  'calendar.view': ['day', 'week', 'month'],
  'contacts.order': ['first', 'last', 'newest'],
} as const;
export const ALL_CHOICES = { ...APP_CHOICES, ...MAC_CHOICES } as const;
export type AppChoice = keyof typeof APP_CHOICES;
export type MacChoice = keyof typeof MAC_CHOICES;
export type AnyChoice = AppChoice | MacChoice;
export type ValueOf<Name extends AnyChoice> =
  (typeof ALL_CHOICES)[Name][number];
/** One that is missing isn't known. */
export type AppChoices = { [Name in AppChoice]?: ValueOf<Name> };

/**
 * What the app itself follows on this Mac, so it works without an account too.
 * With what each of them is until somebody chooses, as on the website.
 */
export const USUAL_LOCAL = {
  'tasks.sendKey': 'enter',
  'tasks.reviewDates': 'no',
  'tasks.sounds': 'yes',
  'tasks.volume': 'balanced',
  'calendar.firstDay': 'monday',
  'calendar.hours': '24',
  'calendar.view': 'week',
  'contacts.order': 'first',
} as const satisfies { [Name in AnyChoice]?: ValueOf<Name> };
export type LocalChoice = keyof typeof USUAL_LOCAL;
export type LocalChoices = { [Name in LocalChoice]: ValueOf<Name> };
export const isLocalChoice = (name: unknown): name is LocalChoice =>
  typeof name === 'string' && Object.hasOwn(USUAL_LOCAL, name);

export const isMacChoice = (name: unknown): name is MacChoice =>
  typeof name === 'string' && Object.hasOwn(MAC_CHOICES, name);

export const CHOOSING_APPS = ['tasks', 'calendar', 'contacts'] as const;
export type ChoosingApp = (typeof CHOOSING_APPS)[number];
export const isChoosingApp = (app: unknown): app is ChoosingApp =>
  CHOOSING_APPS.some((one) => one === app);

/** In the order in which the page shows them. */
export const choicesOf = (app: ChoosingApp): AppChoice[] =>
  (Object.keys(APP_CHOICES) as AppChoice[]).filter((name) =>
    name.startsWith(`${app}.`)
  );

export const macChoicesOf = (app: ChoosingApp): MacChoice[] =>
  (Object.keys(MAC_CHOICES) as MacChoice[]).filter((name) =>
    name.startsWith(`${app}.`)
  );

export const isAppChoice = (name: unknown): name is AppChoice =>
  typeof name === 'string' && Object.hasOwn(APP_CHOICES, name);

export const isValueOf = <Name extends AnyChoice>(
  name: Name,
  value: unknown
): value is ValueOf<Name> =>
  (ALL_CHOICES[name] as readonly unknown[]).includes(value);

export type ChoicesState = {
  signedIn: boolean;
  /** What the account said last. Null if it never said anything here. */
  known: AppChoices | null;
  /** Those of this Mac. With an account only the ones that no account has count. */
  here: LocalChoices;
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
  /** Without an account, or for what only this Mac has. It needs no internet. */
  setHere: {
    given: { choice: LocalChoice; value: string };
    answer: LocalChoices;
  };
};
export type ChoicesCall = keyof ChoicesCalls;
