import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { TooltipProvider } from '@tuturuuu/ui/tooltip';
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { ChatScope } from '../src/chat/types';
import type { DataQuestion } from '../src/questions/types';
import { browserPage, rest } from './browser-page';

const page = browserPage();
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
// A tooltip tells the page that it opens, and this page takes only events of its own.
const native = globalThis.CustomEvent;
beforeAll(() => { globalThis.CustomEvent = (page as unknown as { CustomEvent: typeof CustomEvent }).CustomEvent; });
afterAll(() => { globalThis.CustomEvent = native; });
afterEach(() => { Object.defineProperty(navigator, 'language', { value: 'en', configurable: true }); });

const QUESTIONS: DataQuestion[] = [
  { id: 'a', text: 'Who rows on Tuesdays?', from: ['1', '2', '3', '4'], files: true, names: ['Register', 'Travel <list>'] },
  { id: 'b', text: 'What is VK-8812 for?', from: ['1'], files: true, names: ['Offer'], part: true },
  { id: 'c', text: 'Which one is right?', from: ['7', '8'], files: false, names: ['Heron', 'Otter'], worded: true },
  { id: 'd', text: 'Which day is left out?', from: ['7'], files: false, names: ['Heron'] },
];
const SAMPLE = [{ language: 'vi', text: 'Ai giữ chìa khóa?' }, { language: 'en', text: 'Who keeps the key?' }, { language: 'en', text: 'When is the party?' }];
const GENERAL = { en: 'What are the next actions and who should do them?', vi: 'Các việc cần làm tiếp theo là gì và ai phụ trách?' };
interface Known { questions?: DataQuestion[]; sample?: typeof SAMPLE; projects?: false; count?: number; hasModel?: boolean }

/** A new chat where this is known already. Nothing else is asked for. */
async function chat(spoken: 'en' | 'vi', scope: ChatScope, { questions, sample, projects, count = 3, hasModel = true }: Known, look: (place: HTMLElement, client: QueryClient, chosen: string[]) => Promise<void> | void) {
  const [{ EmptyConversation }, { I18nProvider }, { dataQuestionsQuery }, { workspacesQuery }, { samplesQuery }, { scenarioPromptQuery }] = await Promise.all([
    import('../src/ui/components/conversation-empty'), import('../src/ui/i18n'), import('../src/ui/mind-api'), import('../src/ui/components/project-settings'), import('../src/ui/samples-api'), import('../src/ui/guide-api'),
  ]);
  Object.defineProperty(navigator, 'language', { value: spoken, configurable: true });
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity, queryFn: () => new Promise(() => {}) } } });
  client.setQueryData(['collections'], [{ id: 'plans', name: 'Plans', kind: 'dataset', fields: [], createdAt: 1, updatedAt: 1, count }]);
  const ids = scope.kind === 'collections' ? scope.ids : undefined;
  if (questions) client.setQueryData(dataQuestionsQuery(spoken, ids).queryKey, questions);
  if (ids) client.setQueryData(scenarioPromptQuery(ids[0]).queryKey, null);
  if (projects !== false) client.setQueryData(workspacesQuery.queryKey, { root: 'p', current: 'p', workspaces: [{ id: 'w', name: 'W', projects: [{ id: 'p', name: 'P', ...(sample && { sample: 'club' }) }] }] } as never);
  if (sample) client.setQueryData(samplesQuery.queryKey, { packs: [{ id: 'club', questions: sample }] } as never);
  const usual = globalThis.fetch;
  globalThis.fetch = (() => new Promise(() => {})) as unknown as typeof fetch;
  const place = page.document.createElement('div') as unknown as HTMLElement;
  page.document.body.append(place as never);
  const root = createRoot(place);
  const chosen: string[] = [];
  try {
    await act(async () => root.render(<QueryClientProvider client={client}><I18nProvider><TooltipProvider delayDuration={0}>
      <EmptyConversation scope={scope} answers={{ model: '' } as never} onChoose={(text) => chosen.push(text)} onAdd={() => {}} onSetup={hasModel ? undefined : () => {}} />
    </TooltipProvider></I18nProvider></QueryClientProvider>));
    await look(place, client, chosen);
  } finally {
    await act(async () => { root.unmount(); place.remove(); });
    client.clear();
    await rest();
    globalThis.fetch = usual;
  }
}
const ALL: ChatScope = { kind: 'all' };
const PLANS: ChatScope = { kind: 'collections', ids: ['plans'] };
const lines = (place: HTMLElement) => [...place.querySelectorAll('.chat-asks li > button:first-child')].map(({ textContent }) => textContent);

