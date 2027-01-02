import { afterAll, beforeAll, expect, mock, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { parseHTML } from 'linkedom';
import type { ReactNode } from 'react';
import type { AiModelsState } from '../../src/shared/ai-models';

const MENU = '../src/ui/components/single-line-menu';
const LEFT = 'it isn’t certain that it is deleted';
const key = { id: 'default', label: 'Key 1', state: 'saved' as const };
const state: AiModelsState = {
  isOff: false,
  models: [],
  ...{ more: [], chat: null, background: false, isPaused: false },
  jobs: { ask: null, suggest: null, connect: null },
  keys: 'keychain',
  providers: [],
};
let removed = false;
let isUsed = true;
let answer: string = 'accepted';
/** Replaces the answer to a call. */
const other = new Map<string, object>();
const asked: string[] = [];
const { window, document } = parseHTML(
  '<!doctype html><html><body><div id="root"></div></body></html>'
);
Object.assign(window, {
  tuturuuu: {
    onClear: () => () => {},
    call: async (name: string) => {
      asked.push(name);
      const value =
        name === 'keys.check'
          ? answer
          : name.startsWith('keys.')
            ? { id: '0123abcd', isUsed, removed }
            : state;
      return other.get(name) ?? { ok: true, value: { value } };
    },
  },
});
const page = {
  ...{ window, document },
  navigator: { language: 'en', onLine: true, userAgent: '' },
};
const before = new Map<string, PropertyDescriptor | undefined>();
let menu: object;
/** What each open menu does with the focus when it closes. */
let closes: ((event: Event) => void) | undefined;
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
    DropdownMenuContent: ({
      children,
      onCloseAutoFocus,
    }: {
      children: ReactNode;
      onCloseAutoFocus?: (event: Event) => void;
    }) => {
      closes = onCloseAutoFocus;
      return <>{children}</>;
    },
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

const button = (words: string) => {
  const found = [
    ...document.querySelectorAll<HTMLButtonElement>('button'),
  ].find(
    (one) =>
      one.textContent === words || one.getAttribute('aria-label') === words
  );
  expect([words, !!found]).toEqual([words, true]);
  return found;
};
const said = () => document.querySelector('[role=status]')?.textContent ?? '';
const press = async (words: string) => {
  button(words)?.click();
  await settle();
};

test('a saved key shows as saved, whatever this page may ask after it', async () => {
  const { createRoot } = await import('react-dom/client');
  const { KeyControls } = await import('../src/ui/app/settings/api-keys');
  const { en } = await import('../src/ui/app/texts/models');
  const { I18nProvider } = await import('../src/ui/i18n');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  const service = { provider: 'openai', label: 'OpenAI', refused: false };
  const list = (active: string | null, keys: object[]) => ({
    ok: true,
    value: {
      value: { ...state, providers: [{ ...service, active, keys }] },
    },
  });
  const refuses = { ok: false, why: 'failed' };
  // Only Settings, Models may look for models again.
  other.set('models.state', refuses);
  other.set('val.keyState', refuses);
  other.set('models.local', list('default', [key]));
  asked.length = 0;
  try {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <KeyControls />
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
    expect(said()).toBe('Key saved');

    // Not even the list can be read again: what the answer said stays.
    other.set('models.local', refuses);
    await press('Add a key for OpenAI');
    expect(said()).toBe('2 keys saved');
    expect(document.querySelectorAll('[data-saved-key]')).toHaveLength(2);
    expect(document.body.textContent).toContain('Key 2');
    expect(document.body.textContent).not.toContain('Nothing was changed');

    // The key is there, and the step after it has words of its own.
    isUsed = false;
    await press('Replace key');
    expect(said()).toBe(en['aiModels.savedNotUsed']);
    isUsed = true;

    other.set('keys.add', { ok: true, value: { code: 'key_already_saved' } });
    await press('Add a key for OpenAI');
    expect(said()).toBe(en['aiModels.key_already_saved']);

    for (const one of ['refused', 'no_credit', 'no_connection'] as const) {
      answer = one;
      await press('Check key');
      expect(said()).toBe(
        en[`aiModels.answer.${one}`]
          .replaceAll('{service}', 'OpenAI')
          .replaceAll('{name}', 'Key 1')
      );
    }
    // Only what may help is offered.
    await press('Try again');
    expect(asked).not.toContain('models.state');
  } finally {
    answer = 'accepted';
    other.clear();
    root.unmount();
    await settle();
    client.clear();
  }
});

test('a key that may remain is said after replacing and removing, whatever the check says', async () => {
  const { createRoot } = await import('react-dom/client');
  const { ServiceKeys } = await import('../src/ui/app/settings/model-keys');
  const { I18nProvider } = await import('../src/ui/i18n');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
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
            state={state}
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

    answer = 'refused';
    await choose('Check key');
    expect(said()).toContain('didn’t accept Key 1');
    expect(said()).toContain(LEFT);

    removed = true;
    await choose('Replace key');
    expect(said()).toBe('Key saved');
    removed = false;
    await choose('Delete key');
    expect(said()).toContain(LEFT);
  } finally {
    root.unmount();
    await settle();
    client.clear();
  }
});

test('the field for a new name keeps the focus when the menu closes', async () => {
  const { createRoot } = await import('react-dom/client');
  const { ServiceKeys } = await import('../src/ui/app/settings/model-keys');
  const { I18nProvider } = await import('../src/ui/i18n');
  const client = new QueryClient();
  const root = createRoot(document.getElementById('root') as never);
  /** Whether the focus stays where it is, as the menu asks when it closes. */
  const staysAfterClose = () => {
    let stays = false;
    closes?.({ preventDefault: () => (stays = true) } as never);
    return stays;
  };
  try {
    root.render(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ServiceKeys
            service={{
              ...{ provider: 'openai', label: 'OpenAI', refused: false },
              active: '0123abcd',
              keys: [{ ...key, id: '0123abcd' }],
            }}
            state={state}
          />
        </QueryClientProvider>
      </I18nProvider>
    );
    await settle();
    expect(closes).toBeDefined();
    await press('Rename');
    expect(document.querySelector('form input')).not.toBeNull();
    expect(staysAfterClose()).toBe(true);
    // The next time nothing opens, so the focus goes back to the menu's button.
    expect(staysAfterClose()).toBe(false);
  } finally {
    root.unmount();
    await settle();
    client.clear();
  }
});
