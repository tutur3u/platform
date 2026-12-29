import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import {
  AI_MODELS_CODES,
  type AiModelsState,
} from '../../src/shared/ai-models';
import { groupsOf } from '../src/ui/app/settings/model-choice';
import { ModelControls as Models } from '../src/ui/app/settings/models';
import {
  freeName,
  models,
  modelsQuery,
  wordsFor,
} from '../src/ui/app/settings/models-calls';
import { en, vi } from '../src/ui/app/texts/models';
import { I18nProvider } from '../src/ui/i18n';

const local = {
  ...{ provider: 'ollama', label: 'Ollama', model: 'small' },
  place: 'device',
} as const;
const cloud = {
  ...{ provider: 'openai', label: 'OpenAI', model: 'large' },
  place: 'cloud',
} as const;
const STATE: AiModelsState = {
  ...{ isOff: false, models: [cloud, local], more: [], chat: null },
  jobs: { ask: local, suggest: local, connect: null },
  ...{ background: false, isPaused: false, keys: 'keychain' },
  providers: [
    {
      ...{ provider: 'openai', label: 'OpenAI', refused: false },
      active: '0123abcd',
      keys: [
        { id: '0123abcd', label: 'Bakery', state: 'saved' },
        { id: '89abcdef', label: 'Old', state: 'removing' },
      ],
    },
    {
      ...{ provider: 'google', label: 'Google Gemini', refused: false },
      ...{ active: null, keys: [] },
    },
  ],
};

const draw = (state: Partial<AiModelsState> = {}, language = 'en') => {
  const client = new QueryClient();
  client.setQueryData(modelsQuery.queryKey, { ...STATE, ...state });
  // Bun has no page and no language; the texts ask for both.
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
          <Models />
        </QueryClientProvider>
      </I18nProvider>
    );
  } finally {
    Reflect.deleteProperty(globalThis, 'document');
    if (own) Object.defineProperty(globalThis, 'navigator', own);
    else Reflect.deleteProperty(globalThis, 'navigator');
  }
};
const before = globalThis.window;
afterEach(() => {
  globalThis.window = before;
});

test('the page says that the choice for Chat stops nothing else', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({}, language);
    expect(html).toContain(words['aiModels.byItselfHint']);
    expect(html).toContain(words['aiModels.kept']);
    expect(html).toContain('Bakery');
    expect(html).toContain(words['aiModels.key.removing']);
    expect(html).toContain(words['aiModels.noKey']);
    expect(html).toContain('small · Ollama');
  }
});

test('a pause of that work is said instead', () => {
  const html = draw({ isPaused: true });
  expect(html).toContain(en['aiModels.pausedHint']);
  expect(html).not.toContain(en['aiModels.byItselfHint']);
});

test('a key can be added only where it goes into the keychain', () => {
  expect(draw()).toContain('Add a key for OpenAI');
  for (const keys of ['file', 'never', null] as const)
    expect(draw({ keys })).not.toContain('Add a key for');
  expect(draw({ keys: 'never' })).not.toContain('Actions for Bakery');
  expect(draw({ keys: 'file' })).toContain('Actions for Bakery');
  expect(draw({ providers: null })).toContain(en['aiModels.key_slots_damaged']);
});

test('without saving, the page says that a later version brings it, and offers nothing that would fail', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const [service] = STATE.providers ?? [];
    if (!service) throw new Error('The example has no service');
    const html = draw(
      { keys: 'never', providers: [{ ...service, active: null }] },
      language
    );
    expect(html).toContain(words['aiModels.keptNever']);
    expect(html).toContain('Bakery');
    for (const id of ['add', 'kept', 'noneUsed', 'keptUnclear'] as const)
      expect(html).not.toContain(words[`aiModels.${id}`]);
    for (const id of ['addFor', 'keyActions'] as const)
      expect(html).not.toContain(words[`aiModels.${id}`].replace(/\{.*/, ''));
  }
  expect(en['aiModels.keptNever']).toContain('A later version');
  expect(vi['aiModels.keptNever']).toContain('Một phiên bản sau');
});