test('a new chat shows its headline and at most three questions, and nothing else', async () => {
  await chat('en', ALL, { questions: QUESTIONS }, (place) => {
    expect(place.textContent).toBe(`What do you want to find out?${QUESTIONS.slice(0, 3).map(({ text }) => text).join('')}`);
    expect(place.querySelectorAll('ul')).toHaveLength(1);
    expect(place.querySelector('.chat-asks ul')!.getAttribute('aria-label')).toBe('Questions from your data');
  });
});

test('the files behind a question are told to the keyboard too, and choosing it only writes it', async () => {
  const said = { en: ['from 4 files: Register, Travel <list> and 2 more', 'from 1 file: Offer. Only the first part', 'from 2 records: Heron and Otter · Worded by a model'], vi: ['từ 4 tệp: Register, Travel <list> và 2 mục khác', 'từ 1 tệp: Offer', 'từ 2 bản ghi: Heron và Otter'] };
  for (const spoken of ['en', 'vi'] as const) await chat(spoken, ALL, { questions: QUESTIONS }, async (place, _, chosen) => {
    for (const [at, reason] of said[spoken].entries()) {
      const button = place.querySelectorAll<HTMLButtonElement>('.chat-asks li > button:first-child')[at]!;
      await act(async () => { button.dispatchEvent(new page.Event('focusin', { bubbles: true }) as unknown as Event); await Bun.sleep(20); });
      expect(page.document.getElementById(button.getAttribute('aria-describedby') ?? '')?.textContent).toContain(reason);
    }
    await act(async () => place.querySelector<HTMLButtonElement>('.chat-asks li > button')!.click());
    expect(chosen).toEqual(['Who rows on Tuesdays?']);
  });
});

test('there is one set of questions: those of a sample project, else those from the records, else general ones', async () => {
  await chat('en', ALL, { questions: QUESTIONS, sample: SAMPLE }, (place) => expect(lines(place)).toEqual(['Who keeps the key?', 'When is the party?']));
  await chat('vi', ALL, { questions: QUESTIONS, sample: SAMPLE }, (place) => expect(lines(place)).toEqual(['Ai giữ chìa khóa?']));
  await chat('en', PLANS, { questions: QUESTIONS, sample: SAMPLE }, (place) => expect(lines(place)).toEqual(QUESTIONS.slice(0, 3).map(({ text }) => text)));
  for (const spoken of ['en', 'vi'] as const) for (const [scope, questions] of [[ALL, []], [{ kind: 'records', ids: ['r'] }, QUESTIONS]] as [ChatScope, DataQuestion[]][]) await chat(spoken, scope, { questions }, (place) => {
    expect(lines(place)[0]).toBe(GENERAL[spoken]);
    expect(lines(place)).toHaveLength(3);
  });
});

test('until it is known which questions there are, their room stands empty', async () => {
  const { dataQuestionsQuery } = await import('../src/ui/mind-api');
  await chat('en', ALL, { questions: QUESTIONS, projects: false }, (place) => { expect(place.querySelector('.chat-asks')!.childElementCount).toBe(0); });
  await chat('en', ALL, {}, async (place, client) => {
    const room = place.querySelector('.chat-asks')!;
    expect(room.childElementCount).toBe(0);
    await act(async () => { client.setQueryData(dataQuestionsQuery('en').queryKey, QUESTIONS); await Bun.sleep(20); });
    expect(lines(place)).toHaveLength(3);
    expect(place.querySelector('.chat-asks')).toBe(room);
  });
});

test('a question that would be cut off gives its place to the next', async () => {
  const proto = (page as unknown as { HTMLElement: { prototype: object } }).HTMLElement.prototype;
  const height = (name: string, of: (text: string) => number) => Object.defineProperty(proto, name, { configurable: true, get(this: Element) { return of(this.textContent ?? ''); } });
  height('clientHeight', () => 40);
  height('scrollHeight', (text) => text === QUESTIONS[1]!.text ? 60 : 40);
  try {
    await chat('en', ALL, { questions: QUESTIONS }, (place) => expect(lines(place)).toEqual([0, 2, 3].map((at) => QUESTIONS[at]!.text)));
  } finally { for (const name of ['clientHeight', 'scrollHeight']) Reflect.deleteProperty(proto, name); }
});

test('without records, without a model and in a limited chat it still says what a person needs', async () => {
  await chat('en', ALL, { questions: [], count: 0 }, (place) => { expect(place.textContent).toContain('What would you like to add?'); expect(lines(place)).toEqual([]); });
  await chat('en', ALL, { questions: QUESTIONS, hasModel: false }, (place) => { expect([...place.querySelectorAll('button')].some(({ textContent }) => textContent === 'Set up a model')).toBe(true); });
  await chat('en', PLANS, { questions: QUESTIONS }, (place) => { expect(place.textContent).toContain('Answers use only the records in Plans.'); });
});
