import { expect, test } from 'bun:test';
import { installedModels, type LocalProvider } from '../src/ui/lib/local-model-list';
import { appOrder, firstModel, matches, modelsHere, modelsToGet, offerGroups } from '../src/ui/lib/model-list';

const provider = (id: LocalProvider['id'], models: LocalProvider['models'], baseURL = 'http://127.0.0.1:9/v1'): LocalProvider =>
  ({ id, label: id, defaultBaseURL: baseURL, baseURL, state: 'running', models });
const mac = { platform: 'darwin', arch: 'arm64' } as const;

test('one model in both apps is one row, and the one at work stands for it', () => {
  const providers = [
    provider('ollama', [{ id: 'qwen4:35b-a3b' }, { id: 'gemma4:e4b-it-qat' }, { id: 'muse-glimmer-1.5:30b' }]),
    provider('lmstudio', [{ id: 'qwen/qwen4-35b-a3b' }, { id: 'google/gemma-4-e4b' }, { id: 'meta/muse-glimmer-1.5' }, { id: 'someone/invented-7b' }]),
  ];
  const here = modelsHere(installedModels(providers, { 'default.ask.provider': 'ollama', 'default.ask.model': 'qwen4:35b-a3b' }));
  expect(here.map(({ title, main, copies }) => [title, main.provider.id, copies.length])).toEqual([
    ['Qwen 4 35B', 'ollama', 2], ['Gemma 4 E4B', 'lmstudio', 2], ['Invented 7B', 'lmstudio', 1], ['Muse Glimmer 1.5 30B', 'lmstudio', 2],
  ]);
  const get = modelsToGet(['lmstudio', 'ollama'], here).map((item) => item.title);
  expect(get).not.toContain('Qwen 4 35B');
  expect(new Set(get).size).toBe(get.length);
});

test('another version of a model keeps its own row, and one on another computer is not here', () => {
  const models = installedModels([
    provider('lmstudio', [{ id: 'meta/muse-glimmer' }, { id: 'meta/muse-glimmer-1.5' }, { id: 'someone/qwen4-35b-a3b-tuned' }, { id: 'qwen/qwen4-35b-a3b' }]),
    provider('ollama', [{ id: 'flint:40b-a2b' }], 'http://192.168.1.9:11434/v1'),
  ]);
  expect(modelsHere(models)).toHaveLength(4);
});

test('a download comes through the app that suits the computer, or the one that has it', () => {
  expect(appOrder(mac, ['ollama', 'lmstudio'])).toEqual(['lmstudio', 'ollama']);
  expect(appOrder(mac, ['ollama'])).toEqual(['ollama']);
  expect(appOrder(mac, [])).toEqual(['lmstudio']);
  expect(appOrder({ platform: 'win32', arch: 'x64' }, ['ollama', 'lmstudio'])).toEqual(['ollama', 'lmstudio']);
  const both = modelsToGet(['ollama', 'lmstudio'], []), of = (title: string) => both.find((item) => item.title === title)?.runtime;
  expect([of('Qwen 3.5 4B'), of('Mistral 5 Nano Preview')]).toEqual(['ollama', 'lmstudio']);
  expect(both.filter((item) => item.kind === 'chat')).toHaveLength(21);
});

test('tested models, those nobody tested and those too large each have their own place', () => {
  const offers = modelsToGet(['lmstudio'], []), { tested, untested, large } = offerGroups(offers, (item) => item.sizeBytes > 50e9);
  expect(tested.map((item) => item.title)).toContain('Muse Glimmer 1.5 30B');
  expect(tested.every((item) => item.pick?.test || item.kind === 'embedding')).toBe(true);
  expect(untested.some((item) => item.pick?.test)).toBe(false);
  expect(large.map((item) => item.title)).toContain('DeepSeek V4 Flash');
  expect(tested.length + untested.length + large.length).toBe(offers.length);
});

test('one press also uses the first model, and never replaces a choice, also not None', () => {
  expect(firstModel({ 'default.ask.provider': null, 'default.generate.provider': null })).toBe(true);
  expect([firstModel(undefined), firstModel({ 'default.ask.provider': 'off' }), firstModel({ 'default.generate.provider': 'openai' })]).toEqual([false, false, false]);
});

test('a search needs every word', () => {
  expect([matches('qwen 4b', 'Qwen 3.5 4B'), matches('qwen 9b', 'Qwen 3.5 4B'), matches('', 'x')]).toEqual([true, false, true]);
});
