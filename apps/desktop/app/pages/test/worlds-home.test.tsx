import { expect, test } from 'bun:test';
import { parseHTML } from 'linkedom';
import { renderToString } from 'react-dom/server';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { WorldsHome } from '../src/ui/routes/worlds/home';

test('Worlds holds the EduFest hall, and leads on to the website', () => {
  // The provider sets the document language during render, even on the server.
  const page = parseHTML('<html><body></body></html>');
  const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  const priorPage = Object.getOwnPropertyDescriptor(globalThis, 'document');
  let html: string;
  try {
    Object.defineProperty(globalThis, 'navigator', {
      configurable: true,
      value: { language: 'en' },
    });
    Object.defineProperty(globalThis, 'document', {
      configurable: true,
      value: page.document,
    });
    html = renderToString(
      <I18nProvider>
        <WorldsHome />
      </I18nProvider>
    );
    expect(page.document.documentElement.lang).toBe('en');
  } finally {
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else Reflect.deleteProperty(globalThis, 'navigator');
    if (priorPage) Object.defineProperty(globalThis, 'document', priorPage);
    else Reflect.deleteProperty(globalThis, 'document');
  }
  const { document } = parseHTML(`<!doctype html><body>${html}</body>`);
  const open = [...document.querySelectorAll('button')].map((button) =>
    button.textContent?.trim()
  );
  expect(open).toEqual([en['showcase.open']]);
  const link = document.querySelector('a');
  expect(link?.getAttribute('href')).toBe('https://tuturuuu.com/worlds');
  expect(link?.getAttribute('target')).toBe('_blank');
});
