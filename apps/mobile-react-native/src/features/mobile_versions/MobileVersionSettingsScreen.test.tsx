import React from 'react';
import { BackHandler } from 'react-native';
import { act, fireEvent, render } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import {
  MobileVersionSettingsScreen,
  type MobileVersionSettingsScreenProps,
} from './MobileVersionSettingsScreen';
import type { MobileVersionPolicies } from './types';

const APPLE = 'https://apps.apple.com/app/id1';
const GOOGLE = 'https://play.google.com/store/apps/details?id=x';

const policies = (effectiveVersion = '1.0.0'): MobileVersionPolicies => ({
  ios: {
    effectiveVersion,
    minimumVersion: null,
    otpEnabled: true,
    storeUrl: APPLE,
  },
  android: {
    effectiveVersion: null,
    minimumVersion: null,
    otpEnabled: true,
    storeUrl: null,
  },
  webOtpEnabled: true,
});

const screen = (props: Partial<MobileVersionSettingsScreenProps> = {}) => (
  <ThemeProvider mode="light">
    <MobileVersionSettingsScreen
      scopeKey="user-1:ws-1"
      status="ready"
      isSystemWorkspace
      canManageRoles
      policies={policies()}
      onSave={jest.fn()}
      {...props}
    />
  </ThemeProvider>
);

test('needs the internal workspace and the right to manage roles', async () => {
  const other = await render(screen({ isSystemWorkspace: false }));
  expect(other.getByText('Internal workspace required')).toBeTruthy();
  expect(other.queryByTestId('mobileVersionsSaveButton')).toBeNull();

  const denied = await render(screen({ locale: 'vi', canManageRoles: false }));
  expect(denied.getByText('Cần quyền truy cập')).toBeTruthy();
  expect(denied.queryByTestId('mobileVersionsSaveButton')).toBeNull();
});

test.each([
  ['ios.effectiveVersion', '01.2.3', 'Use semantic version format x.y.z.'],
  [
    'ios.minimumVersion',
    '1.3.0',
    'Effective version must be greater than or equal to the minimum version.',
  ],
  [
    'android.minimumVersion',
    '2.0.0',
    'Store URL is required when a version is set.',
  ],
  [
    'ios.storeUrl',
    'http://apps.apple.com/app/id1',
    "Use the https address of this platform's store.",
  ],
  [
    'ios.storeUrl',
    'https://apps.apple.com.example.org/app/id1',
    "Use the https address of this platform's store.",
  ],
  ['ios.storeUrl', GOOGLE, "Use the https address of this platform's store."],
])('refuses %s = %s', async (field, value, message) => {
  const onSave = jest.fn();
  const view = await render(screen({ onSave }));
  await fireEvent.changeText(view.getByTestId(field), value);
  await fireEvent.press(view.getByTestId('mobileVersionsSaveButton'));
  expect(view.getByText(message)).toBeTruthy();
  expect(onSave).not.toHaveBeenCalled();
});

test('a version change keeps the sign-in switches as they are', async () => {
  const onSave = jest.fn().mockResolvedValue(undefined);
  const view = await render(screen({ onSave }));
  await fireEvent.changeText(
    view.getByTestId('ios.effectiveVersion'),
    ' 1.1.0 '
  );
  await fireEvent.press(view.getByTestId('mobileVersionsSaveButton'));
  expect(onSave).toHaveBeenCalledWith(policies('1.1.0'));
  expect(await view.findByText('Mobile version policy saved.')).toBeTruthy();
});

test('spaces alone are not a change', async () => {
  const onSave = jest.fn();
  const view = await render(screen({ onSave, offline: true }));
  await fireEvent.changeText(
    view.getByTestId('ios.effectiveVersion'),
    '1.0.0  '
  );
  await fireEvent.press(view.getByTestId('mobileVersionsSaveButton'));
  expect(onSave).not.toHaveBeenCalled();
});

