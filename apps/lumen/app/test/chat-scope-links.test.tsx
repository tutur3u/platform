import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { expect, test } from 'bun:test';
import type { ReactNode } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { ChatDetail, ChatScope } from '../src/chat/types';
import type { Answers } from '../src/ui/lib/scope-text';
import type { ProviderInfo } from '../src/ui/types';
import { browserPage } from './browser-page';

browserPage();
const of = (id: string, label: string, local: boolean) => ({ id, label, local, canAnswer: true, ready: true, defaultModel: '' }) as ProviderInfo;
const CLOUD: Answers = { provider: of('anthropic', 'Anthropic', false), model: 'some-model' };
const HERE: Answers = { provider: of('lmstudio', 'LM Studio', true), model: 'some-model' };
const client = new QueryClient();
client.setQueryData(['collections'], [['plans', 'Plans'], ['finance', 'Finance'], ['crew', 'Crew']].map(([id, name]) => ({ id, name, kind: 'dataset', fields: [], createdAt: 1, updatedAt: 1, count: 3 })));

/** The places that say what a chat may use, as text. */
async function shown(language: string, scope: ChatScope, answers: Answers, linked?: boolean, counts: Record<string, number> = {}) {
  const [{ ChatLimits }, { ChatScopePicker, LinkedNotice }, { EmptyConversation }, { LinkedElsewhere }, { I18nProvider }] = await Promise.all([
    import('../src/ui/components/chat-earlier'), import('../src/ui/components/chat-scope'), import('../src/ui/components/conversation-empty'), import('../src/ui/components/chat-elsewhere'), import('../src/ui/i18n'),
  ]);
  const detail = { studio: [], turns: [], thread: { id: 'c', scope, linked } } as unknown as ChatDetail;
  const before = Object.getOwnPropertyDescriptor(navigator, 'language')!;
  Object.defineProperty(navigator, 'language', { value: language, configurable: true });
  const text = (node: ReactNode) => renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>{node}</I18nProvider></QueryClientProvider>);
  try {
    return {
      head: text(<ChatScopePicker threadId="c" scope={scope} linked={linked} answers={answers} change={() => {}} onLinked={() => {}} disabled={false} />),
      start: text(<EmptyConversation scope={scope} linked={linked} answers={answers} onChoose={() => {}} onAdd={() => {}} />),
      menu: text(<LinkedNotice scope={scope} linked={linked} names="Plans" answers={answers} onLinked={() => {}} />),
      under: text(<LinkedElsewhere counts={counts} onInclude={linked ? undefined : () => {}} />),
      large: text(<ChatLimits detail={detail} answers={answers} />),
    };
  } finally { Object.defineProperty(navigator, 'language', before); }
}

const PLANS: ChatScope = { kind: 'collections', ids: ['plans'] };

test('a limited chat says that it uses only its datasets, until linked records are included', async () => {
  const only = { en: ['Answers use only the records in Plans.', 'Include linked records', 'Leave out linked records'], vi: ['Câu trả lời chỉ dựa trên các bản ghi trong Plans.', 'Dùng thêm bản ghi được liên kết', 'Không dùng bản ghi được liên kết'] };
  for (const [language, [whole, include, leave]] of Object.entries(only)) {
    const without = await shown(language, PLANS, CLOUD, false);
    for (const place of ['head', 'start', 'menu', 'large'] as const) expect([place, without[place].includes(whole!)]).toEqual([place, true]);
    expect(without.menu).toContain(`>${include}<`);
    expect(JSON.stringify(without)).not.toMatch(/Anthropic|Linked records are|Gửi cả/);
    const included = await shown(language, PLANS, CLOUD, true);
    expect(JSON.stringify(included)).not.toContain(whole!);
    // Both where the chat is chosen and in the large window it can be taken back.
    for (const place of ['menu', 'large'] as const) expect(included[place]).toContain(`>${leave}<`);
  }
  // Nothing to choose for any other chat, and nothing said about links.
  for (const scope of [{ kind: 'all' }, { kind: 'records', ids: ['r'] }] as ChatScope[]) {
    const { menu, head, start, large } = await shown('en', scope, CLOUD);
    expect(menu).toContain('If you choose a dataset, answers use only its records.');
    expect(menu).not.toContain('<button');
    expect(head + start + large).not.toMatch(/linked records|Answers use only/i);
  }
});

