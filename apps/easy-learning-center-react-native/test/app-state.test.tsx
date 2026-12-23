// Synthetic fixtures only. No real people, IDs or accounts.
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus, Platform } from 'react-native';
import { FakeAuth, parent, renderApp } from './fakes';

const listeners = new Set<(state: AppStateStatus) => void>();
let listen: jest.SpyInstance;
beforeEach(() => {
  listeners.clear();
  listen = jest
    .spyOn(AppState, 'addEventListener')
    .mockImplementation((_event, listener) => {
      const change = listener as (state: AppStateStatus) => void;
      listeners.add(change);
      return { remove: () => listeners.delete(change) } as ReturnType<
        typeof AppState.addEventListener
      >;
    });
});
afterEach(() => listen.mockRestore());

const go = (state: AppStateStatus) =>
  act(async () => {
    for (const listener of [...listeners]) listener(state);
  });

async function openHome() {
  const app = await renderApp({ auth: new FakeAuth(parent) });
  await screen.findByText('Reading');
  return app;
}

describe('app switcher', () => {
  test.each<AppStateStatus>(['inactive', 'background'])(
    'iOS covers child data while %s',
    async (state) => {
      await openHome();
      expect(screen.queryByTestId('privacyCover')).toBeNull();
      await go(state);
      expect(screen.getByTestId('privacyCover')).toBeOnTheScreen();
      await go('active');
      expect(screen.queryByTestId('privacyCover')).toBeNull();
    }
  );

  test('the cover is above an open dialog', async () => {
    await openHome();
    await fireEvent.press(screen.getByTestId('accountMenu'));
    await fireEvent.press(await screen.findByTestId('signOutItem'));
    await screen.findByTestId('confirmSignOut');
    await go('inactive');
    // Later in the tree is drawn on top.
    const drawn = screen.getAllByTestId(/^(confirmSignOut|privacyCover)$/, {
      includeHiddenElements: true,
    });
    expect(drawn.map(({ props }) => props.testID)).toEqual([
      'confirmSignOut',
      'privacyCover',
    ]);
  });

  test('sign-in has no child data and stays visible', async () => {
    await renderApp({});
    await go('inactive');
    expect(screen.queryByTestId('privacyCover')).toBeNull();
  });

  test('Android is left to its own setting', async () => {
    const os = jest.replaceProperty(Platform, 'OS', 'android');
    try {
      await openHome();
      await go('background');
      expect(screen.queryByTestId('privacyCover')).toBeNull();
      await screen.unmount();
    } finally {
      os.restore();
    }
  });
});