test('off in Lumen shows no choice, and a way to turn it on', () => {
  const html = draw({ isOff: true });
  expect(html).toContain(en['aiModels.isOff']);
  expect(html).toContain(en['aiModels.turnOn']);
  expect(html).not.toContain(en['aiModels.first']);
});

test('a chosen model that is not ready is said to be so', () => {
  const chat = { provider: 'google', model: 'gone' };
  expect(draw({ chat })).toContain(en['aiModels.notReady']);
  expect(draw({ chat: cloud })).not.toContain(en['aiModels.notReady']);
});

test('a service with only one model is said to have no more here', () => {
  const another = { ...cloud, model: 'another' };
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    expect(draw({ models: [local, cloud] }, language)).toContain(
      words['aiModels.oneModel']
    );
    for (const models of [[local], [local, cloud, another]])
      expect(draw({ models }, language)).not.toContain(
        words['aiModels.oneModel']
      );
  }
});

test('models on this Mac come first, each service by itself', () => {
  const groups = groupsOf([cloud, { ...cloud, provider: 'google' }, local]);
  expect(groups.map(({ place }) => place)).toEqual([
    ...(['device', 'cloud', 'cloud'] as const),
  ]);
});

test('every code has words in both languages, and a no has none', () => {
  for (const code of AI_MODELS_CODES)
    expect([code, wordsFor(code)]).toEqual([
      code,
      code === 'cancelled' ? null : (`aiModels.${code}` as never),
    ]);
  expect(wordsFor('something new')).toBe('aiModels.failed');
  expect(Object.keys(vi).sort()).toEqual(Object.keys(en).sort());
});

test('nothing tells the person to let macOS always allow a key', () => {
  const all = [...Object.values(en), ...Object.values(vi)].join(' ');
  expect(all).not.toMatch(/always allow|luôn cho phép/i);
});

test('what the lock cut off may be done, and is not said to have failed', async () => {
  const answering = (answer: object) => {
    globalThis.window = { tuturuuu: { call: async () => answer } } as never;
  };
  answering({ ok: false, why: 'unknown' });
  expect(await models.useKey('openai', 'default')).toEqual({ code: 'unknown' });
  answering({ ok: false, why: 'failed' });
  expect(await models.useKey('openai', 'default')).toEqual({ code: 'failed' });
});

test('a new key gets a name that no other one has', () => {
  const name = (n: number) => `Key ${n}`;
  const keys = ['key 1', 'Key 3'].map((label, id) => ({
    ...{ id: String(id), label, state: 'saved' as const },
  }));
  expect(freeName({ keys }, name)).toBe('Key 2');
});

test('a compact unavailable provider explains the engine reason without hiding keys', () => {
  const provider = 'tuturuuu-ai';
  const label = 'Tuturuuu AI Studio';
  const service = { provider, label, active: null, refused: false } as const;
  for (const [language, reasons] of [
    [
      'en',
      ['needs a key', 'isn’t running or has no model', 'still being checked'],
    ],
    ['vi', ['cần có khóa', 'chưa chạy hoặc chưa có mô hình', 'Đang kiểm tra']],
  ] as const) {
    for (const need of ['key', 'setup', 'wait'] as const) {
      const more = [{ provider, label, need }];
      const state: Partial<AiModelsState> = {
        keys: 'never',
        more,
        providers: [{ ...service, keys: [] }],
      };
      const html = draw(state, language);
      const trigger = html.match(/<button[^>]*aria-disabled="true"[^>]*>/)?.[0];
      expect(trigger).toBeDefined();
      expect(trigger).not.toMatch(/\sdisabled=/);
      const reason = reasons[{ key: 0, setup: 1, wait: 2 }[need]];
      expect(trigger).toContain('aria-description="');
      expect(trigger).toContain('title="');
      expect(trigger).toContain(reason);
      const saved = {
        id: 'default',
        label: 'Existing',
        state: 'saved' as const,
      };
      expect(
        draw({ ...state, providers: [{ ...service, keys: [saved] }] })
      ).toContain('Existing');
      expect(
        draw({ ...state, models: [{ ...cloud, provider }] })
      ).not.toContain('aria-disabled="true"');
    }
  }
});
