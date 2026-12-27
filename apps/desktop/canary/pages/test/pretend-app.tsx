import { afterEach, beforeEach } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToString } from 'react-dom/server';
import type { OwnAnswer } from '../../src/shared/own-calls';
import { I18nProvider } from '../src/ui/i18n';

const NAMES = ['window', 'navigator', 'document'] as const;

/**
 * An app without internet, for the tests of one file. It answers `waits` only
 * when the test does, in the order of the calls, and says no to the rest.
 */
export function pretendApp(waits: string) {
  const answers: ((answer: OwnAnswer) => void)[] = [];
  const before = NAMES.map((name) =>
    Object.getOwnPropertyDescriptor(globalThis, name)
  );
  const put = (name: string, value: unknown) =>
    Object.defineProperty(globalThis, name, { configurable: true, value });
  const call = (name: string): Promise<OwnAnswer> =>
    name === waits
      ? new Promise((resolve) => answers.push(resolve))
      : Promise.resolve({ ok: false, why: 'failed' });

  beforeEach(() => {
    answers.length = 0;
    put('navigator', { language: 'en', onLine: false });
    put('document', { documentElement: { lang: '' } });
    put('window', { tuturuuu: { call } });
  });
  afterEach(() => {
    for (const [index, name] of NAMES.entries()) {
      const own = before[index];
      if (own) Object.defineProperty(globalThis, name, own);
      else Reflect.deleteProperty(globalThis, name);
    }
  });

  const settle = () => new Promise((resolve) => setTimeout(resolve, 5));
  return {
    settle,
    async answer(index: number, answer: OwnAnswer) {
      const give = answers[index];
      if (!give) throw new Error(`Nothing asked for ${index}`);
      give(answer);
      await settle();
    },
  };
}

/** What a hook gives to the page each time it is drawn. */
export function drawn<Given>(key: string[], known: unknown, use: () => Given) {
  const always = { retry: false, networkMode: 'always' } as const;
  const client = new QueryClient({
    defaultOptions: { queries: always, mutations: always },
  });
  client.setQueryData(key, known);
  return (): Given => {
    const seen: Given[] = [];
    const Probe = () => {
      seen.push(use());
      return null;
    };
    renderToString(
      <I18nProvider>
        <QueryClientProvider client={client}>
          <Probe />
        </QueryClientProvider>
      </I18nProvider>
    );
    const last = seen.at(-1);
    if (last === undefined) throw new Error('Not drawn');
    return last;
  };
}
