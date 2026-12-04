// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterAll, afterEach, beforeAll, expect, it, vi } from 'vitest';
import {
  clearLiveSession,
  type LiveSessionControls,
  type LiveSessionSnapshot,
  publishLiveSession,
} from '../../live-assistant/live-session-store';

const { ask } = vi.hoisted(() => ({ ask: vi.fn() }));
vi.mock('../prejoin/prejoin-context', async (original) => ({
  ...(await original<typeof import('../prejoin/prejoin-context')>()),
  useMeetUxV2: () => false,
}));
vi.mock('@tuturuuu/internal-api', () => ({
  askPersonalMeetAssistant: ask,
  readPrivateMiraPolicy: vi.fn(),
  setPrivateMiraChoice: vi.fn(),
  confirmMeetMiraAccount: vi.fn(),
  InternalApiError: class extends Error {},
}));
vi.mock('next-intl', () => ({
  useLocale: () => 'en',
  useTranslations: () =>
    Object.assign((key: string) => key, { rich: (key: string) => key }),
}));
vi.mock('./mira-profile', () => ({
  MiraProfile: () => <span>Mira</span>,
  MiraAvatar: () => <span />,
}));
vi.mock('./chat-message-body', () => ({
  ChatMessageBody: ({ body }: { body: string }) => <p>{body}</p>,
}));
// The toolbar's capability details are covered by their own tests.
vi.mock('./personal-chat-toolbar', () => ({
  PersonalChatToolbar: () => null,
  PersonalChatPrivacyRow: () => null,
}));

import { PersonalChat } from './personal-chat';
import { PersonalChatMessages, type Turn } from './personal-chat-messages';

// jsdom has no layout, so the transcript region reports a scripted geometry.
const geometry = { scrollHeight: 1000, clientHeight: 200 };
const scrollTops = new WeakMap<Element, number>();
const transcript = (element: Element) =>
  element instanceof HTMLElement &&
  element.dataset.slot === 'personal-chat-transcript';
const descriptors = {
  scrollHeight: Object.getOwnPropertyDescriptor(
    Element.prototype,
    'scrollHeight'
  ),
  clientHeight: Object.getOwnPropertyDescriptor(
    Element.prototype,
    'clientHeight'
  ),
  scrollTop: Object.getOwnPropertyDescriptor(Element.prototype, 'scrollTop'),
};
beforeAll(() => {
  Object.defineProperty(Element.prototype, 'scrollHeight', {
    configurable: true,
    get(this: Element) {
      return transcript(this) ? geometry.scrollHeight : 0;
    },
  });
  Object.defineProperty(Element.prototype, 'clientHeight', {
    configurable: true,
    get(this: Element) {
      return transcript(this) ? geometry.clientHeight : 0;
    },
  });
  Object.defineProperty(Element.prototype, 'scrollTop', {
    configurable: true,
    get(this: Element) {
      return scrollTops.get(this) ?? 0;
    },
    set(this: Element, value: number) {
      scrollTops.set(this, value);
    },
  });
});
afterAll(() => {
  for (const [name, descriptor] of Object.entries(descriptors))
    if (descriptor) Object.defineProperty(Element.prototype, name, descriptor);
});
afterEach(() => {
  cleanup();
  clearLiveSession(controls);
  vi.resetAllMocks();
  geometry.scrollHeight = 1000;
});

const controls: LiveSessionControls = {
  start: vi.fn(async () => {}),
  send: vi.fn(),
  stop: vi.fn(async () => {}),
  decide: vi.fn(async () => {}),
  openConsent: vi.fn(),
};
function session(
  transcript: LiveSessionSnapshot['transcript'],
  status = 'listening'
): LiveSessionSnapshot {
  return {
    meetingId: 'room',
    accountId: 'actor',
    status,
    mode: 'personal',
    transcript,
    reviews: [],
    error: null,
    accepted: true,
    audioSuppressed: false,
    meetingMicOn: false,
    controls,
  };
}
const turns = (count: number): Turn[] =>
  Array.from({ length: count }, (_, index) =>
    index % 2
      ? {
          id: `t${index}`,
          body: `Reply ${index}`,
          assistant: true,
          question: `Question ${index - 1}`,
        }
      : { id: `t${index}`, body: `Question ${index}`, assistant: false }
  );
const region = () =>
  document.querySelector<HTMLElement>(
    '[data-slot="personal-chat-transcript"]'
  )!;
const renderChat = () =>
  render(
    <QueryClientProvider
      client={
        new QueryClient({ defaultOptions: { mutations: { retry: false } } })
      }
    >
      <PersonalChat meetingId="room" accountId="actor" onShare={vi.fn()} />
    </QueryClientProvider>
  );

