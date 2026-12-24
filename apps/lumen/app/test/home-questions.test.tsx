import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import type { DataQuestion } from '../src/questions/types';
import { browserPage, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const QUESTIONS: DataQuestion[] = ['What stands out?', 'Who rows on Tuesdays?', 'What is VK-8812 for?', 'Which one is right?'].map((text, n) => ({ id: String(n), text, from: ['1'], files: true, names: ['Register'] }));

test('Home shows the first questions, and none where the card of an import has its own', async () => {
  const [{ HomeQuestions }, { I18nProvider }, { dataQuestionsQuery }, { importResultQuery }] = await Promise.all([import('../src/ui/routes/home/questions'), import('../src/ui/i18n'), import('../src/ui/mind-api'), import('../src/ui/import-api')]);
  const shown = (questions: DataQuestion[], card?: { questions: DataQuestion[] } | null) => {
    const client = new QueryClient();
    client.setQueryData(dataQuestionsQuery('en', undefined).queryKey, questions);
    if (card !== undefined) client.setQueryData(importResultQuery.queryKey, { result: card } as never);
    return renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider><HomeQuestions /></I18nProvider></QueryClientProvider>);
  };
  const html = shown(QUESTIONS, null);
  // Each has one button to ask it and one to take it away, the heading folds them, and one opens the walk through the data.
  expect(html.match(/<button/g)).toHaveLength(8);
  expect(html).toContain('Explore this data');
  expect(html.match(/aria-label="Remove this question: /g)).toHaveLength(3);
  for (const text of ['Questions from your data', 'Who rows on Tuesdays?', 'from 1 file: Register']) expect(html).toContain(text);
  expect(html).not.toContain('Which one is right?');
  expect(shown(QUESTIONS, { questions: [] })).toContain('What stands out?');
  // Not known yet whether there is a card, a card with questions, or nothing to ask.
  for (const none of [shown(QUESTIONS), shown(QUESTIONS, { questions: QUESTIONS }), shown([], null)]) expect(none).toBe('');
});

test('the questions can be folded away on Home, and stay so until the heading is pressed again', async () => {
  const [{ HomeQuestions }, { I18nProvider }, { dataQuestionsQuery }, { importResultQuery }] = await Promise.all([import('../src/ui/routes/home/questions'), import('../src/ui/i18n'), import('../src/ui/mind-api'), import('../src/ui/import-api')]);
  const kept = new Map<string, string>();
  const before = Object.getOwnPropertyDescriptor(globalThis, 'localStorage');
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => { kept.set(key, value); } } });
  /** Opens Home, presses the heading so many times, and leaves again. */
  const home = async (presses: number) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, enabled: false } } });
    client.setQueryData(dataQuestionsQuery('en', undefined).queryKey, QUESTIONS);
    client.setQueryData(importResultQuery.queryKey, { result: null } as never);
    const place = page.document.createElement('div');
    page.document.body.append(place);
    const root = createRoot(place as unknown as Element);
    await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><HomeQuestions /></I18nProvider></QueryClientProvider>));
    const heading = () => place.querySelector('h2 button') as unknown as HTMLButtonElement;
    for (let n = 0; n < presses; n += 1) await act(async () => { heading().click(); });
    const seen = [place.textContent ?? '', heading().getAttribute('aria-expanded')] as const;
    await act(async () => { root.unmount(); place.remove(); });
    client.clear();
    await rest();
    return seen;
  };
  try {
    expect((await home(0))[0]).toContain('Who rows on Tuesdays?');
    for (const presses of [1, 0]) expect(await home(presses)).toEqual(['Questions from your data', 'false']);
    const [text, open] = await home(1);
    expect([text.includes('Who rows on Tuesdays?'), open]).toEqual([true, 'true']);
  } finally { if (before) Object.defineProperty(globalThis, 'localStorage', before); else Reflect.deleteProperty(globalThis, 'localStorage'); }
});

test('questions that are folded away are not asked for until the heading is pressed', async () => {
  const [{ HomeQuestions }, { I18nProvider }, { importResultQuery }] = await Promise.all([import('../src/ui/routes/home/questions'), import('../src/ui/i18n'), import('../src/ui/import-api')]);
  const before = [Object.getOwnPropertyDescriptor(globalThis, 'localStorage'), globalThis.fetch] as const;
  Object.defineProperty(globalThis, 'localStorage', { configurable: true, writable: true, value: { getItem: (key: string) => key === 'lumen.homeQuestionsFolded' ? 'true' : null, setItem: () => {} } });
  const asked: string[] = [];
  globalThis.fetch = (async (url: unknown) => { asked.push(String(url)); await Bun.sleep(20); return Response.json(QUESTIONS); }) as unknown as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  client.setQueryData(importResultQuery.queryKey, { result: null } as never);
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  try {
    await act(async () => { root.render(<QueryClientProvider client={client}><I18nProvider><HomeQuestions /></I18nProvider></QueryClientProvider>); await Bun.sleep(30); });
    expect([place.textContent, asked.filter((url) => url.includes('questions'))]).toEqual(['Questions from your data', []]);
    // The heading keeps its place while they are read.
    await act(async () => { (place.querySelector('h2 button') as unknown as HTMLButtonElement).click(); });
    expect(place.textContent).toContain('Questions from your data');
    await act(async () => { for (let tries = 0; tries < 200 && !place.textContent?.includes('Who rows'); tries += 1) await Bun.sleep(20); });
    expect(place.textContent).toContain('Who rows on Tuesdays?');
    expect(asked.filter((url) => url.includes('questions'))).toHaveLength(1);
  } finally {
    await act(async () => { root.unmount(); place.remove(); });
    client.clear();
    await rest();
    if (before[0]) Object.defineProperty(globalThis, 'localStorage', before[0]); else Reflect.deleteProperty(globalThis, 'localStorage');
    globalThis.fetch = before[1];
  }
});
