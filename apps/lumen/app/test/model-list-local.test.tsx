import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { AdviceState } from '../src/guidance/types';
import type { FinderModel, Place } from '../src/review/types';
import type { GuidanceActions } from '../src/ui/guidance-api';
import { browserPage, eventually, rest } from './browser-page';

const at = (place: Place): FinderModel => place === 'cloud' ? { provider: 'google', label: 'Google Gemini', model: 'paper-boat-2', place }
  : { provider: 'ollama', label: 'Ollama', model: 'sample:8b', place };
const PROVIDERS = [['google', false], ['ollama', true], ['sample', false]].map(([id, local]) => ({ id, label: id, defaultModel: 'paper-boat-2', ready: true, local, canAnswer: id !== 'sample' }));
const LIST = { updatedAt: Date.now(), models: [{ id: 'google/paper-boat-2', provider: 'google', model: 'paper-boat-2', name: 'Paper Boat Two', context: 64_000, capabilities: [], input: '0.000002', output: '0.000006' }] };
let asked: string[] = [];
const page = browserPage(async (url) => {
  asked.push(url);
  if (url === '/api/models/catalog') return Response.json(LIST);
  if (url === '/api/models/choices') return Response.json({ models: [], more: [], usual: {} });
  if (url === '/api/meta') return Response.json({ providers: PROVIDERS });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
// A closed select keeps its items in a fragment, which this page can only make itself.
const fragment = Object.getOwnPropertyDescriptor(globalThis, 'DocumentFragment');
beforeAll(() => { Object.defineProperty(globalThis, 'DocumentFragment', { value: function DocumentFragment() { return page.document.createDocumentFragment(); }, configurable: true, writable: true }); });
afterAll(() => { if (fragment) Object.defineProperty(globalThis, 'DocumentFragment', fragment); else Reflect.deleteProperty(globalThis, 'DocumentFragment'); });
const lists = () => asked.filter((url) => url === '/api/models/catalog').length;
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; asked = []; });

async function show(what: ReactNode) {
  const [{ createRoot }, { QueryClient, QueryClientProvider }, { TooltipProvider }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('@tuturuuu/ui/tooltip'), import('../src/ui/i18n'),
  ]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><QueryClientProvider client={client}><TooltipProvider>{what}</TooltipProvider></QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  await rest(80);
  return () => element.textContent ?? '';
}

const nothing = () => {};
const guidance = { asking: null, refused: null } as unknown as GuidanceActions;
const advice = (model: FinderModel): AdviceState => ({ model, asked: null, error: null, working: false, auto: false, over: false, result: null });
/** The places that name one model or show what it costs. */
const PLACES: Record<string, (model: FinderModel) => Promise<ReactNode>> = {
  'the button of a chat': async (model) => { const { ModelHere } = await import('../src/ui/components/model-here'); return <ModelHere job="ask" value={model} onChange={nothing} />; },
  'a failed request': async (model) => { const { ModelFailure } = await import('../src/ui/components/model-failure'); return <ModelFailure job="ask" error="generation_failed" model={model} onRun={nothing} />; },
  'suggestions for a record': async (model) => { const { SuggestButton } = await import('../src/ui/components/record-advice'); return <SuggestButton ai={advice(model)} guidance={guidance} />; },
  'who wrote the suggestions': async ({ provider, model, place }) => { const { AdviceOrigin } = await import('../src/ui/components/record-advice'); return <AdviceOrigin result={{ provider, model, place, at: 1, old: false, items: [], questions: [] }} />; },
  'the settings of new data': async ({ provider, model }) => { const { ProcessingControls } = await import('../src/ui/components/processing-controls'); return <ProcessingControls choice={{ provider, model }} change={nothing} textLength={10} />; },
};
for (const [name, place] of Object.entries(PLACES)) test(`${name} asks for the list of cloud models only for a cloud model`, async () => {
  for (const [where, times] of [['device', 0], ['network', 0], ['cloud', 1]] as const) {
    asked = [];
    const text = await show(await place(at(where)));
    if (times) await eventually(() => lists() > 0);
    expect([where, lists()]).toEqual([where, times]);
    expect(text()).not.toBe('');
    await close!();
    close = undefined;
  }
});

test('data taken in without a model asks for no list', async () => {
  const { ProcessingControls } = await import('../src/ui/components/processing-controls');
  await show(<ProcessingControls choice={{ provider: 'sample', model: '' }} change={nothing} textLength={10} />);
  expect(asked).toContain('/api/meta');
  expect(lists()).toBe(0);
});

test('a cloud model still gets its name from the list', async () => {
  const text = await show(await PLACES['the button of a chat']!(at('cloud')));
  await eventually(() => text().includes('Paper Boat Two'));
});
