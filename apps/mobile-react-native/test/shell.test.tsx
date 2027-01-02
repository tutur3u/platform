// Synthetic fixtures only. No real people or accounts.
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import React, { useEffect, useState } from 'react';
import { BackHandler, Dimensions, Text } from 'react-native';
import { BackSwipe, beginsBackSwipe } from '../src/connected/shell/BackSwipe';
import { backSteps, goBack } from '../src/connected/shell/backSteps';
import {
  type ConnectedFeature,
  connectedFeatures,
  type FeatureProps,
} from '../src/connected/shell/features';
import { authorized } from '../src/data/authorized';
import type { WorkspaceAccess } from '../src/data/workspace-access';
import { Modal } from '../src/ui';
import {
  FakeAuth,
  json,
  renderApp,
  twoWorkspaces,
  workspaceJson,
  WORKSPACES_PATH,
} from './fakes';

const email = 'p@example.test';
const signedIn = () => new FakeAuth({ id: 'user-1', email });
const press = (id: string) => fireEvent.press(screen.getByTestId(id));
const back = async () => {
  let done = false;
  await act(async () => {
    done = goBack();
  });
  return done;
};

let access: WorkspaceAccess;

/** A feature with a page of its own, as another helper would add it. */
function Notes({ workspace, api, onBack }: FeatureProps) {
  const [open, setOpen] = useState(false);
  const [owner] = useState(workspace.id);
  access = api;
  useEffect(() => {
    if (!open) return;
    const step = BackHandler.addEventListener('hardwareBackPress', () => {
      setOpen(false);
      return true;
    });
    return () => step.remove();
  }, [open]);
  return (
    <Text testID="notes" onPress={() => setOpen(true)}>
      {`${open ? 'Page' : 'Notes'} of ${owner}, ${onBack ? 'apps' : 'bar'}`}
    </Text>
  );
}

const notes: ConnectedFeature = {
  id: 'notes',
  name: 'notesTitle',
  icon: 'document-text-outline',
  component: Notes,
};

const tasksOnly = connectedFeatures.filter(({ id }) => id === 'tasks');

const start = async (extra: ConnectedFeature = notes) => {
  const app = await renderApp({
    auth: signedIn(),
    features: [...tasksOnly, extra],
  });
  await screen.findByText('Task t-mine');
  return app;
};

const openNotes = async () => {
  await press('tab-apps');
  await press('app-item-category-work-notes');
};

test('one entry puts a feature in the apps list, and daily in the bar', async () => {
  await start();
  expect(screen.queryByTestId('tab-notes')).toBeNull();
  await openNotes();
  expect(screen.getByText('Notes of mine, apps')).toBeOnTheScreen();
  await screen.unmount();

  await start({ ...notes, daily: true });
  await press('tab-notes');
  expect(screen.getByText('Notes of mine, bar')).toBeOnTheScreen();
});

test.each([
  ['https://pictures.example.test/a.png', 1],
  ['https://elsewhere.example.test/a.png', 0],
])('the picture %s of a workspace is shown %d times', async (url, count) => {
  const backend = twoWorkspaces();
  backend.routes[WORKSPACES_PATH] = () =>
    json([workspaceJson('mine', { personal: true, avatar_url: url })]);
  await renderApp({ auth: signedIn(), backend });
  await screen.findByText('Task t-mine');
  expect(
    screen.container.queryAll(({ props }) => props.source?.uri === url)
  ).toHaveLength(count);
});

