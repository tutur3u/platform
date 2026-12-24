import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatScope, ChatTurn } from '../src/chat/types';
import type { DataQuestion } from '../src/questions/types';
import { browserPage, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

test('questions under an answer name their files, and one that is chosen goes to the box of this chat', async () => {
  const [{ NextQuestions }, { I18nProvider }, { nextQuestionsQuery }] = await Promise.all([import('../src/ui/components/next-questions'), import('../src/ui/i18n'), import('../src/ui/mind-api')]);
  const question: DataQuestion = { id: '1', text: 'Which one is right?', from: ['1'], files: true, names: ['Register'] };
  const show = async (questions: DataQuestion[], scope: ChatScope = { kind: 'all' }) => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
    client.setQueryData(nextQuestionsQuery('en', 'one', scope).queryKey, questions);
    const place = page.document.createElement('div');
    page.document.body.append(place);
    const root = createRoot(place as unknown as Element);
    const chosen: string[] = [];
    await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><NextQuestions turn={{ id: 'one', sources: [{}] } as ChatTurn} scope={scope} onChoose={(text) => chosen.push(text)} /></I18nProvider></QueryClientProvider>));
    const button = place.querySelector('li button') as unknown as HTMLButtonElement | null;
    if (button) await act(async () => { button.click(); });
    const seen = [place.innerHTML, chosen] as const;
    await act(async () => { root.unmount(); place.remove(); });
    client.clear();
    await rest();
    return seen;
  };
  const [html, chosen] = await show([question]);
  for (const text of ['More to ask about these records', 'from 1 file: Register', 'Remove this question: Which one is right?']) expect(html).toContain(text);
  expect(chosen).toEqual(['Which one is right?']);
  expect(await show([])).toEqual(['', []]);
});

test('when the chat is limited to other datasets, what stood there goes and is asked for again', async () => {
  const [{ NextQuestions }, { I18nProvider }] = await Promise.all([import('../src/ui/components/next-questions'), import('../src/ui/i18n')]);
  const usual = globalThis.fetch;
  const answers: DataQuestion[][] = [[{ id: '1', text: 'What about the outside?', from: ['1'], files: true, names: ['Register'] }], []];
  let asked = 0;
  globalThis.fetch = (async (url: unknown) => String(url).includes('turn=one') ? Response.json(answers[asked++] ?? []) : Response.json({})) as unknown as typeof fetch;
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  const place = page.document.createElement('div');
  page.document.body.append(place);
  const root = createRoot(place as unknown as Element);
  const show = (scope: ChatScope) => act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><NextQuestions turn={{ id: 'one', sources: [{}] } as ChatTurn} scope={scope} onChoose={() => {}} /></I18nProvider></QueryClientProvider>));
  const until = (done: () => boolean) => act(async () => { for (let tries = 0; tries < 200 && !done(); tries += 1) await Bun.sleep(20); });
  try {
    await show({ kind: 'all' });
    await until(() => place.innerHTML.includes('What about the outside?'));
    expect(place.innerHTML).toContain('What about the outside?');
    await show({ kind: 'collections', ids: ['inside'] });
    expect(place.innerHTML).not.toContain('What about the outside?');
    await until(() => asked === 2);
    expect([asked, place.innerHTML]).toEqual([2, '']);
  } finally {
    await act(async () => { root.unmount(); place.remove(); });
    client.clear();
    await rest();
    globalThis.fetch = usual;
  }
});
