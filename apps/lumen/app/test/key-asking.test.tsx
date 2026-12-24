// What the page shows and how often it looks while a saved key is read. No key and no keychain is involved.
import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import { KeyAccessRow, keysAgain } from '../src/ui/components/key-access';
import { I18nProvider } from '../src/ui/i18n';
import type { KeyStatus, ProviderKeys } from '../src/ui/keys-api';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
afterEach(() => restore());

const provider = (access: ProviderKeys['access']): ProviderKeys => ({ name: 'openai', label: 'OpenAI', active: 'default', access, slots: [] });
const status = (...access: ProviderKeys['access'][]) => ({ providers: access.map(provider) }) as KeyStatus;
const row = (access: ProviderKeys['access']) => {
  restore();
  restore = pretendBrowser('en');
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={new QueryClient()}><KeyAccessRow provider={provider(access)} mac /></QueryClientProvider></I18nProvider>);
};

test('the row in Settings says nothing while a key is only read', () => {
  for (const access of ['reading', 'read', 'unread', null] as const) expect(row(access)).toBe('');
  expect(row('asking')).toContain('macOS is asking whether Lumen may use its saved key');
  expect(row('denied')).toContain('Try again');
});

test('the page looks every second while a key is read, also when no request of its own is open', () => {
  for (const busy of [true, false]) {
    expect(keysAgain(status('read', 'reading'), busy)).toBe(1_000);
    expect(keysAgain(status('asking'), busy)).toBe(1_000);
    expect(keysAgain(status('read', null), busy)).toBe(false);
  }
  expect([keysAgain(status('unread'), true), keysAgain(status('unread'), false)]).toEqual([1_000, false]);
  expect([keysAgain(undefined, true), keysAgain(undefined, false)]).toEqual([1_000, false]);
});
