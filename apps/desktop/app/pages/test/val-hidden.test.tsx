import { expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import { ValRow, valQuery } from '../src/ui/app/settings/val-switch';
import { ValKey } from '../src/ui/app/settings/val-key';
import { ValChoices, transcriptAfter } from '../src/ui/routes/chat/val';
import { errorFor, requestVal, valState } from '../src/ui/app/val-calls';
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
            <ValChoices choose={() => {}} />
          </QueryClientProvider>
        </I18nProvider>
      );
      expect(html).not.toContain('RMIT Val');
      expect(html).not.toContain('<button');
      client.clear();
    }
  );
});

test('an app that takes no key says where to add it, without a button', async () => {
  await withBridge(
    async () => ({ ok: false, why: 'failed' }),
    async () => {
      const client = new QueryClient();
      client.setQueryData(['settings-mac', 'val-key'], {
        on: true,
        saved: false,
        round: 1,
        problem: 'elsewhere',
      });
      const html = renderToString(
        <I18nProvider>
          <QueryClientProvider client={client}>
            <ValKey />
          </QueryClientProvider>
        </I18nProvider>
      );
      expect(html).toContain(en['val.elsewhere']);
      expect(html).not.toContain('<button');
      expect(vi['val.elsewhere']).toContain('Tuturuuu (Canary)');
      client.clear();
    }
  );
});

test('loss of IPC after submission warns of uncertain delivery in both languages', async () => {
  let handed = false;
  await withBridge(
    async () => {
      handed = true;
      throw new Error('closed');
    },
    async () => {
      const reply = await requestVal('val.review', {});
      expect(handed).toBe(true);
      expect(reply.kind).toBe('uncertain');
      const key = errorFor(reply);
      if (key !== 'val.uncertain') throw new Error('missing warning');
      expect(en[key]).toContain('may have received');
      expect(vi[key]).toContain('có thể đã nhận');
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
        const review = await requestVal('val.review', {});
        const enroll = await requestVal('val.enroll', { round: 1 });
        expect(errorFor(review)).toBe(
          why === 'unknown' ? 'val.uncertain' : 'val.notSent'
        );
        expect(errorFor(enroll, 'val.enroll')).toBe(
          why === 'unknown' ? 'val.saveUnknown' : 'val.saveFailed'
        );
      }
    );
  }
});

test('an oversized answer stays readable with a no-history warning', () => {
  const small = { question: 'a', answer: 'b' };
  const full = { question: 'q', answer: 'x'.repeat(59_999) };
  expect(transcriptAfter([], full).warning).toBeNull();
  expect(transcriptAfter([small], full).warning).toBe('val.trimmed');
  const oversized = { ...full, answer: full.answer + 'x' };
  const shown = transcriptAfter([small], oversized);
  expect(shown.turns).toEqual([oversized]);
  expect(shown.warning).toBe('val.oversized');
  expect(en['val.oversized']).toContain('without any earlier');
  expect(vi['val.oversized']).toContain('không kèm');
  expect(transcriptAfter(shown.turns, small)).toEqual({
    turns: [small],
    warning: 'val.trimmed',
  });
});