it('keeps a long transcript inside one scroll region with the composer after it', () => {
  publishLiveSession(
    session(
      Array.from({ length: 60 }, (_, index) => ({
        role: index % 2 ? 'assistant' : 'user',
        text: `Spoken ${index}`,
      }))
    )
  );
  renderChat();
  const list = region();
  expect(list.className).toMatch(/\bmin-h-0\b/);
  expect(list.className).toMatch(/\bflex-1\b/);
  expect(list.className).toMatch(/\boverflow-y-auto\b/);
  const items = screen.getAllByRole('listitem');
  expect(items).toHaveLength(60);
  for (const item of items) expect(list.contains(item)).toBe(true);
  const composer = screen
    .getByRole('textbox', { name: 'personal_chat' })
    .closest('form')!;
  expect(list.contains(composer)).toBe(false);
  expect(composer.className).toMatch(/\bshrink-0\b/);
  expect(
    list.compareDocumentPosition(composer) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(screen.getByRole('status').closest('form')).toBe(composer);
  // The newest turn is in view when the transcript opens.
  expect(list.scrollTop).toBe(geometry.scrollHeight);
});

it('gives the private chat a bounded flex chain inside the call dialog', () => {
  const source = readFileSync(
    resolve(__dirname, '../../live-assistant/live-panel.tsx'),
    'utf8'
  );
  expect(source).toMatch(
    /data-slot="private-mira-chat"\s+className="flex min-h-0 flex-1 flex-col"/
  );
  expect(source).toMatch(/max-h-\[min\(85dvh,calc\(100dvh-10rem\)\)\]/);
});

it('renders a streamed reply once, in the transcript, while it grows and after it finishes', () => {
  publishLiveSession(
    session([
      { role: 'user', text: 'What is Pro?' },
      { role: 'assistant', text: '"Pro" có thể là tiền' },
    ])
  );
  renderChat();
  expect(screen.getAllByText('"Pro" có thể là tiền')).toHaveLength(1);
  act(() =>
    publishLiveSession(
      session(
        [
          { role: 'user', text: 'What is Pro?' },
          { role: 'assistant', text: '"Pro" có thể là tiền tố.' },
        ],
        'paused'
      )
    )
  );
  expect(screen.queryByText('"Pro" có thể là tiền')).toBeNull();
  const reply = screen.getAllByText('"Pro" có thể là tiền tố.');
  expect(reply).toHaveLength(1);
  expect(region().contains(reply[0]!)).toBe(true);
  expect(screen.getAllByRole('listitem')).toHaveLength(2);
});

it('keeps typed answers after an ended voice session in the order they happened', async () => {
  ask
    .mockResolvedValueOnce({ text: 'First typed answer' })
    .mockResolvedValueOnce({ text: 'Second typed answer' });
  renderChat();
  const input = screen.getByRole('textbox', { name: 'personal_chat' });
  fireEvent.change(input, { target: { value: 'First' } });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  await screen.findByText('First typed answer');
  act(() =>
    publishLiveSession(
      session([{ role: 'assistant', text: 'Spoken answer' }], 'listening')
    )
  );
  act(() =>
    publishLiveSession(
      session([{ role: 'assistant', text: 'Spoken answer' }], 'ended')
    )
  );
  fireEvent.change(input, { target: { value: 'Second' } });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  await screen.findByText('Second typed answer');
  const order = [
    'First typed answer',
    'Spoken answer',
    'Second typed answer',
  ].map((text) => screen.getByText(text));
  expect(
    order[0]!.compareDocumentPosition(order[1]!) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  expect(
    order[1]!.compareDocumentPosition(order[2]!) &
      Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
});

it('follows new messages only while the reader is near the bottom', async () => {
  const props = {
    session: null,
    pending: false,
    onShare: vi.fn(),
  };
  const { rerender } = render(
    <PersonalChatMessages {...props} history={turns(10)} />
  );
  const list = region();
  expect(list.scrollTop).toBe(1000);
  expect(screen.queryByRole('button', { name: 'latest' })).toBeNull();

  // Reading earlier messages: new content leaves the reader in place.
  list.scrollTop = 100;
  fireEvent.scroll(list);
  geometry.scrollHeight = 1400;
  rerender(<PersonalChatMessages {...props} history={turns(12)} />);
  expect(list.scrollTop).toBe(100);
  const jump = await screen.findByRole('button', { name: 'latest' });

  fireEvent.click(jump);
  expect(list.scrollTop).toBe(1400);
  await waitFor(() =>
    expect(screen.queryByRole('button', { name: 'latest' })).toBeNull()
  );

  // Back within the threshold of the bottom, the transcript follows again.
  list.scrollTop = 1400 - 200 - 30;
  fireEvent.scroll(list);
  geometry.scrollHeight = 1800;
  rerender(<PersonalChatMessages {...props} history={turns(14)} />);
  expect(list.scrollTop).toBe(1800);
  expect(screen.queryByRole('button', { name: 'latest' })).toBeNull();
});
