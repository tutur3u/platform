import React from 'react';
import { act, fireEvent, render } from '@testing-library/react-native';
import { PictureHosts, ThemeProvider } from '../../ui';
import { ProfileScreen, type UserProfileData } from './ProfileScreen';

const wrap = (ui: React.ReactElement) =>
  render(
    <PictureHosts value={['example.test']}>
      <ThemeProvider mode="light">{ui}</ThemeProvider>
    </PictureHosts>
  );

const PROFILE: UserProfileData = {
  id: 'u-1',
  displayName: 'Linh',
  fullName: 'Nguyen Minh Linh',
  email: 'linh@tuturuuu.com',
  pendingEmail: 'new@tuturuuu.com',
  hasAvatar: true,
};

describe('ProfileScreen', () => {
  it('validates fields and submits trimmed profile changes', async () => {
    const onSaveProfile = jest.fn();
    const { getByTestId, getByText } = await wrap(
      <ProfileScreen
        status="ready"
        profile={PROFILE}
        onSaveProfile={onSaveProfile}
      />
    );

    expect(getByText('Pending change to new@tuturuuu.com')).toBeTruthy();

    await fireEvent.changeText(getByTestId('profile-email'), 'not-an-email');
    await fireEvent.press(getByTestId('profile-save'));
    expect(getByText('Please enter a valid email address')).toBeTruthy();
    expect(onSaveProfile).not.toHaveBeenCalled();

    await fireEvent.changeText(getByTestId('profile-display-name'), '  Minh  ');
    await fireEvent.changeText(
      getByTestId('profile-email'),
      'minh@tuturuuu.com'
    );
    await fireEvent.press(getByTestId('profile-save'));

    expect(onSaveProfile).toHaveBeenCalledWith({
      displayName: 'Minh',
      fullName: 'Nguyen Minh Linh',
      email: 'minh@tuturuuu.com',
    });
  });

  it('locks save while an async save is open and reopens after rejection', async () => {
    let rejectFirst: ((err: Error) => void) | undefined;
    const onSaveError = jest.fn();
    const onSaveProfile = jest
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<void>((_resolve, reject) => {
            rejectFirst = reject;
          })
      )
      .mockImplementationOnce(() => undefined);

    const { getByTestId } = await wrap(
      <ProfileScreen
        status="ready"
        profile={PROFILE}
        onSaveProfile={onSaveProfile}
        onSaveError={onSaveError}
      />
    );

    await fireEvent.press(getByTestId('profile-save'));
    await fireEvent.press(getByTestId('profile-save'));
    expect(onSaveProfile).toHaveBeenCalledTimes(1);

    await act(async () => {
      rejectFirst?.(new Error('network down'));
      await Promise.resolve();
    });

    expect(onSaveError).toHaveBeenCalledTimes(1);

    await fireEvent.press(getByTestId('profile-save'));
    expect(onSaveProfile).toHaveBeenCalledTimes(2);
  });

  it('keeps saved profile visible while offline', async () => {
    const { getByText } = await wrap(
      <ProfileScreen
        status="ready"
        offline
        profile={PROFILE}
        onSaveProfile={jest.fn()}
      />
    );

    expect(getByText('You are offline')).toBeTruthy();
    expect(getByText('linh@tuturuuu.com')).toBeTruthy();
  });

  it('hydrates async profile when loading completes without clobbering edits, renders avatarUrl, and confirms dirty discard', async () => {
    const onBack = jest.fn();
    const { getByTestId, getByLabelText, rerender } = await wrap(
      <ProfileScreen
        status="loading"
        profile={null}
        onSaveProfile={jest.fn()}
        onPickAvatar={jest.fn()}
        onRemoveAvatar={jest.fn()}
        onBack={onBack}
      />
    );

    await rerender(
      <PictureHosts value={['example.test']}>
        <ThemeProvider mode="light">
          <ProfileScreen
            status="ready"
            profile={{
              ...PROFILE,
              avatarUrl: 'https://example.test/avatar.png',
            }}
            onSaveProfile={jest.fn()}
            onPickAvatar={jest.fn()}
            onRemoveAvatar={jest.fn()}
            onBack={onBack}
          />
        </ThemeProvider>
      </PictureHosts>
    );

    expect(getByTestId('profile-display-name').props.value).toBe('Linh');
    expect(getByTestId('profile-hero-avatar-image')).toBeTruthy();

    await fireEvent.changeText(
      getByTestId('profile-display-name'),
      'Typed Name'
    );

    // Subsequent refresh for same profile id must not overwrite typed input
    await rerender(
      <PictureHosts value={['example.test']}>
        <ThemeProvider mode="light">
          <ProfileScreen
            status="ready"
            profile={{
              ...PROFILE,
              displayName: 'Refreshed Name',
              avatarUrl: 'https://example.test/avatar.png',
            }}
            onSaveProfile={jest.fn()}
            onPickAvatar={jest.fn()}
            onRemoveAvatar={jest.fn()}
            onBack={onBack}
          />
        </ThemeProvider>
      </PictureHosts>
    );

    expect(getByTestId('profile-display-name').props.value).toBe('Typed Name');

    await fireEvent.press(getByLabelText('Back'));
    expect(getByTestId('profile-discard-dialog')).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
  });
});
