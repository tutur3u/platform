import {
  act,
  fireEvent,
  screen,
  waitFor,
  within,
} from '@testing-library/react-native';
import { Linking } from 'react-native';
import { FormatError } from '../src/data/models';
import { parseMessage } from '../src/data/message';
import { parseNotices } from '../src/data/notices';
import {
  CHILDREN_PATH,
  DEVICE_REMOVE_PATH,
  DEVICES_PATH,
  NOTICES_PATH,
  NOTICES_READ_PATH,
} from '../src/data/parent-api';
import type { PushClient } from '../src/push/push-client';
import {
  childA,
  childB,
  childrenJson,
  detailJson,
  childPath,
  FakeAuth,
  type FakeBackend,
  type FakeResponse,
  FakePush,
  gradeId,
  json,
  noticeIds,
  noticesJson,
  parent,
  renderApp,
  status,
  twoChildren,
} from './fakes';

function inboxBackend(notices = noticesJson()) {
  const backend = twoChildren();
  backend.routes[NOTICES_PATH] = () => json(notices);
  for (const path of [NOTICES_READ_PATH, DEVICES_PATH, DEVICE_REMOVE_PATH]) {
    backend.routes[path] = () => json({ ok: true });
  }
  return backend;
}

const messagePath = `${NOTICES_PATH}/${noticeIds.announcement}`;
const richNotices = () => {
  const { notices } = noticesJson();
  return {
    notices: notices.map((item, i) => (i ? item : { ...item, rich: true })),
  };
};

function richMessage() {
  const words = (text: string, mark?: object) => ({
    type: 'text',
    text,
    ...(mark && { marks: [mark] }),
  });
  const file = (mediaId: string, kind: string) => ({
    type: 'media',
    attrs: { mediaId, kind, width: 1200, height: 800 },
  });
  return {
    message: {
      id: noticeIds.announcement,
      createdAt: '2026-01-03T00:00:00Z',
      title: 'Holiday',
      body: 'The center is closed on Friday.',
      content: {
        type: 'doc',
        content: [
          { type: 'paragraph', content: [words('No class', { type: 'bold' })] },
          { type: 'heading', attrs: { level: 2 }, content: [words('Photos')] },
          file('m1', 'image'),
          file('m2', 'video'),
          { type: 'later', content: [words('later')] },
          {
            type: 'orderedList',
            attrs: { start: 3 },
            content: [
              {
                type: 'listItem',
                content: [
                  { type: 'paragraph', content: [words('Bring a hat')] },
                ],
              },
            ],
          },
          {
            type: 'paragraph',
            content: [
              words('our site', {
                type: 'link',
                attrs: { href: 'https://example.test/map' },
              }),
            ],
          },
          { type: 'youtube', attrs: { videoId: 'abcdefghijk' } },
        ],
      },
      media: [
        {
          id: 'm1',
          kind: 'image',
          url: 'https://files.example.test/photo.jpg?a=1&b=2',
        },
        { id: 'm2', kind: 'video', url: 'https://files.example.test/clip.mp4' },
      ],
    },
  };
}

const sent = (backend: FakeBackend, path: string) =>
  backend.requests
    .filter((request) => request.path === path)
    .map(({ init }) => JSON.parse(String(init.body)));

const start = (backend: FakeBackend, push?: PushClient) =>
  renderApp({ auth: new FakeAuth(parent), backend, push });
/** The tab bar draws its tabs once it knows its width. */
const openInbox = async () => {
  await fireEvent(
    await screen.findByTestId('bottom-navigation-bar-content'),
    'layout',
    { nativeEvent: { layout: { width: 390, height: 80 } } }
  );
  await press('tab-notifications');
};
const press = async (testID: string) =>
  fireEvent.press(await screen.findByTestId(testID));

describe('notice data', () => {
  test('skips a kind this version does not know, and refuses a broken row', () => {
    const { notices } = noticesJson();
    expect(parseNotices({ notices })).toHaveLength(4);
    const later = { ...notices[0], kind: 'event' };
    expect(parseNotices({ notices: [later, notices[1]] })).toHaveLength(1);
    expect(() =>
      parseNotices({ notices: [{ ...notices[1], childId: null }] })
    ).toThrow(FormatError);
  });
});

