import { afterAll, beforeAll, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { RelevanceChange } from '../src/ui/components/record-history';
import { I18nProvider } from '../src/ui/i18n';

// The page words its labels in the browser's language, which a test run does not have.
const original = { document: globalThis.document, language: Object.getOwnPropertyDescriptor(navigator, 'language') };
beforeAll(() => {
  Object.defineProperty(navigator, 'language', { value: 'en', configurable: true });
  globalThis.document = { documentElement: {} } as Document;
});
afterAll(() => {
  globalThis.document = original.document;
  if (original.language) Object.defineProperty(navigator, 'language', original.language); else Reflect.deleteProperty(navigator, 'language');
});

/** Newest first, as the history gives them. */
const said = (...scores: (number | null)[]) => renderToStaticMarkup(<I18nProvider><RelevanceChange versions={scores.map((score) => ({ score }))} /></I18nProvider>).split(/<[^>]+>/).join('');

test('relevance is told in words, from the oldest to the newest, and only when it changed', () => {
  expect(said(0.58, 0.6, 0.62)).toBe('Relevance: 62% → 58%');
  expect(said(0.58, null, 0.62, null)).toBe('Relevance: 62% → 58%');
  for (const same of [[], [0.62], [0.62, 0.62], [0.621, 0.619], [null, 0.62]]) expect(said(...same)).toBe('');
});
