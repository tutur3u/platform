import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { ValRow, valQuery } from '../src/ui/app/settings/val-switch';
import { ValKey } from '../src/ui/app/settings/val-key';
import { valModels } from '../src/ui/routes/chat/val-models';
import { errorFor, requestVal, valState } from '../src/ui/app/val-calls';
import * as models from '../src/ui/app/texts/models';
import { en, vi } from '../src/ui/app/texts/val-actions';
import { I18nProvider } from '../src/ui/i18n';

async function withBridge(
  call: (name: string) => Promise<unknown>,
  body: () => Promise<void>
) {
  const previous = new Map<string, PropertyDescriptor | undefined>();
  for (const [name, value] of Object.entries({
    window: { tuturuuu: { call } },
    document: { documentElement: { lang: '' } },
    navigator: { language: 'en', onLine: true },
  })) {
    previous.set(name, Object.getOwnPropertyDescriptor(globalThis, name));
    Object.defineProperty(globalThis, name, { value, configurable: true });
  }
  try {
    await body();
  } finally {
    for (const [name, old] of previous) {
      if (old) Object.defineProperty(globalThis, name, old);
      else Reflect.deleteProperty(globalThis, name);
    }
  }
}

test('Labs, Models and Chat have no Val controls after all three calls are refused', async () => {
  const names: string[] = [];
  await withBridge(
    async (name) => {
      names.push(name);
      return { ok: false, why: 'failed' };
    },
    async () => {
      const client = new QueryClient();
      await client.prefetchQuery(valQuery);
      await client.fetchQuery({
        queryKey: ['settings-mac', 'val-key'],
        queryFn: () => valState('val.keyState'),
      });
      await client.fetchQuery({
        queryKey: ['chat-page', 'val-catalogue'],
        queryFn: () => valState('val.catalogue'),
      });
      expect(names).toEqual(['val.switch', 'val.keyState', 'val.catalogue']);
      expect(client.getQueryState(valQuery.queryKey)?.status).toBe('error');
      expect(client.getQueryData(['settings-mac', 'val-key'])).toBeNull();
      expect(client.getQueryData(['chat-page', 'val-catalogue'])).toBeNull();
      const html = renderToString(
        <I18nProvider>
          <QueryClientProvider client={client}>
            <ValRow />
            <ValKey />
          </QueryClientProvider>
        </I18nProvider>
      );
      expect(html).not.toContain('RMIT Val');
      expect(html).not.toContain('<button');
      expect(
        valModels(client.getQueryData(['chat-page', 'val-catalogue']))
      ).toEqual([]);
      client.clear();
    }
  );
});

test('Val is one row like the others, with one line about its key', async () => {
  const base = {
    ...{ on: true, saved: false, connected: false, round: 1 },
    ...{ active: null, keys: [] },
  };
  const key = { id: 'default', label: '', state: 'saved' };
  const other = { ...key, id: '0123abcd', label: 'Lab' };
  const saved = { ...base, saved: true, active: 'default', keys: [key] };
  const draw = (state: object, language: string) => {
    let html = '';
    Object.defineProperty(globalThis, 'navigator', {
      value: { language, onLine: true },
      configurable: true,
    });
    const client = new QueryClient();
    client.setQueryData(['settings-mac', 'val-key'], state);
    html = renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <ValKey />
        </QueryClientProvider>
      </I18nProvider>
    );
    client.clear();
    return html;
  };
  await withBridge(
    async () => ({ ok: false, why: 'failed' }),
    async () => {
      for (const [language, words] of [
        ['en', { ...models.en, ...en }],
        ['vi', { ...models.vi, ...vi }],
      ] as const) {
        for (const [state, line, buttons] of [
          [base, 'val.who', 1],
          [saved, 'val.needsCheck', 2],
          [{ ...saved, connected: true }, 'aiModels.keySaved', 2],
          [{ ...saved, on: false }, 'val.isOff', 1],
          [{ ...saved, problem: 'damaged' }, 'val.damaged', 2],
          [
            { ...saved, keys: [key, other], active: null },
            'aiModels.noneUsed',
            5,
          ],
        ] as const) {
          const html = draw(state, language);
          expect(html).toContain(words[line]);
          expect(html.match(/<button/g)).toHaveLength(buttons);
          // The first key has no name of its own until the person gives it one.
          if (state.keys.length)
            expect(html).toContain(
              words['aiModels.keyNumber'].replace('{n}', '1')
            );
          expect(html.match(/<h[1-6]/g)).toHaveLength(1);
        }
      }
    }
  );
});

test('lost enrollment acknowledgement asks to check key status in both languages', async () => {
  await withBridge(
    async () => {
      throw new Error('lost');
    },
    async () => {
      const reply = await requestVal('val.enroll', { round: 1 });
      expect(reply.kind).toBe('uncertain');
      expect(errorFor(reply, 'val.enroll')).toBe('val.saveUnknown');
      expect(en['val.saveUnknown']).toContain('Check its status');
      expect(vi['val.saveUnknown']).toContain('kiểm tra trạng thái');
    }
  );
});

test('local refusals and lost acknowledgements have distinct outcomes', async () => {
  for (const why of ['failed', 'not-allowed', 'unknown']) {
    await withBridge(
      async () => ({ ok: false, why }),
      async () => {
        const enroll = await requestVal('val.enroll', { round: 1 });
        expect(errorFor(enroll, 'val.enroll')).toBe(
          why === 'unknown' ? 'val.saveUnknown' : 'val.saveFailed'
        );
      }
    );
  }
});

test('each reason for an unsaved key has its own text', () => {
  const texts = (
    ['save-engine', 'save-backups', 'save-changed', 'save-keychain'] as const
  ).map((kind) => errorFor({ kind }, 'val.enroll'));
  expect(new Set(texts).size).toBe(4);
  for (const text of texts) {
    if (!text) throw new Error('No text');
    expect(en[text as keyof typeof en]).toContain('not saved');
    expect(vi[text as keyof typeof vi]).toContain('Chưa lưu');
  }
});