describe('notifications', () => {
  test('the tab counts unread notices and lists them', async () => {
    const backend = inboxBackend();
    await start(backend);
    await openInbox();
    expect(screen.getByLabelText('Notifications, 3 unread')).toBeOnTheScreen();
    for (const text of [
      'Holiday',
      'New report',
      'December report',
      '2 grades updated',
      'New invoice',
      '₫150,000',
    ]) {
      expect(screen.getByText(text)).toBeOnTheScreen();
    }
    await press('markAllRead');
    expect(sent(backend, NOTICES_READ_PATH)).toEqual([
      { ids: [noticeIds.announcement, noticeIds.report, noticeIds.grade] },
    ]);
    expect(screen.queryByTestId('markAllRead')).toBeNull();
    expect(screen.getByLabelText('Notifications')).toBeOnTheScreen();
  });

  test('a plain message opens on a page of its own without a request', async () => {
    const backend = inboxBackend();
    await start(backend);
    await openInbox();
    const row = await screen.findByTestId(`notice-${noticeIds.announcement}`);
    expect(within(row).getByText(/closed on Friday/).props.numberOfLines).toBe(
      3
    );
    await fireEvent.press(row);
    const page = await screen.findByTestId('message');
    expect(within(page).getByRole('header', { name: 'Holiday' })).toBeTruthy();
    expect(within(page).getByText(/closed on Friday/)).toBeOnTheScreen();
    expect(backend.requests.map(({ path }) => path)).not.toContain(messagePath);
    await press('closePage');
    expect(screen.queryByTestId('message')).toBeNull();
    expect(screen.getByTestId('inbox')).toBeVisible();
    expect(sent(backend, NOTICES_READ_PATH)).toEqual([
      { ids: [noticeIds.announcement] },
    ]);
  });

  test('a report notice opens that report, for whichever child it is', async () => {
    const backend = inboxBackend();
    await start(backend);
    await press('childSwitcher');
    await press(`child-${childB}`);
    await screen.findByText('No reports yet');
    await openInbox();
    await press(`notice-${noticeIds.report}`);
    expect(await screen.findByText('Mid-term')).toBeOnTheScreen();
    await press('closePage');
    expect(screen.getByText('Sam')).toBeOnTheScreen();
  });

  test('an invoice notice opens the invoice', async () => {
    await start(inboxBackend());
    await openInbox();
    await press(`notice-${noticeIds.invoice}`);
    expect(await screen.findByText('January tuition')).toBeOnTheScreen();
  });

  test('a result that is only feedback opens in Grades', async () => {
    const notices = {
      notices: [
        { ...noticesJson().notices[2], count: 1, itemId: gradeId },
      ] as object[],
    };
    const backend = inboxBackend(notices);
    const detail = detailJson(childA);
    for (const result of detail.results) result.grade = null;
    backend.routes[childPath(childA)] = () => json(detail);
    await start(backend);
    await openInbox();
    await press(`notice-${noticeIds.grade}`);
    expect(await screen.findByText('Good progress.')).toBeOnTheScreen();
  });

  test('opening one while the list is refreshing never gets stuck', async () => {
    const { session } = await start(inboxBackend());
    await openInbox();
    const row = await screen.findByTestId(`notice-${noticeIds.report}`);
    await act(async () => {
      const refreshing = session.getSnapshot().controller?.refresh();
      fireEvent.press(row);
      await refreshing;
    });
    expect(await screen.findByText('Mid-term')).toBeOnTheScreen();
  });

  test('a server without notifications leaves the rest of the app', async () => {
    const backend = inboxBackend();
    backend.routes[NOTICES_PATH] = () => status(404);
    await start(backend);
    expect(await screen.findByText('December 2025')).toBeOnTheScreen();
    await openInbox();
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
  });

  test('a session lost on every request signs out once', async () => {
    const backend = inboxBackend();
    backend.routes[NOTICES_PATH] = () => status(401);
    backend.routes[CHILDREN_PATH] = () => status(401);
    const { auth } = await start(backend);
    expect(
      await screen.findByRole('header', { name: 'Sign in' })
    ).toBeOnTheScreen();
    expect(auth.signOuts).toBe(1);
  });
});

