import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { SessionPreview } from './SessionPreview';
import type { ReadTasks, Reply } from './fictional';

const tap = (label: string) => fireEvent.press(screen.getByText(label));
async function start(read?: ReadTasks) {
  await render(
    <ThemeProvider reducedMotion>
      <SessionPreview locale="en" read={read} />
    </ThemeProvider>
  );
}
async function code(value = '123456') {
  await fireEvent.changeText(screen.getByTestId('sample-code'), value);
  await tap('Verify code');
}
async function signIn() {
  await tap('Sample account A');
  await code();
}
const exit = 'Sign out on this device';
test('switching accounts clears team data, search and detail', async () => {
  await start();
  await signIn();
  await tap('Studio');
  await fireEvent.changeText(
    screen.getByPlaceholderText('Search tasks'),
    'draft'
  );
  await tap('Review the draft');
  expect(screen.getByText('Read only')).toBeOnTheScreen();
  await tap(exit);
  expect(screen.queryByText('Review the draft')).toBeNull();
  await tap('Sample account B');
  await code();
  await tap('Studio');
  expect(screen.getByText('Check the agenda')).toBeOnTheScreen();
  expect(screen.queryByText('Review the draft')).toBeNull();
  await tap('Simulate lost renewal');
  expect(
    screen.getByText('Session expired. Please sign in again.')
  ).toBeOnTheScreen();
  expect(screen.queryByText('Check the agenda')).toBeNull();
});
test('offline exit locks the view without claiming server confirmation', async () => {
  await start();
  await signIn();
  await tap('Personal · All my workspaces');
  expect(screen.getByText('Plan the weekend')).toBeOnTheScreen();
  await tap('Simulate going offline');
  expect(screen.queryByText('Plan the weekend')).toBeNull();
  await tap(exit);
  await tap('Reconnect');
  expect(screen.getByText(/Server confirmation is pending/)).toBeOnTheScreen();
  expect(screen.queryByText('Studio')).toBeNull();
});
test('requires a second code and refuses unsupported factors', async () => {
  await start();
  await tap('Account with two-step verification');
  await code();
  await code('000000');
  expect(screen.queryByText('Studio')).toBeNull();
  await code('654321');
  expect(screen.getByText('Studio')).toBeOnTheScreen();
  await tap(exit);
  await tap('Unsupported verification method');
  await code();
  expect(screen.getByText(/not supported yet/)).toBeOnTheScreen();
  expect(screen.queryByText('Studio')).toBeNull();
});
test('a late reply cannot restore data after account change', async () => {
  let resolve!: (r: Reply) => void;
  const pending = new Promise<Reply>((done) => {
    resolve = done;
  });
  await start(() => pending);
  await signIn();
  await tap('Studio');
  await tap(exit);
  await tap('Sample account B');
  await code();
  await act(async () =>
    resolve({
      scope: { workspace: 'team', account: 'a' },
      items: [{ workspace: 'team', title: 'Stale', when: 'Today' }],
    })
  );
  expect(screen.queryByText('Stale')).toBeNull();
  expect(screen.getByText('Choose a workspace')).toBeOnTheScreen();
});
test('membership denial never opens personal tasks automatically', async () => {
  const requests: string[] = [];
  await start(async (scope) => {
    requests.push(scope.workspace);
    return { error: 'MEMBERSHIP_DENIED' };
  });
  await signIn();
  await tap('Studio');
  expect(screen.getByText(/Access changed/)).toBeOnTheScreen();
  expect(screen.queryByText('Studio')).toBeNull();
  expect(requests).toEqual(['team']);
});

