import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { AiModelsState } from '../../src/shared/ai-models';

const MENU = '../src/ui/components/single-line-menu';
const LEFT = 'it isn’t certain that it is deleted';
const key = { id: 'default', label: 'Key 1', state: 'saved' as const };
const state = (isReady: boolean): AiModelsState => ({
  isOff: false,
  models: isReady
    ? [{ provider: 'openai', label: 'OpenAI', model: 'm', place: 'cloud' }]
    : [],
  ...{ more: [], chat: null, background: false, isPaused: false },
  jobs: { ask: null, suggest: null, connect: null },
  keys: 'keychain',
  providers: [],
});
let removed = false;
let isReady = true;
const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>'
);
Object.assign(window, {
  tuturuuu: {
    onClear: () => () => {},
    call: async (name: string) => ({
      ok: true,
      value: {
        value: name.startsWith('keys.') ? { removed } : state(isReady),
      },
    }),
  },
});
const page = {
  ...{ window, document },
  navigator: { language: 'en', onLine: true, userAgent: '' },
};
const before = new Map<string, PropertyDescriptor | undefined>();
let menu: object;
beforeAll(async () => {
  for (const [name, value] of Object.entries(page)) {
    before.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { configurable: true, value });
  }
  menu = { ...(await import(MENU)) };
  const Plain = ({ children }: { children?: ReactNode }) => <>{children}</>;
  // The menu as plain buttons: this document has no places for it to open at.
  mock.module(MENU, () => ({
    ...Object.fromEntries(Object.keys(menu).map((name) => [name, Plain])),
    DropdownMenuItem: ({
      children,
      onSelect,
    }: {
      children: ReactNode;
      onSelect: () => void;
    }) => (
      <button type="button" data-item="" onClick={onSelect}>
        {children}
      </button>
    ),
  }));
});
afterAll(() => {
  mock.module(MENU, () => menu);
  for (const [name, own] of before)
    if (own) Object.defineProperty(globalThis, name, own);
    else Reflect.deleteProperty(globalThis, name);
});
const settle = () => new Promise((resolve) => setTimeout(resolve, 100));

test('a key that may remain is said after replacing and removing, whatever the check says', async () => {
  const { createRoot } = await import('react-dom/client');
  const { ServiceKeys } = await import('../src/ui/app/settings/model-keys');
  const { I18nProvider } = await import('../src/ui/i18n');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  const said = () => document.querySelector('[role=status]')?.textContent ?? '';
  const choose = async (words: string) => {
    const item = [
      ...document.querySelectorAll<HTMLButtonElement>('[data-item]'),
    ].find((one) => one.textContent === words);
    expect(item).toBeDefined();
    item?.click();
    await settle();
  };
  try {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ServiceKeys
            service={{
              ...{ provider: 'openai', label: 'OpenAI' },
              ...{ active: 'default', refused: false, keys: [key] },
            }}
            state={state(true)}
          />
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
    expect(said()).toBe('Key saved');

    await choose('Replace key');
    expect(said()).toContain(LEFT);
    // Another check tells nothing about the old key, so the words stay.
    await choose('Check key');
    expect(said()).toContain(LEFT);

    isReady = false;
    await choose('Replace key');
    expect(said()).toContain('no models came back');
    expect(said()).toContain(LEFT);

    isReady = true;
    removed = true;
    await choose('Replace key');
    expect(said()).toBe('Connected');
    removed = false;
    await choose('Delete key');
    expect(said()).toContain(LEFT);
  } finally {
    root.unmount();
    await settle();
    client.clear();
  }
});
