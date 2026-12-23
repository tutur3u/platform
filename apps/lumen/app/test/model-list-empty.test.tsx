import { afterEach, expect, test } from 'bun:test';
import type { ProviderInfo } from '../src/ui/types';
import { browserPage, eventually, rest } from './browser-page';

const PRICED = { updatedAt: 1, models: [{ id: 'openai/paper-boat-2', provider: 'openai', model: 'paper-boat-2', name: 'Paper Boat 2', context: 64_000, capabilities: [], input: '0.000002', output: '0.000006' }] };
let online = false;
let choicesAsked = 0;
const page = browserPage(async (url, init) => {
  if (url === '/api/models/choices') { choicesAsked += 1; return Response.json({ models: [], more: [], usual: {} }); }
  if (url !== '/api/models/catalog') return Response.json({ error: 'not_found' }, { status: 404 });
  if (online) return Response.json({ ...PRICED, updatedAt: Date.now() });
  return init?.method === 'POST' ? Response.json({ error: 'catalog_refresh_failed' }, { status: 502 }) : Response.json({ updatedAt: 0, models: [] });
});
let close: (() => Promise<void>) | undefined;
afterEach(async () => { await close?.(); close = undefined; online = false; choicesAsked = 0; });

async function show(what: 'state' | 'picker') {
  const [{ createRoot }, query, { CatalogEmpty }, { ModelPicker }, { modelChoicesQuery }, { I18nProvider }] = await Promise.all([
    import('react-dom/client'), import('@tanstack/react-query'), import('../src/ui/components/catalog-empty'), import('../src/ui/components/model-picker'), import('../src/ui/model-choice-api'), import('../src/ui/i18n'),
  ]);
  const client = new query.QueryClient({ defaultOptions: { queries: { retry: false } } });
  await client.fetchQuery(modelChoicesQuery);
  const Choices = () => { query.useQuery(modelChoicesQuery); return null; };
  const provider = { id: 'openai', label: 'OpenAI', defaultModel: 'usual-model', ready: true, local: false, canAnswer: true } as ProviderInfo;
  const element = page.document.getElementById('root')!;
  const app = createRoot(element as unknown as Element);
  app.render(<I18nProvider><query.QueryClientProvider client={client}><Choices />{what === 'state' ? <CatalogEmpty retry /> : <ModelPicker id="m" provider={provider} value="chosen-model" onChange={() => {}} />}</query.QueryClientProvider></I18nProvider>);
  close = async () => { app.unmount(); await rest(); client.clear(); };
  return { text: () => element.textContent ?? '', retry: () => element.querySelector('button')!.dispatchEvent(new page.Event('click', { bubbles: true, cancelable: true }) as never) };
}

test('without a list the page says why, and a list that arrives also renews the models to choose from', async () => {
  const { text, retry } = await show('state');
  await eventually(() => text().includes('needs a connection'));
  expect(text()).toContain('prices are unknown');
  await rest();
  const before = choicesAsked;
  online = true;
  retry();
  await eventually(() => text() === '');
  await eventually(() => choicesAsked > before);
});

test('the chosen model stays chosen without a list, and no price is shown', async () => {
  const { text } = await show('picker');
  await rest(60);
  expect(text()).toContain('chosen-model');
  expect(text()).not.toContain('$');
});
