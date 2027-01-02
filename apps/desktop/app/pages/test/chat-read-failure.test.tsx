import { expect, test } from 'bun:test';
import { renderToString } from 'react-dom/server';
import { ApiError } from '../src/ui/api';
import { en, vi } from '../src/ui/app/texts/chat';
import { I18nProvider } from '../src/ui/i18n';
import { ReadFailure } from '../src/ui/routes/chat/read-failure';

const before = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
function show(code: string) {
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language: 'en' },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <ReadFailure error={new ApiError(code)} isBusy={false} again={() => {}} />
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (before) Object.defineProperty(globalThis, 'navigator', before);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
}

test('an engine that is not there yet is told calmly, with a button', () => {
  const html = show('offline');
  expect(html).toContain(en['chat.app.why.offline']);
  expect(html).toContain('role="status"');
  expect(html).not.toContain('couldn’t be read');
  expect(html).toMatch(/<button[^>]*>.*Try again/);
  expect(vi['chat.app.why.offline']).toBe('AI chưa sẵn sàng. Hãy thử lại.');
});

test('chats that were refused for another reason still say so, with the button', () => {
  const html = show('unprotected');
  expect(html).toContain('role="alert"');
  expect(html).toContain('Your chats couldn’t be read');
  expect(html).toMatch(/<button[^>]*>.*Try again/);
});
