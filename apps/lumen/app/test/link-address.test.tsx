import { expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import MarkdownRenderer from '../src/ui/components/markdown-renderer';
import { I18nProvider } from '../src/ui/i18n';

test('a link in an answer shows where it goes before it is opened', () => {
  const original = globalThis.document;
  const language = Object.getOwnPropertyDescriptor(navigator, 'language');
  globalThis.document = { documentElement: {} } as Document;
  Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
  try {
    const html = renderToStaticMarkup(<I18nProvider><MarkdownRenderer text="[Your plan](https://example.com/?q=private)" /></I18nProvider>);
    expect(html).toMatch(/<a [^>]*title="https:\/\/example\.com\/\?q=private"[^>]*>Your plan<\/a>/);
  } finally {
    globalThis.document = original;
    if (language) Object.defineProperty(navigator, 'language', language); else Reflect.deleteProperty(navigator, 'language');
  }
});
