import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import {
  AI_MODELS_CODES,
  type AiModelsState,
  freeName,
  KEY_ANSWERS,
  shownNames,
} from '../../src/shared/ai-models';
import { KeyControls } from '../src/ui/app/settings/api-keys';
import { groupsOf } from '../src/ui/app/settings/model-select';
import { ModelControls } from '../src/ui/app/settings/models';
import {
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

/** Both pages that read the same answer, one after the other. */
const Models = () => (
  <>
    <ModelControls />
    <KeyControls />
  </>
);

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

test('both pages have their words in both languages', () => {
  for (const [language, words] of [
    ['en', en],
    ['vi', vi],
  ] as const) {
    const html = draw({}, language);
    expect(html).toContain(words['aiModels.defaults']);
    expect(html).toContain(words['aiModels.first']);
    expect(html).toContain(words['aiModels.kept']);
    expect(html).toContain(words['aiModels.keysSaved'].replace('{n}', '2'));
    expect(html).toContain('>Bakery</span>');
    expect(html).toContain(words['aiModels.inUse']);
    expect(html).toContain(words['aiModels.keyShort.removing']);
    expect(html).toContain(words['aiModels.noKey']);
  }
});

test('a key can be added only where it goes into the keychain', () => {
  expect(draw()).toContain('Add a key for Google Gemini');
  // Another one can be added beside a key that is there.
  expect(draw()).toContain('Add a key for OpenAI');
  for (const keys of ['file', 'never', null] as const)
    expect(draw({ keys })).not.toContain('Add a key for');
  expect(draw({ keys: 'never' })).not.toContain('More for the key');
  expect(draw({ keys: 'file' })).toContain('More for the key Bakery, OpenAI');
  expect(draw({ providers: null })).toContain(en['aiModels.key_slots_damaged']);
});

test('one short line says how a key is, and every service looks the same', () => {
  const [service] = STATE.providers ?? [];
  if (!service) throw new Error('The example has no service');
  const one = (more: object, state: Partial<AiModelsState> = {}) =>
    draw({ ...state, providers: [{ ...service, ...more }] });
  const key = { id: '0123abcd', label: 'Bakery', state: 'saved' as const };
  const alone = one({ keys: [key] });
  expect(alone).toContain(`>${en['aiModels.keySaved']}</p>`);
  expect(alone).toContain('>Bakery</span>');
  for (const state of ['gone', 'removing'] as const)
    expect(one({ keys: [{ ...key, state }] })).toContain(
      en[`aiModels.key.${state}`]
    );
  expect(one({ keys: [key], refused: true })).toContain(
    en['aiModels.key.refused']
  );
  expect(one({ keys: [key], active: null })).toContain(en['aiModels.noneUsed']);
  // One name and one line each, one control for the service and one for each
  // key, and no heading of its own.
  const rowsOf = (html: string) =>
    html
      .split('data-key-row=')
      .slice(1)
      .map((row) => row.split('data-not-loaded')[0] ?? '');
  const rows = rowsOf(draw());
  expect(rows.length).toBe(2);
  for (const [at, row] of rows.entries()) {
    const keysHere = STATE.providers?.[at]?.keys.length ?? 0;
    expect(row.match(/<h4/g)).toHaveLength(1);
    expect(row.match(/<button/g)).toHaveLength(1 + keysHere);
  }
  // Until the engine is there, the list is shown and nothing can be pressed.
  const waiting = rowsOf(draw({ waiting: true }));
  expect(waiting.length).toBe(2);
  for (const row of waiting)
    for (const button of row.match(/<button[^>]*>/g) ?? [])
      expect(button).toContain('disabled=""');
});

test('without saving, the page says what still works and how to stop it, and offers nothing that would fail', () => {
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
    expect(html).toContain(words['aiModels.keysSaved'].replace('{n}', '2'));
    for (const id of ['add', 'kept', 'noneUsed', 'keptUnclear'] as const)
      expect(html).not.toContain(words[`aiModels.${id}`]);
    for (const id of ['addFor', 'moreFor'] as const)
      expect(html).not.toContain(words[`aiModels.${id}`].replace(/\{.*/, ''));
  }
  const [inEnglish, inVietnamese] = [en, vi].map(
    (words) => words['aiModels.keptNever']
  );
  expect(inEnglish).toContain('Keys you saved earlier still work.');
  expect(inEnglish).toContain('cancel it at the service');
  expect(inEnglish).not.toMatch(/later version/i);
  expect(inVietnamese).toContain('Các khóa bạn đã lưu trước đây vẫn dùng được.');
  expect(inVietnamese).toContain('hủy khóa đó tại dịch vụ');
  expect(inVietnamese).not.toMatch(/phiên bản sau/i);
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
  const taken = ['key 1', 'Key 3'];
  expect(freeName(taken, name)).toBe('Key 2');
  // A key without a name shows with a number that no other one has.
  const keys = ['', 'Key 1', ''].map((label, id) => ({
    ...{ id: String(id), label, state: 'saved' as const },
  }));
  expect(shownNames(keys, name)).toEqual(['Key 2', 'Key 1', 'Key 3']);
});

test('a service without a model says so instead of its key alone', () => {
  const service = {
    ...({ provider: 'tuturuuu-ai', label: 'Tuturuuu AI Studio' } as const),
    ...{ active: 'default', refused: false },
  };
  const key = { id: 'default', label: '', state: 'saved' as const };
  const rowOf = (need: 'key' | 'setup' | 'wait', keys = [key]) => {
    const { provider, label } = service;
    const html = draw({
      more: [{ provider, label, need }],
      providers: [{ ...service, keys }],
    });
    return html.split('data-key-row=')[1] ?? '';
  };
  expect(rowOf('setup')).toContain('isn’t running or has no model');
  expect(rowOf('setup', [])).toContain(en['aiModels.noKey']);
  for (const need of ['key', 'wait'] as const)
    expect(rowOf(need)).toContain(en['aiModels.keySaved']);
});

test('every answer of a service and every reason has plain words', () => {
  for (const words of [en, vi]) {
    const said = KEY_ANSWERS.map((one) => words[`aiModels.answer.${one}`]);
    expect(new Set(said).size).toBe(KEY_ANSWERS.length);
    for (const text of said) {
      expect(text).toContain('{service}');
      expect(text).toContain('{name}');
    }
    const reasons = AI_MODELS_CODES.filter((code) => code !== 'cancelled').map(
      (code) => words[`aiModels.${code}`]
    );
    // No status, no code and no name from inside the app.
    for (const text of [...said, ...reasons])
      expect(text).not.toMatch(/HTTP|\b[45]\d\d\b|JSON|error|Lumen|_/);
  }
  // Nobody knows that here, so nobody says it.
  expect(en['aiModels.failed']).not.toContain('Nothing was changed');
  expect(en['aiModels.unknown']).not.toContain('Nothing was changed');
});
