import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import type { AiModelsState } from '../../src/shared/ai-models';
import {
  LOCAL_MODELS_CODES,
  type LocalModelsState,
} from '../../src/shared/local-models';
import {
  fitOf,
  localModelsQuery,
  localWordsFor,
} from '../src/ui/app/settings/local-models-calls';
import { offeredBy } from '../src/ui/app/settings/local-download-choice';
import { ModelControls } from '../src/ui/app/settings/models';
import { modelsQuery } from '../src/ui/app/settings/models-calls';
import { en, vi } from '../src/ui/app/texts/local-models';
import { I18nProvider } from '../src/ui/i18n';

const small = { provider: 'ollama', label: 'Ollama', model: 'small:latest' };
const large = { provider: 'openai', label: 'OpenAI', model: 'large' };
const CHOICES: AiModelsState = {
  models: [
    { ...small, place: 'device' },
    { ...large, place: 'cloud' },
  ],
  ...{ isOff: false, more: [], chat: null, background: false },
  jobs: { ask: null, suggest: null, connect: null },
  ...{ isPaused: false, keys: 'keychain', providers: [] },
};
const machine = {
  ...{ platform: 'darwin', arch: 'arm64', memoryBytes: 18e9 },
  ...{ usableBytes: 13e9, freeBytes: 9e9 },
};
const HERE: LocalModelsState = {
  services: [
    {
      ...{ id: 'ollama', label: 'Ollama', state: 'running' },
      models: [
        { id: 'small:latest', sizeBytes: 2e9, isOn: true },
        { id: 'other:1b', sizeBytes: 1e9, isOn: false },
      ],
    },
    { id: 'lmstudio', label: 'LM Studio', state: 'stopped', models: [] },
  ],
  machine,
  own: { ask: null, suggest: null, connect: null },
  background: { running: false, ai: false, waits: false, held: null },
  ...{ downloads: [], loads: [], busy: [] },
};

const draw = (
  here: Partial<LocalModelsState> = {},
  choices: Partial<AiModelsState> = {},
  language = 'en'
) => {
  const client = new QueryClient();
  client.setQueryData(modelsQuery.queryKey, { ...CHOICES, ...choices });
  client.setQueryData(localModelsQuery.queryKey, { ...HERE, ...here });
  const own = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  Object.defineProperty(globalThis, 'navigator', {
    configurable: true,
    value: { language },
  });
  Object.assign(globalThis, { document: { documentElement: { lang: '' } } });
  try {
    return renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ModelControls />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};
const rowsOf = (html: string) =>
  (html.split('</section>')[2] ?? '').split('data-local-row=').slice(1);

test('one list has every model and service, each with one line and one control', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({}, {}, language);
    const rows = rowsOf(html);
    const about = (name: string) =>
      rows.find((row) => row.includes(`>${name}</h4>`)) ?? '';
    expect(about('OpenAI')).toContain(words['localModels.oneModel']);
    expect(about('LM Studio')).toContain(words['localModels.stopped']);
    expect(about('LM Studio')).toContain(words['localModels.start']);
    expect(html).toContain(` · ${words['localModels.loaded']}<`);
    expect(html).toContain(` · ${words['localModels.fit.now']}<`);
    for (const row of rows)
      expect(row.match(/<button[^>]*>/g) ?? []).toHaveLength(1);
    expect(about('OpenAI')).toContain('aria-expanded="false"');
    expect(html.split('<section id="models-').length).toBe(4);
    expect(html).toContain(words['localModels.get']);
    expect(html).toContain(words['localModels.suggestHint']);
    expect(html).toContain(words['localModels.connectHint']);
  }
});

test('background work is off, and its model is asked for only once it is on', () => {
  const html = draw();
  expect(html).toContain(en['localModels.running']);
  expect(html).not.toContain(en['localModels.ai']);
  expect(html).toContain('aria-checked="false"');
  expect(html).not.toContain('aria-checked="true"');
  const { model, provider } = small;
  const on = draw({
    own: { ...HERE.own, ask: { model, provider } },
    background: { running: true, ai: true, waits: true, held: null },
  });
  expect(on).toContain(en['localModels.waits']);
  expect(on).toContain(en['localModels.allow']);
  expect(on).toContain(en['localModels.backgroundModel']);
  expect(on).not.toContain(en['localModels.needsAi']);
  // An engine that can't do it offers no switch for it.
  expect(draw({}, { isPaused: true })).not.toContain(en['localModels.running']);
});