test('reselecting a team ignores a response from its earlier visit', async () => {
  let resolve!: (r: Reply) => void;
  const pending = new Promise<Reply>((done) => {
    resolve = done;
  });
  let first = true;
  await start(async (scope) => {
    if (first) {
      first = false;
      return pending;
    }
    return {
      scope,
      items: [{ workspace: 'team', title: 'Current', when: 'Today' }],
    };
  });
  await signIn();
  await tap('Studio');
  await tap('Change workspace');
  await tap('Studio');
  await act(async () =>
    resolve({
      scope: { workspace: 'team', account: 'a' },
      items: [{ workspace: 'team', title: 'Stale', when: 'Today' }],
    })
  );
  expect(screen.getByText('Current')).toBeOnTheScreen();
  expect(screen.queryByText('Stale')).toBeNull();
});
test('mismatched account replies fail closed', async () => {
  await start(async () => ({
    scope: { account: 'b', workspace: 'team' },
    items: [{ workspace: 'team', title: 'Wrong account', when: 'Today' }],
  }));
  await signIn();
  await tap('Studio');
  expect(screen.queryByText('Wrong account')).toBeNull();
  expect(
    screen.getByText('Session expired. Please sign in again.')
  ).toBeOnTheScreen();
});
test('Vietnamese preview keeps personal and team views distinct', async () => {
  await render(
    <ThemeProvider reducedMotion>
      <SessionPreview locale="vi" />
    </ThemeProvider>
  );
  await tap('Tài khoản mẫu A');
  await fireEvent.changeText(screen.getByTestId('sample-code'), '123456');
  await tap('Xác nhận mã');
  await tap('Cá nhân · Tất cả không gian làm việc');
  expect(screen.getByText('Lên kế hoạch cuối tuần')).toBeOnTheScreen();
  await tap('Đổi không gian làm việc');
  await tap('Studio');
  expect(screen.queryByText('Lên kế hoạch cuối tuần')).toBeNull();
  await tap('Xem lại bản nháp');
  expect(screen.getByText('Chỉ xem')).toBeOnTheScreen();
  await tap('Đăng xuất trên thiết bị này');
  expect(screen.queryByText('Xem lại bản nháp')).toBeNull();
});

test('a later online exit does not inherit a previous pending sign-out', async () => {
  await start();
  await signIn();
  await tap('Simulate going offline');
  await tap(exit);
  await tap('Reconnect');
  expect(screen.getByText(/Server confirmation is pending/)).toBeOnTheScreen();
  await tap('Sample account B');
  await code();
  await tap(exit);
  expect(screen.queryByText(/Server confirmation is pending/)).toBeNull();
});

test('denied teams stay hidden through personal reads until a new session', async () => {
  await start(async (scope) =>
    scope.workspace === 'team'
      ? { error: 'MEMBERSHIP_DENIED' }
      : {
          scope,
          items: [{ workspace: 'team', title: 'Removed', when: 'Today' }],
        }
  );
  await signIn();
  await tap('Studio');
  await tap('Personal · All my workspaces');
  expect(screen.queryByText('Removed')).toBeNull();
  await tap('Change workspace');
  expect(screen.queryByText('Studio')).toBeNull();
  await tap(exit);
  await tap('Sample account B');
  await code();
  expect(screen.getByText('Studio')).toBeOnTheScreen();
});

test('a wrong first code cannot open workspace selection', async () => {
  await start();
  await tap('Sample account A');
  await code('000000');
  expect(
    screen.getByText('Use the sample code shown above.')
  ).toBeOnTheScreen();
  expect(screen.queryByText('Studio')).toBeNull();
});

test.each(['wrong scope', 'personal item'] as const)(
  'rejects a team response with %s',
  async (fault) => {
    await start(async (scope) => ({
      scope:
        fault === 'wrong scope' ? { ...scope, workspace: 'personal' } : scope,
      items: [
        {
          workspace: fault === 'wrong scope' ? 'team' : 'personal',
          title: 'Wrong workspace',
          when: 'Today',
        },
      ],
    }));
    await signIn();
    await tap('Studio');
    expect(screen.queryByText('Wrong workspace')).toBeNull();
    expect(
      screen.getByText('Session expired. Please sign in again.')
    ).toBeOnTheScreen();
  }
);

test('late responses stay hidden after going offline and reconnecting', async () => {
  let resolve!: (reply: Reply) => void;
  const pending = new Promise<Reply>((done) => {
    resolve = done;
  });
  await start(() => pending);
  await signIn();
  await tap('Studio');
  await tap('Simulate going offline');
  await act(async () =>
    resolve({
      scope: { account: 'a', workspace: 'team' },
      items: [{ workspace: 'team', title: 'Late', when: 'Today' }],
    })
  );
  await tap('Reconnect');
  expect(screen.queryByText('Late')).toBeNull();
  expect(screen.getByText('Choose a workspace')).toBeOnTheScreen();
});

test('failed reads lock the view until explicit reconnection', async () => {
  await start(async () => {
    throw new Error('unavailable');
  });
  await signIn();
  await tap('Studio');
  expect(screen.getByText(/Offline. Reconnect/)).toBeOnTheScreen();
  expect(screen.queryByText('Studio')).toBeNull();
  await tap('Reconnect');
  expect(screen.getByText('Choose a workspace')).toBeOnTheScreen();
});