describe('a formatted message', () => {
  const open = async (answer: () => FakeResponse) => {
    const backend = inboxBackend(richNotices());
    backend.routes[messagePath] = answer;
    const app = await start(backend);
    await openInbox();
    await press(`notice-${noticeIds.announcement}`);
    return app;
  };

  test('shows its words, pictures and videos in the order they were written', async () => {
    await open(() => json(richMessage()));
    const page = within(await screen.findByTestId('message'));
    expect(page.getByText('No class')).toHaveStyle({
      fontFamily: 'Nunito_700Bold',
    });
    expect(page.getByRole('header', { name: 'Photos' })).toBeOnTheScreen();
    expect(page.getByText('3.')).toBeOnTheScreen();
    for (const id of ['messageImage', 'messageVideo', 'youtube']) {
      expect(page.getByTestId(id)).toBeOnTheScreen();
    }
    expect(page.getByText('Bring a hat')).toBeOnTheScreen();
    expect(
      parseMessage(richMessage()).blocks.map((block) =>
        block.type === 'file' ? block.kind : block.type
      )
    ).toEqual(['text', 'text', 'image', 'video', 'list', 'text', 'youtube']);
    expect(page.queryByText('later')).toBeNull();
  });

  test('opens a link, a picture full screen, and YouTube only after a tap', async () => {
    const openURL = jest.spyOn(Linking, 'openURL').mockResolvedValue(true);
    try {
      await open(() => json(richMessage()));
      await fireEvent.press(await screen.findByText('our site'));
      expect(openURL).toHaveBeenCalledWith('https://example.test/map');
      await press('messageImage');
      expect(screen.getByTestId('imageViewer').props.source.html).toContain(
        'photo.jpg?a=1&amp;b=2'
      );
      await press('closeImage');
      expect(screen.queryByTestId('youtubePlayer')).toBeNull();
      await press('youtube');
      const player = screen.getByTestId('youtubePlayer').props;
      expect(player.source.html).toContain('embed/abcdefghijk?');
      const loads = (url: string, isTopFrame = true) =>
        player.onShouldStartLoadWithRequest({ url, isTopFrame });
      expect(loads(player.source.baseUrl)).toBe(true);
      expect(loads('https://elsewhere.example.test/')).toBe(false);
      expect(openURL).toHaveBeenLastCalledWith('https://youtu.be/abcdefghijk');
    } finally {
      openURL.mockRestore();
    }
  });

  test('a file that is missing leaves the words readable', async () => {
    const answer = richMessage();
    answer.message.media = [];
    await open(() => json(answer));
    expect(
      await screen.findByText('This image cannot be shown right now.')
    ).toBeOnTheScreen();
    expect(
      screen.getByText('This video cannot be shown right now.')
    ).toBeOnTheScreen();
    expect(screen.getByText('No class')).toBeOnTheScreen();
  });

  test('a failed request can be tried again', async () => {
    const { backend } = await open(() => status(503));
    expect(await screen.findByText(/unavailable right now/)).toBeOnTheScreen();
    backend.routes[messagePath] = () => json(richMessage());
    await fireEvent.press(screen.getByText('Try again'));
    expect(await screen.findByText('No class')).toBeOnTheScreen();
  });

  test('one withdrawn since still shows the words on the phone', async () => {
    await open(() => status(404));
    const page = within(await screen.findByTestId('message'));
    expect(page.getByText(/closed on Friday/)).toBeOnTheScreen();
  });

  test('a lost session signs out', async () => {
    const { auth } = await open(() => status(401));
    expect(
      await screen.findByRole('header', { name: 'Sign in' })
    ).toBeOnTheScreen();
    expect(auth.signOuts).toBe(1);
  });

  test('only safe links and known files are kept', () => {
    const answer = richMessage();
    const [first] = answer.message.content.content as unknown as [
      { content: { marks?: object[] }[] },
    ];
    first.content = [
      {
        ...first.content[0],
        marks: [{ type: 'link', attrs: { href: 'javascript:alert(1)' } }],
      },
    ];
    for (const file of answer.message.media) file.url = 'file:///secret';
    const { blocks } = parseMessage(answer);
    expect(blocks[0]).toEqual({
      type: 'text',
      heading: false,
      spans: [{ text: 'No class' }],
    });
    expect(blocks.filter(({ type }) => type === 'file')).toEqual([
      expect.objectContaining({ url: null }),
      expect.objectContaining({ url: null }),
    ]);
  });
});