test('with a model that does not run on this computer, each place says that linked records are sent', async () => {
  const sent = { en: ['What is used goes to Anthropic, linked records too.', 'Linked records are sent too'], vi: ['Những gì được dùng sẽ được gửi đến Anthropic, kể cả các bản ghi được liên kết.', 'Gửi cả bản ghi được liên kết'] };
  for (const [language, [whole, short]] of Object.entries(sent)) {
    const { head, start, menu, large } = await shown(language, PLANS, CLOUD, true);
    for (const text of [head, start, menu, large]) expect(text).toContain(whole!);
    // On the button itself, not only in its hint.
    expect(head).toContain(`>${short}<`);
  }
  const status = (baseURL: string) => client.setQueryData(['local-provider', 'lmstudio'], { id: 'lmstudio', baseURL, state: 'running', models: [] });
  status('http://127.0.0.1:1234/v1');
  const here = await shown('en', PLANS, HERE, true);
  expect(here.head).toContain('>Linked records are used too<');
  expect(JSON.stringify(here)).not.toContain('goes to');
  // Another computer in the network is not this one.
  status('http://192.168.7.7:1234/v1');
  expect((await shown('en', PLANS, HERE, true)).large).toContain('What is used goes to LM Studio, linked records too.');
});

test('under an answer stands how many linked records were left out, where they are, and the way to include them', async () => {
  const under = async (language: string, counts: Record<string, number>, linked = false) => (await shown(language, PLANS, CLOUD, linked, counts)).under;
  expect(await under('en', { finance: 2 })).toContain('2 linked records in Finance were not used.');
  expect(await under('en', { finance: 1 })).toContain('1 linked record in Finance was not used.');
  expect(await under('en', { finance: 2, crew: 1 })).toContain('3 linked records were not used: 2 in Finance, 1 in Crew.');
  expect(await under('vi', { finance: 2 })).toContain('2 bản ghi được liên kết trong Finance không được dùng.');
  expect(await under('vi', { finance: 2, crew: 1 })).toContain('3 bản ghi được liên kết không được dùng: 2 trong Finance, 1 trong Crew.');
  // A dataset that was deleted since.
  expect(await under('en', { gone: 2 })).toContain('2 linked records in another dataset were not used.');
  expect(await under('en', { finance: 1, gone: 2, 'gone-too': 1 })).toContain('4 linked records were not used: 1 in Finance, 3 in another dataset.');
  expect(await under('vi', { gone: 2 })).toContain('2 bản ghi được liên kết trong bộ dữ liệu khác không được dùng.');
  expect(await under('en', { finance: 2 })).toContain('>Include them in this chat<');
  expect(await under('vi', { finance: 2 })).toContain('>Dùng cả trong cuộc trò chuyện này<');
  // They are included already.
  expect(await under('en', { finance: 2 }, true)).not.toContain('<button');
  expect(await under('en', {})).toBe('');
});

test('an answer that did without the one before it says so, and what helps', async () => {
  const [{ AnswerApart }, { I18nProvider }] = await Promise.all([import('../src/ui/components/chat-elsewhere'), import('../src/ui/i18n')]);
  const before = Object.getOwnPropertyDescriptor(navigator, 'language')!;
  const says = { en: ['The model did not get the answer before this one', 'Say in full what you mean', '>Include linked records<'], vi: ['Mô hình không nhận được câu trả lời trước', 'Hãy viết rõ ý bạn', '>Dùng thêm bản ghi được liên kết<'] };
  try {
    for (const [language, words] of Object.entries(says)) {
      Object.defineProperty(navigator, 'language', { value: language, configurable: true });
      const text = (onInclude?: () => void) => renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider><AnswerApart onInclude={onInclude} /></I18nProvider></QueryClientProvider>);
      for (const word of words) expect(text(() => {})).toContain(word);
      expect(text()).not.toContain('<button');
    }
  } finally { Object.defineProperty(navigator, 'language', before); }
});

test('My profile is named where it goes along: for chosen records, and for chosen datasets once linked records are included', async () => {
  const [collections, records]: ChatScope[] = [{ kind: 'collections', ids: ['plans'] }, { kind: 'records', ids: ['r'] }];
  try {
    for (const goes of [true, false]) {
      client.setQueryData(['mind', 'status'], { profileGoesAlong: goes });
      for (const [language, says] of [['en', 'My profile'], ['vi', 'Hồ sơ của tôi']] as const) for (const answers of [CLOUD, HERE]) {
        const { head, start, menu, large } = await shown(language, collections!, answers, true);
        expect([head, start, menu, large].map((text) => text.includes(says))).toEqual([goes, goes, goes, goes]);
        expect(JSON.stringify(await shown(language, collections!, answers, false))).not.toContain(says);
        const chosen = await shown(language, records!, answers);
        expect([chosen.head.includes(says), chosen.large.includes(says)]).toEqual([goes, goes]);
      }
    }
  } finally { client.removeQueries({ queryKey: ['mind', 'status'] }); }
});
