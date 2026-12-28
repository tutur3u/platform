import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { ContactForm } from '../src/ui/routes/contacts/contact-form';
import { EMPTY } from '../src/ui/routes/contacts/draft';

const draw = (draft: Partial<typeof EMPTY>) => {
  // Bun has no page and no language; the texts ask for both.
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en' },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <ContactForm
          draft={{ ...EMPTY, ...draft }}
          birthdays={0}
          name={null}
          onEdit={() => {}}
        />
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};

test('no field cuts a text that is too long; the app says so on saving', () => {
  const html = draw({ name: 'Lan', company: 'Moon Rice Shop' });
  expect(html).toContain('value="Lan"');
  expect(html).toContain('value="Moon Rice Shop"');
  expect(html).not.toMatch(/maxlength/i);
});
