import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { afterEach, expect, test } from 'bun:test';
import { renderToStaticMarkup } from 'react-dom/server';
import { type ChatDetail, type ChatScope, observedChat } from '../src/chat/types';
import type { MindStatus } from '../src/mind/types';
import { dispatch } from '../src/server/router';
import { ChatScopePicker } from '../src/ui/components/chat-scope';
import { I18nProvider } from '../src/ui/i18n';
import { mindStatusQuery } from '../src/ui/mind-api';
import { fakeStudio, MODEL, openWith } from './fake-lm-studio';

const cleanup: (() => void)[] = [];
afterEach(() => { while (cleanup.length) cleanup.pop()!(); });

test.each([
  { recall: false, profile: { role: 'harbour-pilot' }, goes: false },
  { recall: true, profile: {}, goes: false },
  // A name alone says nothing about the person, and is not sent.
  { recall: true, profile: { name: 'harbour-pilot' }, goes: false },
  { recall: true, profile: { role: 'harbour-pilot' }, goes: true },
])('the text beside a question about chosen records names My profile only when it is sent: %j', async ({ recall, profile, goes }) => {
  const studio = fakeStudio({ loaded: 32_768 });
  const app = openWith(studio.fetcher, cleanup);
  const call = async <T,>(method: string, path: string, body?: object) => await dispatch(app.routes, new Request(`http://localhost${path}`, {
    method, ...(body && { headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) }),
  })) as T;
  await call('PUT', '/api/mind/settings', { recall });
  await call('PUT', '/api/mind/profile/me', profile);
  const [chosen] = app.store.createRecords('default-notes', [{ title: 'Harbour plan' }]);
  const scope: ChatScope = { kind: 'records', ids: [chosen!.id] };
  const { id } = await call<{ id: string }>('POST', '/api/chat', { scope });

  const client = new QueryClient();
  client.setQueryData(mindStatusQuery.queryKey, await call<MindStatus>('GET', '/api/mind/status'));
  const text = (language: string, shown: ChatScope) => {
    const page = globalThis.document;
    const before = Object.getOwnPropertyDescriptor(navigator, 'language');
    // Only while the text is drawn: a model is not asked from inside a page.
    globalThis.document = { documentElement: {} } as Document;
    Object.defineProperty(navigator, 'language', { value: language, configurable: true });
    try {
      return renderToStaticMarkup(<QueryClientProvider client={client}><I18nProvider>
        <ChatScopePicker threadId={id} scope={shown} answers={{ model: '' }} change={() => {}} onLinked={() => {}} disabled={false} />
      </I18nProvider></QueryClientProvider>);
    } finally {
      globalThis.document = page;
      if (before) Object.defineProperty(navigator, 'language', before); else Reflect.deleteProperty(navigator, 'language');
    }
  };
  const english = text('en', scope), vietnamese = text('vi', scope);
  expect(english).toContain('selected records');
  expect(vietnamese).toContain('bản ghi đã chọn');

  const sent = await call<Response>('POST', `/api/chat/${id}/send`, {
    question: 'What is the harbour plan?', provider: 'lmstudio', model: MODEL, observed: observedChat(await call<ChatDetail>('GET', `/api/chat/${id}`)),
  });
  expect(await sent.text()).toContain('"done"');
  const request = JSON.stringify(studio.state.chats);
  expect(request).toContain('Harbour plan');

  expect({ sent: request.includes('harbour-pilot'), english: english.includes('My profile'), vietnamese: vietnamese.includes('Hồ sơ của tôi') })
    .toEqual({ sent: goes, english: goes, vietnamese: goes });
  expect(text('en', { kind: 'all' })).not.toContain('My profile');
}, 60_000);
