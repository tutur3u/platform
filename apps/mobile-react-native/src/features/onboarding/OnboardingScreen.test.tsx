import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { OnboardingScreen, type OnboardingValues } from './OnboardingScreen';

const baseValues: OnboardingValues = {
  displayName: 'Minh Nguyen',
  language: 'en',
  themeMode: 'system',
  spaceChoice: 'justMe',
  workspaceName: '',
  interests: [],
  readyWorkspaceName: 'Lotus Lab',
};

describe('OnboardingScreen', () => {
  test('walks through profile, space invite/team, interests, and done steps', async () => {
    const onChange = jest.fn();
    const onPrimary = jest.fn();
    const onSkip = jest.fn();
    const onJoinInvite = jest.fn();
    const onSelectNext = jest.fn();

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          step={0}
          values={baseValues}
          onChange={onChange}
          onPrimary={onPrimary}
          onSkip={onSkip}
          onSelectNext={onSelectNext}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('Step 1 of 3')).toBeOnTheScreen();
    expect(screen.getByText('Make it yours')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-primary'));
    expect(onPrimary).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          step={1}
          values={{ ...baseValues, spaceChoice: 'withTeam' }}
          invite={{
            id: 'inv-1',
            workspaceName: 'Design Team',
            inviterName: 'Lan',
          }}
          onChange={onChange}
          onJoinInvite={onJoinInvite}
          onPrimary={onPrimary}
          onSkip={onSkip}
          onSelectNext={onSelectNext}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('Invited by Lan')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-invite-join'));
    expect(onJoinInvite).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          step={2}
          values={baseValues}
          onChange={onChange}
          onPrimary={onPrimary}
          onSkip={onSkip}
          onSelectNext={onSelectNext}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByTestId('onboarding-interest-tasks'));
    expect(onChange).toHaveBeenCalledWith({
      ...baseValues,
      interests: ['tasks'],
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          step={3}
          values={baseValues}
          onChange={onChange}
          onPrimary={onPrimary}
          onSkip={onSkip}
          onSelectNext={onSelectNext}
        />
      </ThemeProvider>
    );
    expect(screen.getByText("You're all set, Minh")).toBeOnTheScreen();
    expect(screen.getByText('Lotus Lab is ready.')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('onboarding-next-task'));
    expect(onSelectNext).toHaveBeenCalledWith('task');
  });

  test('keeps onboarding step visible while offline', async () => {
    await render(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          offline
          step={0}
          values={baseValues}
          onChange={jest.fn()}
          onPrimary={jest.fn()}
          onSkip={jest.fn()}
          onSelectNext={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Make it yours')).toBeOnTheScreen();
  });

  test('localizes empty displayName fallback avatar in Vietnamese and locks async primary and invite actions', async () => {
    let resolvePrimary!: () => void;
    const onPrimary = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolvePrimary = resolve;
        })
    );
    let resolveJoin!: () => void;
    const onJoinInvite = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveJoin = resolve;
        })
    );

    const { rerender } = await render(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          locale="vi"
          step={0}
          values={{ ...baseValues, displayName: '' }}
          onChange={jest.fn()}
          onPrimary={onPrimary}
          onSkip={jest.fn()}
          onSelectNext={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByLabelText('Người dùng')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('onboarding-primary'));
    await fireEvent.press(screen.getByTestId('onboarding-primary'));
    expect(onPrimary).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolvePrimary();
      await Promise.resolve();
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <OnboardingScreen
          status="ready"
          locale="en"
          step={1}
          values={baseValues}
          invite={{ id: 'inv-1', workspaceName: 'Design Team' }}
          onChange={jest.fn()}
          onJoinInvite={onJoinInvite}
          onPrimary={onPrimary}
          onSkip={jest.fn()}
          onSelectNext={jest.fn()}
        />
      </ThemeProvider>
    );

    await fireEvent.press(screen.getByTestId('onboarding-invite-join'));
    await fireEvent.press(screen.getByTestId('onboarding-invite-join'));
    expect(onJoinInvite).toHaveBeenCalledTimes(1);

    await act(async () => {
      resolveJoin();
      await Promise.resolve();
    });
  });
});
