import React from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import { AboutSettingsScreen } from './AboutSettingsScreen';
import type { AboutLinkItem, OpenSourceLicenseItem } from './restTypes';

const SAMPLE_LINKS: readonly AboutLinkItem[] = [
  { id: 'website', label: 'Website', url: 'https://tuturuuu.com' },
  { id: 'unsafe-http', label: 'Insecure', url: 'http://tuturuuu.com/plain' },
  { id: 'unsafe-js', label: 'Script', url: 'javascript:alert(1)' },
];

const SAMPLE_LICENSES: readonly OpenSourceLicenseItem[] = [
  {
    packageName: 'react-native',
    licenseText: 'MIT License',
    url: 'https://reactnative.dev',
  },
];

async function renderScreen(
  props: Partial<React.ComponentProps<typeof AboutSettingsScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof AboutSettingsScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    appVersion: { version: '2.3.1', buildNumber: '108' },
    links: SAMPLE_LINKS,
    licenses: SAMPLE_LICENSES,
    onOpenFeedback: jest.fn(),
    onOpenReleaseNotes: jest.fn(),
    onReplayOnboarding: jest.fn(),
    onCopyVersion: jest.fn(),
    onOpenLink: jest.fn(),
  };

  return await render(
    <ThemeProvider reducedMotion>
      <AboutSettingsScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('AboutSettingsScreen', () => {
  test('shows selectable copyable version/build with no server address, secret, or account info', async () => {
    const onCopyVersion = jest.fn().mockResolvedValue(undefined);
    await renderScreen({ onCopyVersion });

    const versionNode = screen.getByTestId('about-version-value');
    expect(versionNode).toHaveTextContent('2.3.1 (108)');
    expect(versionNode.props.selectable).toBe(true);

    // No internal diagnostics, server origins, or user/workspace IDs are exposed
    expect(screen.queryByText(/Diagnostics/i)).toBeNull();
    expect(screen.queryByText(/API base addresses/i)).toBeNull();
    expect(screen.queryByText(/acc-1/)).toBeNull();
    expect(screen.queryByText(/ws-1/)).toBeNull();

    await fireEvent.press(screen.getByTestId('about-copy-version'));
    await waitFor(() => {
      expect(onCopyVersion).toHaveBeenCalledWith('2.3.1 (108)');
      expect(
        screen.getByTestId('about-version-copied-badge')
      ).toBeOnTheScreen();
    });
  });

  test('renders only checked https links through callback and reports link/copy errors', async () => {
    const onOpenLink = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('cannot open'));
    const onCopyVersion = jest
      .fn()
      .mockRejectedValue(new Error('clipboard blocked'));

    await renderScreen({ onOpenLink, onCopyVersion });

    expect(screen.getByTestId('about-link-website')).toBeOnTheScreen();
    expect(screen.queryByTestId('about-link-unsafe-http')).toBeNull();
    expect(screen.queryByTestId('about-link-unsafe-js')).toBeNull();

    await fireEvent.press(screen.getByTestId('about-link-website'));
    expect(onOpenLink).toHaveBeenCalledWith('https://tuturuuu.com');

    await fireEvent.press(screen.getByTestId('about-link-website'));
    await waitFor(() => {
      expect(screen.getByTestId('about-link-error')).toBeOnTheScreen();
    });

    await fireEvent.press(screen.getByTestId('about-copy-version'));
    await waitFor(() => {
      expect(screen.getByTestId('about-copy-error')).toBeOnTheScreen();
    });
  });

  test('opens support actions and licenses sheet, and resets state on scopeKey change', async () => {
    let rejectCopy!: (reason?: unknown) => void;
    const onCopyVersion = jest.fn(
      () =>
        new Promise<void>((_, reject) => {
          rejectCopy = reject;
        })
    );
    const onOpenFeedback = jest.fn();
    const onOpenReleaseNotes = jest.fn();
    const onReplayOnboarding = jest.fn();

    const { rerender } = await renderScreen({
      onOpenFeedback,
      onOpenReleaseNotes,
      onReplayOnboarding,
      onCopyVersion,
    });

    await fireEvent.press(screen.getByTestId('about-row-feedback'));
    expect(onOpenFeedback).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('about-row-whats-new'));
    expect(onOpenReleaseNotes).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('about-row-replay-onboarding'));
    expect(onReplayOnboarding).toHaveBeenCalledTimes(1);

    await fireEvent.press(screen.getByTestId('about-row-licenses'));
    expect(screen.getByTestId('about-licenses-sheet')).toBeOnTheScreen();
    expect(screen.getByText('react-native')).toBeOnTheScreen();

    await fireEvent.press(screen.getByTestId('about-copy-version'));

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          appVersion={{ version: '2.3.1', buildNumber: '108' }}
          licenses={SAMPLE_LICENSES}
          onCopyVersion={onCopyVersion}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('about-licenses-sheet')).toBeNull();

    await act(async () => {
      rejectCopy(new Error('late copy failure'));
    });

    expect(screen.queryByTestId('about-copy-error')).toBeNull();
  });

  test('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          appVersion={null}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText(
        'Release details and product information for this build.'
      )
    ).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="error"
          appVersion={null}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          appVersion={{ version: '2.3.1', buildNumber: '108' }}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByTestId('about-version-value')).toHaveTextContent(
      '2.3.1 (108)'
    );

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          appVersion={{ version: '2.3.1', buildNumber: '108' }}
          links={SAMPLE_LINKS}
          onOpenLink={jest.fn()}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('About & Support')).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByTestId('about-version-value')).toBeNull();
    expect(screen.queryByTestId('about-link-website')).toBeNull();
  });

  test('opening a link while copying version does not cancel copy badge confirmation', async () => {
    let resolveCopy!: () => void;
    const onCopyVersion = jest.fn(
      () =>
        new Promise<void>((resolve) => {
          resolveCopy = resolve;
        })
    );
    const onOpenLink = jest.fn().mockResolvedValue(undefined);

    await renderScreen({ onCopyVersion, onOpenLink });

    await fireEvent.press(screen.getByTestId('about-copy-version'));
    await fireEvent.press(screen.getByTestId('about-link-website'));

    await act(async () => {
      resolveCopy();
    });

    await waitFor(() => {
      expect(
        screen.getByTestId('about-version-copied-badge')
      ).toBeOnTheScreen();
    });
  });

  test('clears open licenses sheet state on no-permission so it stays closed if permission returns', async () => {
    const { rerender } = await renderScreen();

    await fireEvent.press(screen.getByTestId('about-row-licenses'));
    expect(screen.getByTestId('about-licenses-sheet')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          appVersion={{ version: '2.3.1', buildNumber: '108' }}
          licenses={SAMPLE_LICENSES}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('about-licenses-sheet')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <AboutSettingsScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          appVersion={{ version: '2.3.1', buildNumber: '108' }}
          licenses={SAMPLE_LICENSES}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('about-licenses-sheet')).toBeNull();
  });
});
