import React from 'react';
import {
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react-native';
import { ThemeProvider } from '../../ui';
import type { ReleaseNoteEntry } from './partsTypes';
import { ReleaseNotesScreen } from './ReleaseNotesScreen';

const SAMPLE_RELEASES: readonly ReleaseNoteEntry[] = [
  {
    version: '1.4.0',
    date: '2026-10-15',
    changes: ['Faster offline sync'],
    sections: [
      {
        heading: 'Improvements',
        items: ['Clearer storage overview'],
      },
    ],
    links: [
      { label: 'Full notes', url: 'https://tuturuuu.com/releases/1-4-0' },
      { label: 'Unsafe http', url: 'http://tuturuuu.com/insecure' },
      { label: 'Unsafe script', url: 'javascript:alert(1)' },
    ],
  },
  {
    version: '1.3.0',
    date: '2026-10-01',
    changes: [],
  },
];

async function renderScreen(
  props: Partial<React.ComponentProps<typeof ReleaseNotesScreen>> = {}
) {
  const defaults: React.ComponentProps<typeof ReleaseNotesScreen> = {
    scopeKey: 'acc-1:ws-1',
    status: 'ready',
    releases: SAMPLE_RELEASES,
    appVersion: { version: '1.4.0', buildNumber: '42' },
    onOpenLink: jest.fn(),
  };
  return await render(
    <ThemeProvider reducedMotion>
      <ReleaseNotesScreen {...defaults} {...props} />
    </ThemeProvider>
  );
}

describe('ReleaseNotesScreen', () => {
  test('renders version header, expands first release, toggles others, and shows empty details message', async () => {
    await renderScreen();

    expect(screen.getByText("What's new")).toBeOnTheScreen();
    expect(screen.getByText('App version · 1.4.0 (42)')).toBeOnTheScreen();
    expect(screen.getByText('Faster offline sync')).toBeOnTheScreen();
    expect(screen.getByText('Improvements')).toBeOnTheScreen();
    expect(screen.getByText('Clearer storage overview')).toBeOnTheScreen();
    expect(
      screen.queryByText('No detailed changes were recorded for this version.')
    ).toBeNull();

    await fireEvent.press(screen.getByTestId('release-card-toggle-1.3.0'));
    expect(
      screen.getByText('No detailed changes were recorded for this version.')
    ).toBeOnTheScreen();
  });

  test('renders only checked https links and reports callback failures', async () => {
    const onOpenLink = jest
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('cannot open'));
    await renderScreen({ onOpenLink });

    expect(screen.getByText('Full notes')).toBeOnTheScreen();
    expect(screen.queryByText('Unsafe http')).toBeNull();
    expect(screen.queryByText('Unsafe script')).toBeNull();

    await fireEvent.press(screen.getByTestId('release-link-1.4.0-0'));
    expect(onOpenLink).toHaveBeenCalledWith(
      'https://tuturuuu.com/releases/1-4-0'
    );

    await fireEvent.press(screen.getByTestId('release-link-1.4.0-0'));
    await waitFor(() => {
      expect(screen.getByTestId('release-notes-link-error')).toBeOnTheScreen();
    });
  });

  test('resets expanded cards and link errors when scopeKey changes', async () => {
    const onOpenLink = jest.fn().mockRejectedValue(new Error('failed'));
    const { rerender } = await renderScreen({ onOpenLink });

    await fireEvent.press(screen.getByTestId('release-card-toggle-1.3.0'));
    expect(screen.getByTestId('release-card-body-1.3.0')).toBeOnTheScreen();
    await fireEvent.press(screen.getByTestId('release-link-1.4.0-0'));
    await waitFor(() => {
      expect(screen.getByTestId('release-notes-link-error')).toBeOnTheScreen();
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-2:ws-2"
          status="ready"
          releases={SAMPLE_RELEASES}
          onOpenLink={onOpenLink}
        />
      </ThemeProvider>
    );

    expect(screen.queryByTestId('release-card-body-1.3.0')).toBeNull();
    expect(screen.queryByTestId('release-notes-link-error')).toBeNull();
  });

  test('covers loading, empty, error with retry, offline, and no-permission states', async () => {
    const onRetry = jest.fn();
    const { rerender } = await renderScreen({ status: 'loading' });
    expect(screen.getByLabelText('Loading')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          releases={[]}
        />
      </ThemeProvider>
    );
    expect(screen.getByText('No release notes available')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="error"
          releases={[]}
          onRetry={onRetry}
        />
      </ThemeProvider>
    );
    expect(
      screen.getByText('Release history is unavailable right now.')
    ).toBeOnTheScreen();
    await fireEvent.press(screen.getByText('Retry'));
    expect(onRetry).toHaveBeenCalledTimes(1);

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          offline
          releases={SAMPLE_RELEASES}
        />
      </ThemeProvider>
    );
    expect(screen.getByTestId('screen-offline-banner')).toBeOnTheScreen();
    expect(screen.getByText('Faster offline sync')).toBeOnTheScreen();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="no-permission"
          releases={SAMPLE_RELEASES}
        />
      </ThemeProvider>
    );
    expect(screen.getByText("What's new")).toBeOnTheScreen();
    expect(screen.getByText('No permission')).toBeOnTheScreen();
    expect(screen.queryByText('Faster offline sync')).toBeNull();
  });

  test('expands the first release card when releases finish loading asynchronously under the same scopeKey', async () => {
    const { rerender } = await renderScreen({
      status: 'loading',
      releases: [],
    });

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          releases={SAMPLE_RELEASES}
        />
      </ThemeProvider>
    );

    expect(screen.getByTestId('release-card-body-1.4.0')).toBeOnTheScreen();
    expect(screen.queryByTestId('release-card-body-1.3.0')).toBeNull();

    // Collapsing manually stays collapsed on subsequent renders under the same scopeKey
    await fireEvent.press(screen.getByTestId('release-card-toggle-1.4.0'));
    expect(screen.queryByTestId('release-card-body-1.4.0')).toBeNull();

    await rerender(
      <ThemeProvider reducedMotion>
        <ReleaseNotesScreen
          scopeKey="acc-1:ws-1"
          status="ready"
          releases={[...SAMPLE_RELEASES]}
        />
      </ThemeProvider>
    );
    expect(screen.queryByTestId('release-card-body-1.4.0')).toBeNull();
  });

  test('renders date-only release dates as that local calendar day without shifting across timezones', async () => {
    await renderScreen({
      releases: [
        {
          version: '2.0.0',
          date: '2026-04-12',
          changes: ['Stable calendar date'],
        },
      ],
    });
    const expected = new Intl.DateTimeFormat('en', {
      dateStyle: 'medium',
    }).format(new Date(2026, 3, 12));
    expect(screen.getByText(expected)).toBeOnTheScreen();
  });
});
