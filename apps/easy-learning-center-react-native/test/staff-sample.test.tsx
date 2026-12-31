// The sample family inside the connected app. Synthetic accounts only.
import { act, fireEvent, screen } from '@testing-library/react-native';
import * as SecureStore from 'expo-secure-store';
import { BackHandler, Share } from 'react-native';
import { invoiceId, reportId } from '../src/internal/family';
import { translator } from '../src/l10n/strings';
import { createPreview } from '../src/internal/preview';
import type { PushClient } from '../src/push/push-client';
import { themes } from '../src/ui/theme';
import {
  FakeAuth,
  FakeChallenge,
  measureTabs,
  parent,
  renderApp,
  twoChildren,
} from './fakes';

jest.mock('expo-secure-store', () => ({
  getItem: jest.fn(() => null),
  setItem: jest.fn(),
}));

const press = async (id: string) =>
  fireEvent.press(await screen.findByTestId(id));
const type = (id: string, text: string) =>
  fireEvent.changeText(screen.getByTestId(id), text);

let request: jest.SpyInstance;
beforeEach(() => {
  jest.mocked(SecureStore.setItem).mockClear();
  request = jest
    .spyOn(globalThis, 'fetch')
    .mockRejectedValue(new Error('no server'));
});
afterEach(() => request.mockRestore());

async function open() {
  const alerts: PushClient = {
    permission: jest.fn(async () => 'granted' as const),
    request: jest.fn(async () => 'granted' as const),
    token: jest.fn(async () => ({
      token: 'synthetic-device-token',
      platform: 'ios' as const,
    })),
    forget: jest.fn(async () => undefined),
    onChange: jest.fn(() => () => undefined),
    onTap: jest.fn(() => () => undefined),
  };
  const app = await renderApp({ openSample: createPreview, push: alerts });
  // A start without an account ends the alerts of an earlier one.
  expect(alerts.forget).toHaveBeenCalledTimes(1);
  jest.mocked(alerts.forget).mockClear();
  await press('openSample');
  await screen.findByTestId(`report-${reportId}`);
  await measureTabs();
  return { ...app, alerts };
}

const expectSignIn = async () => {
  expect(await screen.findByTestId('passwordField')).toBeOnTheScreen();
  expect(screen.queryByTestId('sampleBar')).toBeNull();
  expect(screen.queryByTestId(`report-${reportId}`)).toBeNull();
};

test('an app for parents offers no sample family', async () => {
  await renderApp({});
  expect(await screen.findByTestId('passwordField')).toBeOnTheScreen();
  expect(screen.queryByTestId('openSample')).toBeNull();
  expect(screen.queryByText('Explore sample family')).toBeNull();
});

test.each([
  ['en', 'Explore sample family', 'Reads with confidence.', 'Leave sample'],
  ['vi', 'Xem gia đình mẫu', 'Con đọc tự tin.', 'Đóng gia đình mẫu'],
] as const)('opens and closes the sample in %s', async (...row) => {
  const [language, button, sentence, leave] = row;
  await renderApp({ language, openSample: createPreview });
  expect(await screen.findByText(button)).toBeOnTheScreen();
  await press('openSample');
  expect(await screen.findByText(sentence)).toBeOnTheScreen();
  expect(screen.queryByTestId('passwordField')).toBeNull();
  await fireEvent.press(screen.getByText(leave));
  await expectSignIn();
});

test('every page and dialog says that it is an example', async () => {
  await open();
  const marked = () => {
    expect(screen.getByTestId('sampleNotice')).toBeOnTheScreen();
    expect(screen.getByTestId('leaveSample')).toBeOnTheScreen();
  };
  marked();
  await press(`report-${reportId}`);
  await screen.findByTestId('closePage');
  marked();
  await press('closePage');
  for (const tab of ['grades', 'invoices', 'notifications', 'reports']) {
    await press(`tab-${tab}`);
    if (tab !== 'reports')
      expect(screen.queryByTestId(`report-${reportId}`)).toBeNull();
    marked();
  }
  await press('accountMenu');
  await screen.findByTestId('settingsPage');
  marked();
  await press('signOutItem');
  await screen.findByTestId('confirmSignOut');
  marked();
});

