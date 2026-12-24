import { expect, test } from 'bun:test';
import type { Machine } from '../src/local-ai/machine';
import type { LocalProvider } from '../src/ui/lib/local-model-list';
import { browserPage } from './browser-page';

browserPage(async () => Response.json({ error: 'not_found' }, { status: 404 }));

async function rows(id: 'ollama' | 'lmstudio', gb: number, usable: number, { disk = 500e9, version = '0.40.22' } = {}) {
  const [{ renderToStaticMarkup }, { QueryClient, QueryClientProvider }, { TooltipProvider }, { I18nProvider }, { FindModel }, { machineQuery }, { enginesQuery }] = await Promise.all([
    import('react-dom/server'), import('@tanstack/react-query'), import('@tuturuuu/ui/tooltip'), import('../src/ui/i18n'),
    import('../src/ui/components/model-add'), import('../src/ui/local-ai-api'), import('../src/ui/engines-api'),
  ]);
  const client = new QueryClient();
  const memoryBytes = gb * 1024 ** 3;
  const machine: Machine = { platform: 'darwin', arch: 'arm64', cores: 10, memoryBytes, usableBytes: usable * 1024 ** 3, freeBytes: memoryBytes / 2, diskFreeBytes: 900e9, modelsFreeBytes: { [id]: disk }, apps: [] };
  client.setQueryData(enginesQuery.queryKey, [{ id: 'ollama', state: 'running', version, formats: [], updates: false, open: false }]);
  client.setQueryData(machineQuery.queryKey, machine);
  const provider: LocalProvider = { id, label: id, defaultBaseURL: 'http://127.0.0.1:1234/v1', baseURL: 'http://127.0.0.1:1234/v1', state: 'running', models: [] };
  const html = renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><TooltipProvider><FindModel provider={provider} /></TooltipProvider></QueryClientProvider></I18nProvider>);
  client.clear();
  return html.split(/<li><div class="model-row(?: [^"]*)?">/).slice(1).map((row) => row.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim());
}

test('a model Lumen has not tested says so, a tested one shows its score, and those too big come last', async () => {
  const [large, small, ollama] = [await rows('lmstudio', 128, 96), await rows('lmstudio', 18, 13.3), await rows('ollama', 128, 96)];
  const chat = large.filter((row) => !/Embed/.test(row));
  expect(chat).toHaveLength(21);
  expect(chat.filter((row) => row.includes('Not tested yet'))).toHaveLength(16);
  expect(chat[0]).toMatch(/^Qwen 4 35B.*41\/44/);
  expect(large.filter((row) => row.includes('Too big'))).toHaveLength(1);
  expect(large.at(-1)).toMatch(/^DeepSeek V4 Flash.*Too big.*Not tested yet/);
  // On a small Mac the list starts with a tested model that fits.
  expect(small[0]).toMatch(/^Qwen 3\.5 9B.*40\/44/);
  const first = small.findIndex((row) => row.includes('Too big'));
  expect(small.slice(first).every((row) => row.includes('Too big'))).toBe(true);
  expect(ollama[0]).toMatch(/^Qwen 4 35B.*41\/44.*Not tested in Ollama/);
}, 60_000);

test('a download that cannot work here says why and has no button', async () => {
  const find = (list: string[], name: string) => list.find((row) => row.startsWith(name))!;
  const [full, old, current] = [await rows('lmstudio', 128, 96, { disk: 150e9 }), await rows('ollama', 128, 96), await rows('ollama', 128, 96, { version: '0.40.25' })];
  expect(find(full, 'DeepSeek V4 Flash')).toMatch(/Needs 161\.4 GB of free disk space/);
  expect(find(full, 'DeepSeek V4 Flash')).not.toMatch(/Download/);
  expect(find(full, 'Laguna S 2.1')).toMatch(/Download/);
  expect(find(old, 'Muse Glimmer 1.5 30B')).toMatch(/Needs Ollama 0\.40\.25 or newer/);
  expect(find(old, 'Muse Glimmer 1.5 30B')).not.toMatch(/Download/);
  expect(find(current, 'Muse Glimmer 1.5 30B')).toMatch(/Download/);
}, 60_000);

test('LM Studio goes on by itself, so its download is only no longer waited for, also without a byte count', async () => {
  const [{ renderToStaticMarkup }, { I18nProvider }, { JobBar }] = await Promise.all([import('react-dom/server'), import('../src/ui/i18n'), import('../src/ui/components/model-job')]);
  const stop = (provider: 'ollama' | 'lmstudio', progress: Parameters<typeof JobBar>[0]['progress']) =>
    renderToStaticMarkup(<I18nProvider><JobBar name="Model" provider={provider} progress={progress} onCancel={() => {}} cancelling={false} /></I18nProvider>).match(/>([^<>]+)<\/button>/)?.[1];
  expect(stop('lmstudio', { completed: 5, total: 10, phase: 'downloading' })).toBe('Stop waiting');
  expect(stop('lmstudio', { completed: 0, phase: 'downloading' })).toBe('Stop waiting');
  for (const phase of ['preparing', 'loading'] as const) expect(stop('lmstudio', { completed: 0, phase })).toBe('Cancel');
  expect(stop('ollama', { completed: 0, phase: 'downloading' })).toBe('Cancel');
});
