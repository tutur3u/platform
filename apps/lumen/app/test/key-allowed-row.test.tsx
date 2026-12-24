import { afterEach, expect, test } from 'bun:test';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { renderToStaticMarkup } from 'react-dom/server';
import type { BackgroundUse } from '../src/secrets/background-keys';
import type { KeyAccess } from '../src/secrets/key-reads';
import { KeyAccessRow } from '../src/ui/components/key-access';
import { KeysSection } from '../src/ui/components/keys-section';
import { workspacesQuery } from '../src/ui/components/project-settings';
import { I18nProvider } from '../src/ui/i18n';
import { en } from '../src/ui/i18n/en';
import { vi } from '../src/ui/i18n/vi';
import { keysQuery } from '../src/ui/keys-api';
import { pretendBrowser } from './benchmark-sample';

let restore = () => {};
afterEach(() => restore());

function row(language: 'en' | 'vi', background: BackgroundUse | null, access: KeyAccess = 'unread') {
  restore();
  restore = pretendBrowser(language);
  const provider = { name: 'openai', label: 'OpenAI', active: 'default', access, background, slots: [] };
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={new QueryClient()}><KeyAccessRow provider={provider} mac /></QueryClientProvider></I18nProvider>)
    .replace(/<[^>]+>/g, '\n');
}

test('Settings says whether background work may use the key, and offers the other choice', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    for (const use of ['allowed', 'ask', 'withdrawn'] as const) {
      const text = row(language, use);
      expect(text).toContain(words['keyAccess.background']);
      expect(text).toContain(words[`keyAccess.background.${use}`].replace('{provider}', 'OpenAI'));
      expect(text.includes(words['keyAccess.stop'])).toBe(use === 'allowed');
      expect(text.includes(`\n${words['keyAccess.allow']}\n`)).toBe(use !== 'allowed');
    }
    // A build that keeps no such choice offers none, and a refused key has its own row.
    expect(row(language, null)).toBe('');
    expect(row(language, 'allowed', 'denied')).not.toContain(words['keyAccess.stop']);
  }
});

/** The keys of a provider in Settings, as a project sees them. */
function section(language: 'en' | 'vi', { background = 'allowed' as BackgroundUse, own = false, settled = true, projects = 2 } = {}) {
  restore();
  restore = pretendBrowser(language);
  const client = new QueryClient();
  client.setQueryData(keysQuery.queryKey, { store: 'keychain', keychain: 'on', available: true, mac: true, slots: 'ok', keys: [],
    providers: [{ name: 'openai', label: 'OpenAI', active: 'default', access: 'unread', background, slots: [] }] });
  client.setQueryData(['ai-scope'], { groups: { models: false, index: false, background: false, budget: false }, keys: { openai: own }, lost: {}, older: [], here: false, settled });
  client.setQueryData(workspacesQuery.queryKey, { root: 'a', current: 'a', workspaces: [{ id: 'w', name: 'Local', projects: Array.from({ length: projects }, (_, at) => ({ id: `p${at}`, name: `P${at}` })) }] } as never);
  return renderToStaticMarkup(<I18nProvider><QueryClientProvider client={client}><KeysSection provider="openai" name="OpenAI" /></QueryClientProvider></I18nProvider>)
    .replace(/<[^>]+>/g, '\n');
}

test('beside "Stop allowing" and "Allow key" stands that it counts in every project, only where projects share the key', () => {
  for (const [language, words] of [['en', en], ['vi', vi]] as const) {
    const line = (button: 'stop' | 'allow') => words['keyAccess.shared'].replace('{action}', words[`keyAccess.${button}`]);
    for (const background of ['allowed', 'ask', 'withdrawn'] as const) {
      const [here, other] = background === 'allowed' ? ['stop', 'allow'] as const : ['allow', 'stop'] as const;
      const text = section(language, { background });
      expect([text.includes(line(here)), text.includes(line(other))]).toEqual([true, false]);
      // A key of the project itself, no key for all yet, or one project alone.
      for (const seen of [{ own: true }, { settled: false }, { projects: 1 }]) {
        const alone = section(language, { background, ...seen });
        expect(alone).toContain(words['keyAccess.background']);
        expect([alone.includes(line(here)), alone.includes(line(other))]).toEqual([false, false]);
      }
    }
  }
});