test('calls no server, stores nothing and asks for no alerts', async () => {
  const { auth, backend, alerts } = await open();
  await press('tab-notifications');
  await press('accountMenu');
  await press('language-vi');
  await press('theme-dark');
  expect(screen.getByTestId('settingsPage')).toHaveStyle({
    backgroundColor: themes.dark.colors.background,
  });
  await press('settingsBack');
  await measureTabs();
  await press('tab-reports');
  expect(await screen.findByText('Con đọc tự tin.')).toBeOnTheScreen();
  await press('leaveSample');
  await expectSignIn();

  expect(request).not.toHaveBeenCalled();
  expect(backend.requests).toEqual([]);
  expect(SecureStore.setItem).not.toHaveBeenCalled();
  for (const call of Object.values(alerts)) expect(call).not.toHaveBeenCalled();
  expect(auth.calls).toEqual([]);
  expect([auth.signInsBegun, auth.signOuts]).toEqual([0, 0]);
  // The choices made in the sample ended with it.
  expect(screen.getByText('Explore sample family')).toBeOnTheScreen();
});

test('signing out of the sample only closes it', async () => {
  const { auth } = await open();
  await press('accountMenu');
  await press('signOutItem');
  await press('confirmSignOut');
  await expectSignIn();
  expect(auth.signOuts).toBe(0);
});

test('Android Back leaves an open page first and then the sample', async () => {
  const handlers: Parameters<typeof BackHandler.addEventListener>[1][] = [];
  const listen = jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_event, handler) => {
      handlers.push(handler);
      return {
        remove: () => void handlers.splice(handlers.indexOf(handler), 1),
      } as ReturnType<typeof BackHandler.addEventListener>;
    });
  const back = () =>
    act(async () => {
      for (const handler of [...handlers].reverse())
        if (handler({} as never)) break;
    });
  try {
    await open();
    await press(`report-${reportId}`);
    await screen.findByTestId('closePage');
    await back();
    expect(await screen.findByTestId(`report-${reportId}`)).toBeOnTheScreen();
    expect(screen.getByTestId('sampleBar')).toBeOnTheScreen();
    await back();
    await expectSignIn();
  } finally {
    listen.mockRestore();
  }
});

test('cannot be opened while a sign-in is running', async () => {
  const challenge = new FakeChallenge();
  challenge.hold = true;
  const auth = new FakeAuth();
  auth.requireSecondFactor = true;
  await renderApp({ auth, challenge, openSample: createPreview });
  await type('emailField', 'a@example.test');
  await type('passwordField', 'synthetic');
  await press('submitButton');
  expect(screen.getByTestId('openSample')).toBeDisabled();
  await press('cancelCheck');
  expect(await screen.findByTestId('openSample')).toBeEnabled();

  await press('switchMode');
  expect(screen.getByTestId('openSample')).toBeEnabled();
  await press('switchMode');

  // Half signed in: leaving the page would lose the second step.
  challenge.hold = false;
  await press('submitButton');
  await screen.findByTestId('mfaCodeField');
  expect(screen.queryByTestId('openSample')).toBeNull();
});

test('a real account is never hidden behind the sample', async () => {
  const { auth } = await open();
  await act(async () => auth.emit(parent));
  expect(screen.queryByTestId('sampleBar')).toBeNull();
  await screen.findByTestId('accountMenu');
  // It does not come back after the account is gone.
  await act(async () => auth.emit(null));
  await expectSignIn();
});

test('a stored session opens its own account, without the sample', async () => {
  const backend = twoChildren();
  await renderApp({
    auth: new FakeAuth(parent),
    backend,
    openSample: createPreview,
  });
  await screen.findByTestId(`report-${reportId}`);
  expect(screen.queryByTestId('openSample')).toBeNull();
  expect(screen.queryByTestId('sampleBar')).toBeNull();
  expect(backend.requests.length).toBeGreaterThan(0);
});

test.each([
  ['en', 'Everything here is an example. No real family is shown.'],
  ['vi', 'Mọi thông tin ở đây đều là ví dụ, không phải của gia đình có thật.'],
] as const)(
  'a receipt shared from it in %s says that it is an example',
  async (...row) => {
    const [language, notice] = row;
    const share = jest
      .spyOn(Share, 'share')
      .mockResolvedValue({ action: 'sharedAction' });
    try {
      await renderApp({ language, openSample: createPreview });
      await press('openSample');
      await measureTabs();
      await press('tab-invoices');
      await press(`invoice-${invoiceId}`);
      await press('viewReceipt');
      await press('shareReceipt');
      const { message } = share.mock.calls[0]![0] as { message: string };
      const title = translator(language)('receiptTitle');
      expect(message.startsWith(`${notice}\n\n${title}\n`)).toBe(true);
    } finally {
      share.mockRestore();
    }
  }
);