test('while no model works in the background, none is said to', () => {
  const { model, provider } = small;
  const own = { ask: { model, provider }, suggest: { model, provider } };
  const label = `>${en['localModels.backgroundModel']}</span>`;
  for (const running of [true, false]) {
    const html = draw({
      own: { ...HERE.own, ...own },
      background: { running, ai: false, waits: false, held: null },
    });
    expect(html).not.toContain(label);
    expect(html.split(en['localModels.needsAi']).length).toBe(3);
  }
  // Without one the switch stays off, so there is a way to choose it.
  const first = draw({
    background: { running: true, ai: false, waits: false, held: null },
  });
  expect(first).toContain(label);
  expect(first).toContain(en['localModels.aiNone']);
});

test('a linked LM Studio is named as the reason, and there is nothing to allow', () => {
  const ask = { model: 'small', provider: 'lmstudio' };
  for (const language of ['en', 'vi'] as const)
    for (const held of ['local_link_on', 'local_link_unknown'] as const) {
      const words = language === 'vi' ? vi : en;
      const html = draw(
        {
          own: { ...HERE.own, ask },
          background: { running: true, ai: true, waits: true, held },
        },
        {},
        language
      );
      expect(html).toContain(words[`localModels.${held}`]);
      expect(html).not.toContain(words['localModels.waits']);
      expect(html).not.toContain(words['localModels.allow']);
    }
});

test('without Ollama there is one step, and what a model here is good for', () => {
  const services: LocalModelsState['services'] = [
    { id: 'ollama', label: 'Ollama', state: 'missing', models: [] },
    { id: 'lmstudio', label: 'LM Studio', state: 'missing', models: [] },
  ];
  const html = draw({ services });
  expect(html).toContain(en['localModels.about']);
  expect(html).toContain('href="https://ollama.com/download"');
  expect(html).toContain('Get Ollama');
  expect(html).not.toContain('LM Studio');
  // Nothing could download a model yet.
  expect(html).not.toContain(en['localModels.get']);
  expect(draw()).not.toContain(en['localModels.about']);
});

test('the models to get have a size, say whether they fit, and are not here yet', () => {
  const [ollama] = HERE.services;
  if (!ollama) throw new Error('No service');
  const offered = offeredBy(ollama, HERE, { downloads: [] });
  expect(offered.length).toBeGreaterThan(5);
  expect(offered.filter(({ isBest }) => isBest)).toEqual(offered.slice(0, 1));
  expect(offered[0]?.fit).not.toBe('tooBig');
  expect(offered.some(({ fit }) => fit === 'tooBig')).toBe(true);
  for (const { sizeBytes, fit, runtime } of offered) {
    expect(sizeBytes).toBeGreaterThan(0);
    expect(fit).not.toBeNull();
    expect(runtime).toBe('ollama');
  }
  const [first, second] = offered;
  if (!first || !second) throw new Error('No models');
  const left = offeredBy(
    { ...ollama, models: [{ id: first.id, isOn: false }] },
    HERE,
    {
      downloads: [
        {
          ...({ service: 'ollama', model: second.id } as const),
          ...({ state: 'paused', completed: 0, total: null } as const),
        },
      ],
    }
  ).map(({ id }) => id);
  expect(left).not.toContain(first.id);
  expect(left).not.toContain(second.id);
});

test('a download says how far it is, and can be paused or go on', () => {
  const one = {
    ...({ service: 'ollama', model: 'big:4b', state: 'working' } as const),
    ...({ completed: 1e9, total: 4e9, phase: 'downloading' } as const),
    secondsLeft: 100,
  };
  const working = draw({ downloads: [one], busy: ['ollama'] });
  expect(working).toContain('2 min left');
  expect(working).toContain('role="progressbar"');
  expect(working).toContain('Pause the download of');
  const paused = draw({ downloads: [{ ...one, state: 'paused' }] });
  expect(paused).toContain(en['localModels.paused']);
  expect(paused).toContain('Go on with the download of');
  const failed = draw({
    downloads: [{ ...one, state: 'failed', code: 'local_disk' }],
  });
  expect(failed).toContain(en['localModels.local_disk']);
  expect(failed).toContain('Try again');
  expect(failed).not.toContain('role="progressbar"');
});

test('every code has words, and a no of the person has none', () => {
  for (const code of LOCAL_MODELS_CODES)
    if (code === 'cancelled') expect(localWordsFor(code)).toBeNull();
    else expect(localWordsFor(code)).toStartWith('localModels.');
  expect(localWordsFor('local_model_loaded')).toBe(
    'localModels.local_model_loaded'
  );
  expect(localWordsFor('constructor')).toBe('localModels.failed');
  expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
});

test('a model that is too large for this Mac is said to be so', () => {
  expect(fitOf({ id: 'huge', sizeBytes: 60e9 }, machine)).toBe('tooBig');
  expect(fitOf({ id: 'small', sizeBytes: 1e9 }, machine)).toBe('now');
  expect(fitOf({ id: 'unknown' }, machine)).toBeNull();
});
