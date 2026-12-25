import { afterEach, expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import type { Machine } from '../src/local-ai/machine';
import type { ImportReport } from '../src/mind/import-report';
import type { LocalProvider } from '../src/ui/lib/local-model-list';
import { browserPage, eventually, rest } from './browser-page';

let linked = false;
const page = browserPage(async (url) => {
  if (url === '/api/local-providers/lmstudio') return Response.json({ id: 'lmstudio', label: 'LM Studio', defaultBaseURL: 'http://localhost:1234/v1', baseURL: 'http://localhost:1234/v1', state: 'running', models: [], ...(linked ? { linked } : {}) });
  return Response.json({ error: 'not_found' }, { status: 404 });
});
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; });

async function show(what: ReactNode) {
  const [{ createRoot }, { QueryClient, QueryClientProvider }, { I18nProvider }] = await Promise.all([import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/i18n')]);
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><QueryClientProvider client={client}>{what}</QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  await rest(80);
  return () => element.textContent ?? '';
}

test('a model in LM Studio is only said to run on this computer while no other one is linked', async () => {
  const { ModelPlace } = await import('../src/ui/components/model-here');
  const { en } = await import('../src/ui/i18n/en');
  for (const [provider, on, word] of [['lmstudio', true, 'linked'], ['lmstudio', false, 'device'], ['ollama', true, 'device']] as const) {
    linked = on;
    const text = await show(<ModelPlace provider={provider} place="device" />);
    await eventually(() => text() === en[`here.place.${word}`]);
    expect(text()).toBe(en[`here.place.${word}`]);
    await close!();
    close = undefined;
  }
});

/** The words of a page at once, tips included. */
async function drawn(what: ReactNode, known: [readonly unknown[], unknown][]) {
  const [{ renderToStaticMarkup }, { QueryClient, QueryClientProvider }, { TooltipProvider }, { I18nProvider }] = await Promise.all([import('react-dom/server'), import('@tanstack/react-query'), import('@tuturuuu/ui/tooltip'), import('../src/ui/i18n')]);
  const client = new QueryClient();
  for (const [key, value] of known) client.setQueryData(key, value);
  const html = renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><TooltipProvider>{what}</TooltipProvider></QueryClientProvider></I18nProvider>);
  client.clear();
  return html;
}
const machine: Machine = { platform: 'darwin', arch: 'arm64', cores: 10, memoryBytes: 64 * 1024 ** 3, usableBytes: 48 * 1024 ** 3, freeBytes: 32 * 1024 ** 3, diskFreeBytes: 900e9, modelsFreeBytes: {}, apps: [] };
const studio = (on: boolean): LocalProvider => ({ id: 'lmstudio', label: 'LM Studio', defaultBaseURL: 'http://127.0.0.1:1234/v1', baseURL: 'http://127.0.0.1:1234/v1', state: 'running', models: [{ id: 'paper-boat', kind: 'chat' }], ...(on ? { linked: true } : {}) });

test('the lists of installed models promise that nothing is sent out only while LM Studio is not linked', async () => {
  const [{ InstalledModels }, { ModelList }, { installedModels }, { machineQuery }, { en }] = await Promise.all([import('../src/ui/components/model-installed'), import('../src/ui/components/model-list'),
    import('../src/ui/lib/local-model-list'), import('../src/ui/local-ai-api'), import('../src/ui/i18n/en')]);
  for (const on of [true, false]) {
    const known: [readonly unknown[], unknown][] = [[machineQuery.queryKey, machine]];
    const own = await drawn(<InstalledModels name="LM Studio" models={installedModels([studio(on)])} busy={false} running />, known);
    expect(own).toContain('Paper Boat');
    expect([own.includes(en['models.hereState']), own.includes(en['models.linkedState'])]).toEqual([!on, on]);
    const all = await drawn(<ModelList providers={[studio(on)]} />, known);
    expect(/id="models-here"[^>]*>([^<]*)</.exec(all)?.[1]).toBe(en[on ? 'here.place.linked' : 'models.local']);
  }
});

test('a step of an import that LM Studio did names only that program, because nobody noted where it ran', async () => {
  const [{ DoneBy }, { importStepsQuery }, { en }] = await Promise.all([import('../src/ui/routes/explorer/import-steps'), import('../src/ui/import-api'), import('../src/ui/i18n/en')]);
  const card = (provider: string) => drawn(<DoneBy report={{ source: { id: 'one' }, reasons: [] } as unknown as ImportReport} />, [[importStepsQuery('one').queryKey, { recorded: true, since: null, steps: [{ task: 'index', provider, model: 'paper-boat', place: 'device' }] }]]);
  const text = await card('lmstudio');
  expect(text).toContain('LM Studio');
  expect(text).not.toContain(en['here.place.device']);
  expect(await card('ollama')).toContain(en['here.place.device']);
});
