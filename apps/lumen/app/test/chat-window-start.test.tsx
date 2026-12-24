import { expect, test } from 'bun:test';
import type { DataQuestion } from '../src/questions/types';
import { browserPage, eventually, rest } from './browser-page';

const QUESTIONS: DataQuestion[] = ['Who rows on Tuesdays?', 'What is VK-8812 for?', 'Which one is right?', 'Which day is left out?']
  .map((text, at) => ({ id: String(at), text, from: ['1'], files: true, names: ['Register'] }));
/** Where only so many letters stand on a line. */
let letters = Infinity;
const provider = { id: 'anthropic', label: 'Anthropic', defaultModel: 'fixture-large', ready: true, local: false, canAnswer: true, checking: false };
const page = browserPage(() => new Promise(() => {}));

test('a new chat in the small window starts like the page: a headline, one set of at most three questions, and the choice of a model once', async () => {
  const [{ createRoot }, query, router, { CaptureBubble }, { I18nProvider }, { TooltipProvider }, bubble, { dataQuestionsQuery }, { workspacesQuery }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tanstack/react-router'), import('../src/ui/components/capture-bubble'),
    import('../src/ui/i18n'), import('@tuturuuu/ui/tooltip'), import('../src/ui/bubble'), import('../src/ui/mind-api'), import('../src/ui/components/project-settings'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Number.POSITIVE_INFINITY } } });
  client.setQueryData(['collections'], [{ id: 'plans', name: 'Plans', kind: 'dataset', fields: [], createdAt: 1, updatedAt: 1, count: 3 }]);
  client.setQueryData(['meta'], { providers: [provider] });
  client.setQueryData(['settings'], { values: { 'default.ask.provider': 'anthropic', 'default.ask.model': 'fixture-large' } });
  client.setQueryData(workspacesQuery.queryKey, { root: 'p', current: 'p', workspaces: [{ id: 'w', name: 'W', projects: [{ id: 'p', name: 'P' }] }] } as never);
  client.setQueryData(dataQuestionsQuery('en').queryKey, QUESTIONS);
  const routes = router.createRouter({ routeTree: router.createRootRoute({ component: CaptureBubble }), history: router.createMemoryHistory() });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><TooltipProvider><router.RouterProvider router={routes as never} /></TooltipProvider></query.QueryClientProvider></I18nProvider>);
  const proto = (page as unknown as { HTMLElement: { prototype: object } }).HTMLElement.prototype;
  const { getComputedStyle } = globalThis;
  Object.defineProperty(proto, 'offsetHeight', { configurable: true, get(this: Element) { return (this.textContent ?? '').length > letters ? 36 : 18; } });
  globalThis.getComputedStyle = (() => ({ getPropertyValue: () => '', lineHeight: '18px' })) as unknown as typeof globalThis.getComputedStyle;
  const lines = () => [...element.querySelectorAll('.chat-window .chat-asks li > button:first-child')];
  try {
    bubble.openSmall('');
    await eventually(() => lines().length > 0);
    expect(element.querySelector('.chat-window .chat-log')!.textContent).toBe(`What do you want to find out?${QUESTIONS.slice(0, 3).map(({ text }) => text).join('')}`);
    // Choosing one only writes it.
    lines()[1]!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }));
    await eventually(() => bubble.bubbleDraft() === 'What is VK-8812 for?');
    expect(lines()).toHaveLength(3);

    // One that needs a second line gives its place to the next, and nothing is cut off.
    letters = 20;
    client.setQueryData(dataQuestionsQuery('en').queryKey, [{ ...QUESTIONS[0]!, id: 'long', text: 'Who rows on Tuesdays and on every second Thursday?' }, ...QUESTIONS]);
    await eventually(() => lines().map(({ textContent }) => textContent).join() === 'What is VK-8812 for?,Which one is right?');
    letters = Infinity;

    // Without a model the window asks for one above, and the start does not ask again.
    client.setQueryData(['settings'], { values: {} });
    client.setQueryData(['meta'], { providers: [] });
    await eventually(() => Boolean(element.querySelector('.chat-window .chat-choices')));
    expect(element.querySelectorAll('.chat-window .chat-hero > button')).toHaveLength(0);
  } finally {
    bubble.setBubbleDraft('');
    bubble.closeBubble();
    await rest();
    app.unmount();
    Reflect.deleteProperty(proto, 'offsetHeight');
    globalThis.getComputedStyle = getComputedStyle;
    client.clear();
    await rest();
  }
});
