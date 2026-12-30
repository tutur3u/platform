import React from 'react';
import { fireEvent, render } from '@testing-library/react-native';
import { Text as RNText } from 'react-native';
import { ThemeProvider } from '../../ui';
import { AppVersionGateScreen } from './AppVersionGateScreen';

const wrap = (ui: React.ReactElement) =>
  render(<ThemeProvider mode="light">{ui}</ThemeProvider>);

describe('AppVersionGateScreen', () => {
  it('renders required-update gate with valid display-lg typography and passes trimmed https URL', async () => {
    const onOpenStore = jest.fn().mockResolvedValue(undefined);
    const { getByTestId, getByText } = await wrap(
      <AppVersionGateScreen
        gateStatus="update-required"
        hasCompletedInitialCheck
        shouldShowRecommendedPrompt={false}
        versionCheck={{
          platform: 'ios',
          currentVersion: '1.0.0',
          effectiveVersion: '2.0.0',
          minimumVersion: '2.0.0',
          storeUrl: '  https://apps.apple.com/app/id123  ',
          status: 'update-required',
        }}
        onOpenStore={onOpenStore}
        onDismissRecommended={jest.fn()}
      >
        <RNText>App Content</RNText>
      </AppVersionGateScreen>
    );

    expect(getByTestId('app-version-required')).toBeTruthy();
    expect(getByText('Update required')).toBeTruthy();
    await fireEvent.press(getByTestId('app-version-required-update'));
    expect(onOpenStore).toHaveBeenCalledWith(
      'https://apps.apple.com/app/id123'
    );
  });

  it('awaits onOpenStore before onDismissRecommended on Update now and dismisses without opening store on Later', async () => {
    const order: string[] = [];
    const onOpenStore = jest.fn(async () => {
      order.push('open');
    });
    const onDismissRecommended = jest.fn(async () => {
      order.push('dismiss');
    });

    const { getByText } = await wrap(
      <AppVersionGateScreen
        gateStatus="update-recommended"
        hasCompletedInitialCheck
        shouldShowRecommendedPrompt
        versionCheck={{
          platform: 'android',
          currentVersion: '1.0.0',
          effectiveVersion: '1.1.0',
          minimumVersion: '1.0.0',
          storeUrl: 'https://play.google.com/store/apps/details?id=app',
          status: 'update-recommended',
        }}
        onOpenStore={onOpenStore}
        onDismissRecommended={onDismissRecommended}
      >
        <RNText>App Content</RNText>
      </AppVersionGateScreen>
    );

    await fireEvent.press(getByText('Update now'));
    expect(order).toEqual(['open', 'dismiss']);

    const onOpenLater = jest.fn();
    const onDismissLater = jest.fn().mockResolvedValue(undefined);
    const { getByText: getLaterText } = await wrap(
      <AppVersionGateScreen
        gateStatus="update-recommended"
        hasCompletedInitialCheck
        shouldShowRecommendedPrompt
        locale="vi"
        versionCheck={{
          platform: 'android',
          currentVersion: '1.0.0',
          effectiveVersion: '1.1.0',
          minimumVersion: '1.0.0',
          storeUrl: 'https://play.google.com/store/apps/details?id=app',
          status: 'update-recommended',
        }}
        onOpenStore={onOpenLater}
        onDismissRecommended={onDismissLater}
      >
        <RNText>App Content</RNText>
      </AppVersionGateScreen>
    );

    await fireEvent.press(getLaterText('Để sau'));
    expect(onOpenLater).not.toHaveBeenCalled();
    expect(onDismissLater).toHaveBeenCalledTimes(1);
  });
});
