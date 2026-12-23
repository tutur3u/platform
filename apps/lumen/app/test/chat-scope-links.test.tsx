import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { linksGoAlong } from '../src/chat/scope-links';
import type { ChatDetail, ChatScope } from '../src/chat/types';
import type { Answers } from '../src/ui/lib/scope-text';
import type { ProviderInfo } from '../src/ui/types';
import { browserPage } from './browser-page';

browserPage();
const of = (id: string, label: string, local: boolean) => ({ id, label, local, canAnswer: true, ready: true, defaultModel: '' }) as ProviderInfo;
const CLOUD: Answers = { provider: of('anthropic', 'Anthropic', false), model: 'some-model' };
const HERE: Answers = { provider: of('lmstudio', 'LM Studio', true), model: 'some-model' };
const client = new QueryClient();
client.setQueryData(['collections'], [{ id: 'plans', name: 'Plans', kind: 'dataset', fields: [], createdAt: 1, updatedAt: 1, count: 3 }]);

/** The places that say what a chat may use, as text. */
async function shown(language: string, scope: ChatScope, answers: Answers) {
  const [{ ChatLimits }, { ChatScopePicker, LinkedNotice }, { EmptyConversation }, { I18nProvider }] = await Promise.all([
    import('../src/ui/components/chat-earlier'), import('../src/ui/components/chat-scope'), import('../src/ui/components/conversation-empty'), import('../src/ui/i18n'),
  ]);
  const detail = { studio: [], turns: [], thread: { id: 'c', scope } } as unknown as ChatDetail;
  const before = Object.getOwnPropertyDescriptor(navigator, 'language')!;
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const text = (node: ReactNode) => renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{node}</I18nProvider></QueryClientProvider>);
  try {
    return {
      head: text(<ChatScopePicker threadId="c" scope={scope} answers={answers} change={() => {}} disabled={false} />),
      start: text(<EmptyConversation scope={scope} answers={answers} hasModel onChoose={() => {}} onAdd={() => {}} onSetup={() => {}} />),
      menu: text(<LinkedNotice scope={scope} names="Plans" answers={answers} />),
      large: text(<ChatLimits detail={detail} answers={answers} />),
    };
  } finally { Object.defineProperty(navigator, 'language', before); }
}

test('a chat says that linked records go along exactly when they do', async () => {
  for (const scope of [{ kind: 'collections', ids: ['plans'] }, { kind: 'records', ids: ['r'] }] as ChatScope[]) {
    for (const [language, says] of [['en', /[Ll]inked records|records linked to them/], ['vi', /bản ghi được liên kết/]] as const) {
      const { menu, ...places } = await shown(language, scope, HERE);
      // The menu offers datasets at any time, so it always says it.
      expect(menu).toMatch(says);
      for (const [place, text] of Object.entries(places)) expect([place, language, says.test(text)]).toEqual([place, language, linksGoAlong(scope)]);
    }
  }
});

test('with a model that does not run on this computer, each place says that linked records are sent', async () => {
  const scope: ChatScope = { kind: 'collections', ids: ['plans'] };
  const sent = { en: ['What is used goes to Anthropic, linked records too.', 'Linked records are sent too'], vi: ['Những gì được dùng sẽ được gửi đến Anthropic, kể cả các bản ghi được liên kết.', 'Gửi cả bản ghi được liên kết'] };
  for (const [language, [whole, short]] of Object.entries(sent)) {
    const { head, start, menu, large } = await shown(language, scope, CLOUD);
    for (const text of [head, start, menu, large]) expect(text).toContain(whole!);
    // On the button itself, not only in its hint.
    expect(head).toContain(`>${short}<`);
  }
  const status = (baseURL: string) => client.setQueryData(['local-provider', 'lmstudio'], { id: 'lmstudio', baseURL, state: 'running', models: [] });
  status('http://127.0.0.1:1234/v1');
  const here = await shown('en', scope, HERE);
  expect(here.head).toContain('>Linked records are used too<');
  expect(JSON.stringify(here)).not.toContain('goes to');
  // Another computer in the network is not this one.
  status('http://192.168.7.7:1234/v1');
  expect((await shown('en', scope, HERE)).large).toContain('What is used goes to LM Studio, linked records too.');
  const { menu, ...places } = await shown('en', { kind: 'all' }, CLOUD);
  expect(JSON.stringify(places)).not.toContain('inked records');
  // Before a dataset is chosen.
  expect(menu).toContain('If you choose a dataset, answers also use linked records in other datasets. What is used goes to Anthropic, linked records too.');
});

test('My profile is named where it goes along, for chosen datasets as for chosen records', async () => {
  const [collections, records]: ChatScope[] = [{ kind: 'collections', ids: ['plans'] }, { kind: 'records', ids: ['r'] }];
  try {
    for (const goes of [true, false]) {
      client.setQueryData(['mind', 'status'], { profileGoesAlong: goes });
      for (const [language, says] of [['en', 'My profile'], ['vi', 'Hồ sơ của tôi']] as const) for (const answers of [CLOUD, HERE]) {
        const { head, start, menu, large } = await shown(language, collections!, answers);
        expect([head, start, menu, large].map((text) => text.includes(says))).toEqual([goes, goes, goes, goes]);
        const chosen = await shown(language, records!, answers);
        expect([chosen.head.includes(says), chosen.large.includes(says)]).toEqual([goes, goes]);
      }
    }
  } finally { client.removeQueries({ queryKey: ['mind', 'status'] }); }
});