test('a failed save is explained and keeps the text', async () => {
  const onSave = jest.fn().mockRejectedValue(new Error('refused'));
  const view = await render(screen({ onSave }));
  await fireEvent.changeText(view.getByTestId('ios.effectiveVersion'), '1.1.0');
  await fireEvent.press(view.getByTestId('mobileVersionsSaveButton'));
  expect(
    await view.findByText('Failed to save mobile version policy.')
  ).toBeTruthy();
  expect(view.getByTestId('ios.effectiveVersion').props.value).toBe('1.1.0');
});

test('typed text stays while the other fields follow the server', async () => {
  const view = await render(screen({ status: 'loading' }));
  await view.rerender(screen());
  await fireEvent.changeText(view.getByTestId('ios.minimumVersion'), '0.9.0');

  await view.rerender(screen({ policies: policies('2.0.0') }));
  expect(view.getByTestId('ios.effectiveVersion').props.value).toBe('2.0.0');
  expect(view.getByTestId('ios.minimumVersion').props.value).toBe('0.9.0');
});

test('a saved field follows later server changes again', async () => {
  const view = await render(screen());
  await fireEvent.changeText(view.getByTestId('ios.effectiveVersion'), '1.1.0');
  await view.rerender(screen({ policies: policies('1.1.0') }));
  await view.rerender(screen({ policies: policies('1.2.0') }));
  expect(view.getByTestId('ios.effectiveVersion').props.value).toBe('1.2.0');
});

test('another account starts with an untouched form', async () => {
  const view = await render(screen());
  await fireEvent.changeText(view.getByTestId('ios.effectiveVersion'), '9.9.9');
  await view.rerender(screen({ scopeKey: 'user-2:ws-1' }));
  expect(view.getByTestId('ios.effectiveVersion').props.value).toBe('1.0.0');
});

test('pulling down asks for the current policies', async () => {
  const onRefresh = jest.fn();
  const view = await render(screen({ onRefresh }));
  await act(async () => {
    view
      .getByTestId('mobile-versions-scroll')
      .props.refreshControl.props.onRefresh();
  });
  expect(onRefresh).toHaveBeenCalledTimes(1);
});

test('asks before leaving with unsaved changes on header Back and Android BackHandler', async () => {
  const onBack = jest.fn();
  let backListener: (() => boolean) | null = null;
  const addListenerSpy = jest
    .spyOn(BackHandler, 'addEventListener')
    .mockImplementation((_event, handler) => {
      backListener = () =>
        handler({ type: 'hardwareBackPress', timeStamp: 1 }) ?? false;
      return {
        remove: jest.fn(() => {
          backListener = null;
        }),
      };
    });

  try {
    const view = await render(screen({ onBack }));
    expect(backListener).toBeNull();

    // Clean form leaves immediately.
    await fireEvent.press(view.getByLabelText('Back'));
    expect(onBack).toHaveBeenCalledTimes(1);

    // Editing a policy arms the discard guard.
    await fireEvent.changeText(
      view.getByTestId('ios.effectiveVersion'),
      '1.5.0'
    );
    expect(backListener).not.toBeNull();

    await fireEvent.press(view.getByLabelText('Back'));
    expect(view.getByTestId('mobile-versions-discard-dialog')).toBeTruthy();
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(backListener).toBeNull();

    await fireEvent.press(view.getByText('Cancel'));
    expect(view.queryByTestId('mobile-versions-discard-dialog')).toBeNull();
    expect(view.getByTestId('ios.effectiveVersion').props.value).toBe('1.5.0');
    expect(backListener).not.toBeNull();

    // Android hardware back opens the discard dialog.
    await act(async () => {
      expect(backListener?.()).toBe(true);
    });
    expect(view.getByTestId('mobile-versions-discard-dialog')).toBeTruthy();
    expect(backListener).toBeNull();

    await fireEvent.press(view.getByText('Discard'));
    expect(onBack).toHaveBeenCalledTimes(2);
  } finally {
    addListenerSpy.mockRestore();
  }
});
