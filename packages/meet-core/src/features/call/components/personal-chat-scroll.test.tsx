// @vitest-environment jsdom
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
  PersonalChatShareRow: () => null,
  AssistantInfo: () => null,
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
  vi.restoreAllMocks();
  vi.resetAllMocks();
  geometry.scrollHeight = 1000;
  geometry.clientHeight = 200;
  observers.length = 0;
});

// jsdom has no ResizeObserver; the test drives the callbacks directly.
const observers: Array<{ callback: () => void; targets: Element[] }> = [];
vi.stubGlobal(
  'ResizeObserver',
  class {
    entry: { callback: () => void; targets: Element[] };
    constructor(callback: () => void) {
      this.entry = { callback, targets: [] };
      observers.push(this.entry);
    }
    observe(target: Element) {
      this.entry.targets.push(target);
    }
    disconnect() {
      this.entry.targets.length = 0;
    }
  }
);
const resize = () =>
  act(() => {
    for (const { callback, targets } of observers)
      if (targets.length) callback();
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
          at: index,
        }
      : {
          id: `t${index}`,
          body: `Question ${index}`,
          assistant: false,
          at: index,
        }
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
  expect(list.className).toMatch(/\bmin-h-24\b/);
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
  let clock = 1000;
  vi.spyOn(Date, 'now').mockImplementation(() => (clock += 10));
  renderChat();
  const input = screen.getByRole('textbox', { name: 'personal_chat' });
  fireEvent.change(input, { target: { value: 'First' } });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  await screen.findByText('First typed answer');
  const spoken = [{ role: 'assistant', text: 'Spoken answer', at: Date.now() }];
  act(() => publishLiveSession(session(spoken, 'listening')));
  act(() => publishLiveSession(session(spoken, 'ended')));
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

const props = { session: null, pending: false, onShare: vi.fn() };
const texts = () =>
  screen.getAllByRole('listitem').map((item) => item.textContent);

it('interleaves replayed spoken turns with typed turns by time', () => {
  const typed: Turn[] = [
    { id: 'q1', body: 'Typed at 200', assistant: false, at: 200 },
    {
      id: 'a1',
      body: 'Answer at 210',
      assistant: true,
      question: 'Typed at 200',
      at: 210,
    },
    { id: 'q2', body: 'Typed at 400', assistant: false, at: 400 },
  ];
  render(
    <PersonalChatMessages
      {...props}
      history={typed}
      session={session([
        { role: 'user', text: 'Spoken at 100', at: 100 },
        { role: 'assistant', text: 'Spoken at 300', at: 300 },
        { role: 'assistant', text: 'Spoken at 500', at: 500 },
      ])}
    />
  );
  expect(texts()).toEqual([
    'Spoken at 100',
    expect.stringContaining('Typed at 200'),
    expect.stringContaining('Answer at 210'),
    expect.stringContaining('Spoken at 300'),
    'Typed at 400',
    expect.stringContaining('Spoken at 500'),
  ]);
});

it('returns to the newest message when the reader sends, even when scrolled up', () => {
  const { rerender } = render(
    <PersonalChatMessages {...props} history={turns(10)} sent={0} />
  );
  const list = region();
  list.scrollTop = 100;
  fireEvent.scroll(list);
  geometry.scrollHeight = 1400;
  rerender(<PersonalChatMessages {...props} history={turns(10)} sent={1} />);
  expect(list.scrollTop).toBe(1400);
  expect(screen.queryByRole('button', { name: 'latest' })).toBeNull();
});

it('stays at the bottom when content grows after rendering, only while following', () => {
  render(<PersonalChatMessages {...props} history={turns(10)} />);
  const list = region();
  expect(observers.some(({ targets }) => targets.includes(list))).toBe(true);
  expect(
    observers.some(({ targets }) =>
      targets.some((target) => target !== list && list.contains(target))
    )
  ).toBe(true);
  geometry.scrollHeight = 1300;
  resize();
  expect(list.scrollTop).toBe(1300);

  list.scrollTop = 100;
  fireEvent.scroll(list);
  geometry.scrollHeight = 1600;
  resize();
  expect(list.scrollTop).toBe(100);
});

it('opens on the newest message when a hidden transcript is shown again', () => {
  render(<PersonalChatMessages {...props} history={turns(10)} />);
  const list = region();
  list.scrollTop = 100;
  fireEvent.scroll(list);
  // The tab is hidden: the region has no height.
  geometry.clientHeight = 0;
  resize();
  geometry.scrollHeight = 1500;
  geometry.clientHeight = 200;
  resize();
  expect(list.scrollTop).toBe(1500);
  expect(screen.queryByRole('button', { name: 'latest' })).toBeNull();
});

it('shows the typed question at once and keeps it once the answer arrives', async () => {
  let answer: (value: { text: string }) => void = () => {};
  ask.mockReturnValueOnce(
    new Promise((resolve) => {
      answer = resolve;
    })
  );
  renderChat();
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
    target: { value: 'Is this private?' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  expect(await screen.findByText('Is this private?')).toBeTruthy();
  expect(texts()).toEqual(['Is this private?']);
  expect(screen.getByText('mira_thinking')).toBeTruthy();
  await act(async () => answer({ text: 'Yes, only you see it.' }));
  await screen.findByText('Yes, only you see it.');
  expect(screen.getAllByText('Is this private?')).toHaveLength(1);
  expect(texts()).toEqual([
    'Is this private?',
    expect.stringContaining('Yes, only you see it.'),
  ]);
});

it('places a typed turn after spoken turns stamped by a clock that runs ahead', async () => {
  ask.mockResolvedValueOnce({ text: 'Typed answer' });
  const ahead = Date.now() + 3_600_000;
  publishLiveSession(
    session(
      [
        { role: 'user', text: 'Spoken question', at: ahead },
        { role: 'assistant', text: 'Spoken answer', at: ahead + 1 },
      ],
      'ended'
    )
  );
  renderChat();
  fireEvent.change(screen.getByRole('textbox', { name: 'personal_chat' }), {
    target: { value: 'Typed question' },
  });
  fireEvent.click(screen.getByRole('button', { name: 'send' }));
  await screen.findByText('Typed answer');
  expect(texts()).toEqual([
    'Spoken question',
    expect.stringContaining('Spoken answer'),
    'Typed question',
    expect.stringContaining('Typed answer'),
  ]);
});
