import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import {
  APP_CHOICES,
  type ChoicesState,
  choicesOf,
  USUAL_LOCAL,
} from '../../src/shared/choices/calls';
import ContactsSettings from '../src/ui/app/settings/contacts';
import { en, vi } from '../src/ui/app/texts/contacts-settings';
import { I18nProvider } from '../src/ui/i18n';

const draw = (state: ChoicesState, language = 'en') => {
  const client = new QueryClient();
  client.setQueryData(['app-choices', 'state'], state);
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ContactsSettings />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};

test('without an account the page asks to sign in and shows only the order', () => {
  const html = draw({ signedIn: false, known: null, here: USUAL_LOCAL });
  expect(html).toContain('Sign in');
  expect(html.split('role="combobox"').length).toBe(2);
  expect(html).toContain(`aria-label="${en['choices.contacts.order']}"`);
  expect(html).not.toContain(en['choices.contacts.link']);
});

test('with an account every choice has its row and a named select', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({ signedIn: true, known: null, here: USUAL_LOCAL }, language);
    for (const choice of choicesOf('contacts'))
      expect(html).toContain(
        `aria-label="${words[`choices.${choice}` as keyof typeof en]}"`
      );
    expect(html).toContain(words['contactsSettings.elsewhere']);
  }
});

test('every value of Contacts has a name, and no two of one choice are alike', () => {
  for (const words of [en, vi])
    for (const choice of choicesOf('contacts')) {
      const names = APP_CHOICES[choice].map(
        (value) => words[`choices.value.${value}` as keyof typeof en]
      );
      expect(names.every(Boolean)).toBe(true);
      expect(new Set(names).size).toBe(names.length);
    }
});