describe('on a tablet', () => {
  const resize = (width: number) => {
    const size = { width, height: 1000, scale: 2, fontScale: 1 };
    return act(async () => Dimensions.set({ window: size, screen: size }));
  };
  const { width } = Dimensions.get('window');
  afterEach(() => resize(width));

  test('every app stands beside the page', async () => {
    await resize(1024);
    await start();
    expect(screen.getByTestId('side-bar')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-tasks')).toBeSelected();
    await press('tab-notes');
    expect(screen.getByText('Notes of mine, apps')).toBeOnTheScreen();
    expect(screen.getByTestId('tab-notes')).toBeSelected();
    await press('tab-tasks');
    expect(screen.getByText('Task t-mine')).toBeOnTheScreen();
    await press('openAccount');
    expect(screen.getByText(email)).toBeOnTheScreen();
  });

  test('a page keeps its text when the screen is split', async () => {
    await resize(1024);
    await start();
    await fireEvent.changeText(screen.getByTestId('my-tasks-search'), 'mine');
    await resize(500);
    expect(screen.queryByTestId('side-bar')).toBeNull();
    expect(screen.getByTestId('tab-tasks')).toBeSelected();
    expect(screen.getByTestId('my-tasks-search').props.value).toBe('mine');
    await resize(1024);
    expect(screen.getByTestId('my-tasks-search').props.value).toBe('mine');
  });
});

test('back closes one thing at a time and leaves the app at the end', async () => {
  await start();
  await openNotes();
  await press('notes');
  expect(screen.getByText('Page of mine, apps')).toBeOnTheScreen();
  expect(screen.queryByTestId('tab-apps')).toBeNull();
  expect(await back()).toBe(true);
  expect(screen.getByText('Notes of mine, apps')).toBeOnTheScreen();
  expect(await back()).toBe(true);
  expect(screen.getByTestId('app-item-category-work-notes')).toBeOnTheScreen();
  expect(await back()).toBe(true);
  expect(screen.getByText('Task t-mine')).toBeOnTheScreen();
  expect(await back()).toBe(false);
});

test('back closes the account page and keeps the feature as it was', async () => {
  await start();
  await fireEvent.changeText(screen.getByTestId('my-tasks-search'), 'mine');
  await press('openAccount');
  expect(screen.getByText(email)).toBeOnTheScreen();
  expect(await back()).toBe(true);
  expect(screen.getByTestId('my-tasks-search').props.value).toBe('mine');
});

test('another workspace opens the feature from nothing', async () => {
  await start();
  await openNotes();
  await press('switchWorkspace');
  await press('workspace-row-team');
  expect(screen.getByText('Notes of team, apps')).toBeOnTheScreen();
  expect(screen.queryByText(/mine/)).toBeNull();
});

const change = {
  workspace: async () => {
    await press('switchWorkspace');
    await press('workspace-row-team');
  },
  account: async (auth: FakeAuth) => {
    await act(async () => auth.emit({ id: 'user-2', email: 'q@example.test' }));
  },
};

test.each(['workspace', 'account'] as const)(
  'after another %s an old request neither leaves nor ends the session',
  async (what) => {
    const { auth, backend } = await start();
    await openNotes();
    const old = access;
    await change[what](auth);
    const before = backend.requests.length;
    expect(
      await authorized(old, 'https://platform.example.test/old', {
        method: 'GET',
      })
    ).toBeNull();
    expect(backend.requests).toHaveLength(before);
    old.sessionEnded();
    expect(auth.signOuts).toBe(0);
  }
);

test('an answer that comes after the switch is dropped', async () => {
  const { auth, backend } = await start();
  await openNotes();
  backend.routes['/late'] = () => {
    auth.emit({ id: 'user-2', email: 'q@example.test' });
    return json({ secret: true });
  };
  const old = access;
  await act(async () => {
    await expect(
      authorized(old, 'https://platform.example.test/late', { method: 'GET' })
    ).rejects.toThrow('offline');
  });
});

test('a body that is complete only after the switch is dropped', async () => {
  const { auth, backend } = await start();
  await openNotes();
  const old = access;
  const slow = jest.fn(async () => {
    auth.emit({ id: 'user-2', email: 'q@example.test' });
    return '{"secret":true}';
  });
  backend.bodies['/slow'] = slow;
  const url = 'https://platform.example.test/slow';
  await act(async () => {
    await expect(authorized(old, url, { method: 'GET' })).rejects.toThrow(
      'offline'
    );
  });
  expect(slow).toHaveBeenCalledTimes(1);
});

test('only the servers of the app are sent the token', async () => {
  const { backend } = await start();
  await openNotes();
  const before = backend.requests.length;
  for (const url of [
    'https://other.example.test/a',
    'https://platform.example.test.other.test/a',
    'https://platform.example.test@other.test/a',
    'http://platform.example.test/a',
  ]) {
    await expect(authorized(access, url, { method: 'GET' })).rejects.toThrow(
      'offline'
    );
    await expect(
      access.fetch(url, { headers: { authorization: 'Bearer token-1' } })
    ).rejects.toThrow('may not be sent a token');
  }
  expect(backend.requests).toHaveLength(before);
  await access.fetch('https://files.example.test/a', { method: 'PUT' });
  await authorized(access, 'https://tasks.example.test/a', { method: 'GET' });
  expect(backend.requests).toHaveLength(before + 2);
});

test('a request with the token follows no redirect and sends no cookies', async () => {
  const { backend } = await start();
  await openNotes();
  const loose = { redirect: 'follow', credentials: 'include' } as const;
  await access.fetch('https://platform.example.test/a', {
    ...loose,
    headers: { Authorization: 'Bearer token-1' },
  });
  expect(backend.requests.at(-1)?.init).toMatchObject({
    redirect: 'error',
    credentials: 'omit',
  });
  await access.fetch('https://files.example.test/a', loose);
  expect(backend.requests.at(-1)?.init).toMatchObject(loose);
});

test('a failed list of workspaces is no empty feature', async () => {
  const backend = twoWorkspaces();
  backend.routes['/api/v1/workspaces'] = () => json({}, 500);
  await renderApp({ auth: signedIn(), backend });
  expect(await screen.findByText(/not available right now/)).toBeOnTheScreen();
  expect(screen.queryByTestId('my-tasks-create')).toBeNull();
});

test('only a sideways movement from the left edge is a swipe back', () => {
  expect(beginsBackSwipe({ moveX: 40, dx: 30, dy: 5 })).toBe(true);
  expect(beginsBackSwipe({ moveX: 200, dx: 30, dy: 5 })).toBe(false);
  expect(beginsBackSwipe({ moveX: 40, dx: 30, dy: 25 })).toBe(false);
  expect(beginsBackSwipe({ moveX: 15, dx: 5, dy: 0 })).toBe(false);
});

test.each([
  [false, true],
  [true, false],
])(
  'an open sheet (%s) leaves the swipe to the page (%s)',
  async (sheet, taken) => {
    await render(
      <BackSwipe enabled>
        <Modal visible={sheet} />
      </BackSwipe>
    );
    const touch = {
      touchActive: true,
      startPageX: 5,
      previousPageX: 5,
      currentPageX: 45,
      startPageY: 100,
      previousPageY: 100,
      currentPageY: 100,
      startTimeStamp: 1,
      previousTimeStamp: 1,
      currentTimeStamp: 2,
    };
    const touchHistory = {
      touchBank: [touch],
      numberActiveTouches: 1,
      indexOfSingleActiveTouch: 0,
      mostRecentTimeStamp: 2,
    };
    const { onMoveShouldSetResponderCapture: asks } =
      screen.getByTestId('backSwipe').props;
    expect(asks({ touchHistory, nativeEvent: { touches: [touch] } })).toBe(
      taken
    );
  }
);

test('a page that lets Back pass leaves the step to the one below', () => {
  const below = jest.fn(() => true);
  const first = backSteps.add(below);
  const second = backSteps.add(() => false);
  expect(backSteps.back()).toBe(true);
  expect(below).toHaveBeenCalledTimes(1);
  second.remove();
  first.remove();
  expect(backSteps.getSnapshot()).toBe(0);
});

test('a feature opens another one, and back leads to it again', async () => {
  const Start = ({ onOpenFeature }: FeatureProps) => (
    <>
      <Text testID="to-notes" onPress={() => onOpenFeature?.('notes')}>
        Start
      </Text>
      <Text testID="to-tasks" onPress={() => onOpenFeature?.('tasks')} />
      <Text testID="to-nothing" onPress={() => onOpenFeature?.('gone')} />
    </>
  );
  const first: ConnectedFeature = {
    id: 'start',
    name: 'navHome',
    icon: 'home-outline',
    component: Start,
    daily: true,
  };
  await renderApp({
    auth: signedIn(),
    features: [first, ...tasksOnly, notes],
  });
  await screen.findByText('Start');
  await press('to-notes');
  expect(screen.getByText('Notes of mine, apps')).toBeOnTheScreen();
  expect(await back()).toBe(true);
  expect(screen.getByText('Start')).toBeOnTheScreen();

  await press('to-tasks');
  expect(await screen.findByText('Task t-mine')).toBeOnTheScreen();
  expect(await back()).toBe(true);
  expect(screen.getByText('Start')).toBeOnTheScreen();

  await press('to-nothing');
  expect(screen.getByText('Start')).toBeOnTheScreen();

  // Opened from the apps list, back leads to that list.
  await openNotes();
  expect(await back()).toBe(true);
  expect(screen.getByTestId('app-item-category-work-notes')).toBeOnTheScreen();
});
