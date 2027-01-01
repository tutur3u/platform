import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import {
  ALL_CHOICES,
  type ChoicesState,
  type ChoosingApp,
  choicesOf,
  macChoicesOf,
  USUAL_LOCAL,
} from '../../src/shared/choices/calls';
import { useAppChoices } from '../src/ui/app/choices/choices-api';
import CalendarSettings from '../src/ui/app/settings/calendar';
import ContactsSettings from '../src/ui/app/settings/contacts';
import * as choices from '../src/ui/app/texts/choices';
import * as contacts from '../src/ui/app/texts/contacts-settings';
import { I18nProvider } from '../src/ui/i18n';
import { drawn, pretendApp } from './pretend-app';

const { answer, settle } = pretendApp('choices.setHere');
const KEY = ['app-choices', 'state'];
const nobody: ChoicesState = {
  ...{ signedIn: false, known: null },
  here: { ...USUAL_LOCAL, 'calendar.hours': '12', 'contacts.order': 'last' },
};
const anna: ChoicesState = {
  ...{ signedIn: true, known: { 'calendar.lunar': 'yes' } },
  here: nobody.here,
};
const WORDS: Record<'en' | 'vi', Record<string, string>> = {
  en: { ...choices.en, ...contacts.en },
  vi: { ...choices.vi, ...contacts.vi },
};
const PAGES = { calendar: CalendarSettings, contacts: ContactsSettings };

function draw(app: keyof typeof PAGES, state: ChoicesState, language: string) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language, onLine: false },
  });
  const client = new QueryClient();
  client.setQueryData(KEY, state);
  const Settings = PAGES[app];
  return renderToString(
    <I18nProvider>
      <QueryClientProvider client={client}>
        <Settings />
      </QueryClientProvider>
    </I18nProvider>
  );
}
/** The buttons of the lists, by their name. */
const list = (html: string, label: string) =>
  [...html.matchAll(/<button[^>]*role="combobox"[^>]*>/g)]
    .map(([button]) => button)
    .find((button) => button.includes(`aria-label="${label}"`));

test('signed out, Calendar and Contacts have choices that work, and one line about the account', () => {
  for (const language of ['en', 'vi'] as const)
    for (const app of ['calendar', 'contacts'] as const) {
      const words = WORDS[language];
      const html = draw(app, nobody, language);
      const mine = macChoicesOf(app);
      expect(mine.length).toBeGreaterThan(0);
      for (const choice of mine) {
        const button = list(html, words[`choices.${choice}`]!);
        expect(button).toBeDefined();
        expect(button).not.toContain(' disabled=""');
      }
      const here = html.indexOf(words['choices.here']!);
      const account = html.indexOf(words['choices.signIn']!);
      expect(here).toBeGreaterThan(-1);
      expect(account).toBeGreaterThan(html.indexOf(`id="${app}-account"`));
      expect(account).toBeGreaterThan(here);
      expect(html.split(`${words['choices.signInNow']}</button>`).length).toBe(2);
      // What only an account has is not there as if it could be used.
      for (const choice of choicesOf(app))
        expect(html).not.toContain(words[`choices.${choice}`]);
    }
});

test('signed in, the same choices of this Mac stay, above those of the account', () => {
  for (const app of ['calendar', 'contacts'] as const) {
    const html = draw(app, anna, 'en');
    for (const choice of macChoicesOf(app))
      expect(list(html, WORDS.en[`choices.${choice}`]!)).not.toContain(
        ' disabled=""'
      );
    for (const choice of choicesOf(app))
      expect(html.indexOf(WORDS.en[`choices.${choice}`]!)).toBeGreaterThan(
        html.indexOf(`id="${app}-account"`)
      );
  }
});

test('every value has a name in both languages, and no two of one choice are alike', () => {
  for (const words of Object.values(WORDS))
    for (const app of ['calendar', 'contacts'] as const)
      for (const choice of macChoicesOf(app)) {
        const names = ALL_CHOICES[choice].map(
          (value) => words[`choices.value.${value}`]
        );
        expect(names.every(Boolean)).toBe(true);
        expect(new Set(names).size).toBe(names.length);
      }
});

test('Calendar can open with one day, in both languages', () => {
  expect(ALL_CHOICES['calendar.view']).toContain('day');
  expect(WORDS.en['choices.value.day']).toBe('Day');
  expect(WORDS.vi['choices.value.day']).toBe('Ngày');
});

test('a choice of this Mac is saved here, with an account and without one', async () => {
  for (const [at, state] of [nobody, anna].entries()) {
    const look = drawn(KEY, state, () =>
      useAppChoices('calendar' satisfies ChoosingApp)
    );
    expect(look().valueOf('calendar.hours')).toBe('12');
    expect(look().isReady('calendar.hours')).toBe(true);
    look().choose('calendar.hours', '24');
    await settle();
    expect(look().valueOf('calendar.hours')).toBe('24');
    expect(look().isSaving('calendar.hours')).toBe(true);
    await answer(at, {
      ok: true,
      value: { ...state.here, 'calendar.hours': '24' },
    });
    expect(look().valueOf('calendar.hours')).toBe('24');
    expect(look().isSaving('calendar.hours')).toBe(false);
  }
});

test('with an account, only what it doesn’t have comes from this Mac', () => {
  const state = { ...anna, known: { 'tasks.volume': 'bold' } as const };
  const look = drawn(KEY, state, () => useAppChoices('tasks'));
  expect(look().valueOf('tasks.volume')).toBe('bold');
  // Not known is not the same as what this Mac has.
  expect(look().valueOf('tasks.sounds')).toBeUndefined();
  expect(look().valueOf('contacts.order')).toBe('last');
});
