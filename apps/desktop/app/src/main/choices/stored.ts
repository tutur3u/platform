import {
  APP_CHOICES,
  type AppChoice,
  type AppChoices,
  isValueOf,
  type ValueOf,
} from '../../shared/choices/calls.ts';
import { putAccountAt, readAccountAt, type Web } from '../account-web.ts';
import type { Found, KnownChoices } from './known.ts';

type Language = 'en' | 'vi';
type Rule<Name extends AppChoice> = {
  /** What the account calls it. */
  name: string;
  /** What the account holds for each value. The website writes the same. */
  stored: Record<ValueOf<Name>, string>;
  /** Without anything in the account, as on the website. */
  usual(language: Language): ValueOf<Name>;
};

const YES_NO = { yes: 'true', no: 'false' };
const RULES: { [Name in AppChoice]: Rule<Name> } = {
  'tasks.sendKey': {
    name: 'TASK_SUBMIT_SHORTCUT',
    stored: { enter: 'enter', 'cmd-enter': 'cmd_enter' },
    usual: () => 'enter',
  },
  'tasks.drafts': {
    name: 'TASK_DRAFT_MODE_ENABLED',
    stored: YES_NO,
    usual: () => 'no',
  },
  'tasks.reviewDates': {
    name: 'TASKS_SHOW_REVIEW_DUE_DATES',
    stored: YES_NO,
    usual: () => 'no',
  },
  'tasks.sounds': {
    name: 'TASK_SOUND_EFFECTS_ENABLED',
    stored: YES_NO,
    usual: () => 'yes',
  },
  'tasks.volume': {
    name: 'TASK_SOUND_EFFECTS_VOLUME',
    stored: { soft: '15', balanced: '35', lively: '60', bold: '85' },
    usual: () => 'balanced',
  },
  'calendar.lunar': {
    name: 'SHOW_LUNAR_CALENDAR',
    stored: YES_NO,
    usual: (language) => (language === 'vi' ? 'yes' : 'no'),
  },
  'contacts.link': {
    name: 'USERS_DATABASE_DEFAULT_LINK_STATUS',
    stored: { everybody: 'all', linked: 'linked', virtual: 'virtual' },
    usual: () => 'everybody',
  },
  'contacts.groups': {
    name: 'USERS_DATABASE_DEFAULT_GROUP_MEMBERSHIP',
    stored: {
      ...{ 'any-groups': 'all', 'some-group': 'at-least-one' },
      ...{ 'one-group': 'exactly-one', 'no-group': 'none' },
    },
    usual: () => 'any-groups',
  },
  'contacts.attention': {
    name: 'USER_FEEDBACK_REQUIRE_ATTENTION_COLOR',
    stored: {
      ...{ red: 'RED', orange: 'ORANGE', yellow: 'YELLOW', green: 'GREEN' },
      ...{ blue: 'BLUE', purple: 'PURPLE', pink: 'PINK' },
      ...{ indigo: 'INDIGO', cyan: 'CYAN', gray: 'GRAY' },
    },
    usual: () => 'orange',
  },
};

const addressOf = (choice: AppChoice) =>
  `/api/v1/users/me/configs/${RULES[choice].name}` as const;

/** Null for a stored text that is none of the values. It never leaves here. */
export async function readChoice<Name extends AppChoice>(
  web: Web,
  choice: Name,
  language: Language
): Promise<Found> {
  const answer = await readAccountAt(web, addressOf(choice));
  const { value } = (answer ?? {}) as { value?: unknown };
  const { stored, usual }: Rule<Name> = RULES[choice];
  if (value === null || value === '')
    return { value: usual(language), isSet: false };
  if (typeof value !== 'string') throw new Error('Not an answer');
  const values: readonly ValueOf<Name>[] = APP_CHOICES[choice];
  const known = values.find((one) => stored[one] === value);
  return known === undefined ? null : { value: known, isSet: true };
}

export const writeChoice = <Name extends AppChoice>(
  web: Web,
  choice: Name,
  value: ValueOf<Name>
): Promise<void> => {
  const { stored }: Rule<Name> = RULES[choice];
  return putAccountAt(web, addressOf(choice), { value: stored[value] });
};

/** What the file of this app holds. A value it doesn't know isn't known. */
export function readKnown(saved: unknown): KnownChoices | null {
  if (typeof saved !== 'object' || saved === null) return null;
  const known: Partial<Record<AppChoice, string>> = {};
  for (const choice of Object.keys(APP_CHOICES) as AppChoice[]) {
    const value = (saved as Record<string, unknown>)[choice];
    if (isValueOf(choice, value)) known[choice] = value;
  }
  const { unset: names } = saved as { unset?: unknown };
  const unset = Array.isArray(names)
    ? (Object.keys(known) as AppChoice[]).filter((one) => names.includes(one))
    : [];
  return { ...(known as AppChoices), ...(unset.length > 0 && { unset }) };
}