describe('alerts on the phone', () => {
  const device = (language: string, token = 'synthetic-device-token-1') => ({
    token,
    platform: 'ios',
    language,
  });

  test('a build without alerts never offers them', async () => {
    await start(inboxBackend({ notices: [] }));
    await openInbox();
    expect(await screen.findByText('No notifications yet')).toBeOnTheScreen();
    expect(screen.queryByTestId('alerts')).toBeNull();
  });

  test('are asked for in the inbox, then registered per language', async () => {
    const backend = inboxBackend();
    await start(backend, new FakePush('ask'));
    await openInbox();
    expect(sent(backend, DEVICES_PATH)).toEqual([]);
    await press('alerts');
    await waitFor(() =>
      expect(sent(backend, DEVICES_PATH)).toEqual([device('en')])
    );
    expect(screen.queryByTestId('alerts')).toBeNull();
    await press('accountMenu');
    await press('language-vi');
    await waitFor(() =>
      expect(sent(backend, DEVICES_PATH)).toEqual([device('en'), device('vi')])
    );
  });

  test('a refusal points to the phone settings', async () => {
    const settings = jest
      .spyOn(Linking, 'openSettings')
      .mockResolvedValue(undefined);
    try {
      const push = new FakePush('ask');
      push.answer = 'denied';
      const backend = inboxBackend();
      await start(backend, push);
      await openInbox();
      await press('alerts');
      await fireEvent.press(await screen.findByText('Open settings'));
      expect(settings).toHaveBeenCalled();
      expect(sent(backend, DEVICES_PATH)).toEqual([]);
    } finally {
      settings.mockRestore();
    }
  });

  test('a new phone token is sent, and a tap opens the inbox', async () => {
    const push = new FakePush('granted');
    const backend = inboxBackend();
    await start(backend, push);
    await waitFor(() => expect(sent(backend, DEVICES_PATH)).toHaveLength(1));
    push.device = 'synthetic-device-token-2';
    await act(async () => push.change());
    await waitFor(() =>
      expect(sent(backend, DEVICES_PATH)[1]).toEqual(device('en', push.device))
    );
    await act(async () => push.tap());
    expect(await screen.findByTestId('inbox')).toBeOnTheScreen();
  });

  test('stop at sign-out, before the session ends', async () => {
    const push = new FakePush('granted');
    const backend = inboxBackend();
    const { auth, session } = await start(backend, push);
    await waitFor(() => expect(sent(backend, DEVICES_PATH)).toHaveLength(1));
    let signedOutFirst = false;
    backend.routes[DEVICE_REMOVE_PATH] = () => {
      signedOutFirst = auth.signOuts > 0;
      return json({ ok: true });
    };
    await act(async () => session.signOut());
    expect(sent(backend, DEVICE_REMOVE_PATH)).toEqual([
      { token: 'synthetic-device-token-1' },
    ]);
    expect(signedOutFirst).toBe(false);
    expect(auth.signOuts).toBe(1);
    expect(push.forgotten).toBe(1);
  });

  test('stop on the phone when the session ends by itself', async () => {
    const push = new FakePush('granted');
    const backend = inboxBackend();
    const { auth } = await start(backend, push);
    await waitFor(() => expect(sent(backend, DEVICES_PATH)).toHaveLength(1));
    expect(push.forgotten).toBe(0);
    await act(async () => auth.emit(null));
    expect(push.forgotten).toBe(1);
    expect(
      await screen.findByRole('header', { name: 'Sign in' })
    ).toBeOnTheScreen();
  });

  test('stop on a phone that starts signed out, until the next sign-in', async () => {
    const push = new FakePush('granted');
    const backend = inboxBackend();
    const auth = new FakeAuth(null);
    await renderApp({ auth, backend, push });
    expect(push.forgotten).toBe(1);
    expect(backend.requests).toEqual([]);
    await act(async () => auth.emit(parent));
    await waitFor(() => expect(sent(backend, DEVICES_PATH)).toHaveLength(1));
    expect(push.forgotten).toBe(1);
  });

  test('a stalled server delays sign-out only briefly', async () => {
    const push = new FakePush('granted');
    push.forget = () => new Promise(() => {});
    const { auth, session } = await start(inboxBackend(), push);
    await act(async () => {});
    jest.useFakeTimers();
    try {
      await act(async () => {
        const leaving = session.signOut();
        await jest.advanceTimersByTimeAsync(2_000);
        await leaving;
      });
    } finally {
      jest.useRealTimers();
    }
    expect(auth.signOuts).toBe(1);
  });

  test('a removed child list never asks the server for alerts', async () => {
    const backend = inboxBackend();
    backend.routes[CHILDREN_PATH] = () => json(childrenJson([]));
    backend.routes[DEVICES_PATH] = () => status(404);
    await start(backend, new FakePush('granted'));
    expect(await screen.findByText('No linked children yet')).toBeOnTheScreen();
  });
});
