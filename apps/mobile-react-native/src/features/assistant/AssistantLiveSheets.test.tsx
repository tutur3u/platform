import React from 'react';
import { act, fireEvent, render, within } from '@testing-library/react-native';
import { getMessages } from '../../l10n';
import { ThemeProvider } from '../../ui';
import { AssistantLiveBlockedSheet } from './AssistantLiveBlockedSheet';
import { AssistantLiveInfoSheet } from './AssistantLiveInfoSheet';
import type {
  AssistantLiveBlockReason,
  AssistantLiveEligibility,
  AssistantLivePlatform,
  AssistantLiveStartupTimings,
  AssistantLiveUiState,
} from './callTypes';

function renderWithTheme(ui: React.ReactElement) {
  return render(<ThemeProvider>{ui}</ThemeProvider>);
}

function createDeferred<T = void>() {
  let resolve!: (value: T | PromiseLike<T>) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

function makeBlocked(
  reason: AssistantLiveBlockReason
): AssistantLiveEligibility {
  return {
    eligible: false,
    reason,
    tier: reason === 'plan_required' ? 'FREE' : 'PRO',
    billingName: 'Minh personal',
    billingPersonal: true,
    balance: 120,
    minimumCredits: 500,
    resetAt: new Date(2026, 10, 20, 17, 30),
  };
}

const ALL_REASONS: readonly AssistantLiveBlockReason[] = [
  'plan_required',
  'credits_exhausted',
  'limit_reached',
  'role_not_allowed',
  'paused',
];

const ALL_PLATFORMS: readonly AssistantLivePlatform[] = [
  'ios',
  'macos',
  'android',
];

describe('AssistantLiveBlockedSheet', () => {
  for (const platform of ALL_PLATFORMS) {
    for (const reason of ALL_REASONS) {
      it(`renders ${reason} on ${platform} with platform-safe actions and host check`, async () => {
        const en = getMessages('en');
        const onClose = jest.fn();
        const onOpenBillingUrl = jest.fn();

        const screen = await renderWithTheme(
          <AssistantLiveBlockedSheet
            scopeKey="u1:ws1"
            visible
            eligibility={makeBlocked(reason)}
            platform={platform}
            now={new Date(2026, 10, 20, 9, 0)}
            billingUrl="https://pay.tuturuuu.com/ws-1/billing"
            onOpenBillingUrl={onOpenBillingUrl}
            onClose={onClose}
          />
        );

        expect(screen.getByTestId(`live-blocked-${reason}`)).toBeTruthy();
        expect(screen.getByTestId('live-blocked-billed-to')).toBeTruthy();

        const isBilling =
          reason === 'plan_required' || reason === 'credits_exhausted';

        if (isBilling && platform === 'android') {
          expect(
            screen.getByTestId('live-blocked-billing-host').props.children
          ).toBe('pay.tuturuuu.com');
          expect(screen.getByTestId('live-blocked-not-now')).toBeTruthy();
          await fireEvent.press(
            screen.getByTestId('live-blocked-open-billing')
          );
          expect(onClose).toHaveBeenCalledTimes(1);
          expect(onOpenBillingUrl).toHaveBeenCalledWith(
            'https://pay.tuturuuu.com/ws-1/billing'
          );
          return;
        }

        expect(screen.queryByTestId('live-blocked-open-billing')).toBeNull();
        expect(screen.queryByTestId('live-blocked-billing-host')).toBeNull();
        expect(
          screen.queryByText(en.assistantLiveBlockedManageOnWeb)
        ).toBeNull();

        await fireEvent.press(screen.getByTestId('live-blocked-got-it'));
        expect(onClose).toHaveBeenCalledTimes(1);
        expect(onOpenBillingUrl).not.toHaveBeenCalled();
      });
    }
  }

  it('refuses http, localhost, and private-network billing URLs on Android', async () => {
    const en = getMessages('en');
    const unsafeUrls = [
      'http://pay.tuturuuu.com/ws-1/billing',
      'https://127.0.0.1/ws-1/billing',
      'https://192.168.1.10/ws-1/billing',
      'https://[::1]/ws-1/billing',
      'https://billing.local/ws-1/billing',
      'javascript:alert(1)',
    ];

    for (const url of unsafeUrls) {
      const onOpenBillingUrl = jest.fn();
      const screen = await renderWithTheme(
        <AssistantLiveBlockedSheet
          scopeKey="u1:ws1"
          visible
          eligibility={makeBlocked('plan_required')}
          platform="android"
          billingUrl={url}
          onOpenBillingUrl={onOpenBillingUrl}
          onClose={jest.fn()}
        />
      );

      expect(screen.queryByTestId('live-blocked-open-billing')).toBeNull();
      expect(screen.queryByTestId('live-blocked-billing-host')).toBeNull();
      expect(screen.getByText(en.assistantLiveBlockedManageOnWeb)).toBeTruthy();
      expect(onOpenBillingUrl).not.toHaveBeenCalled();
      await screen.unmount();
    }
  });

  it('renders Vietnamese blocked copy on iOS without purchase steering', async () => {
    const vi = getMessages('vi');
    const screen = await renderWithTheme(
      <AssistantLiveBlockedSheet
        scopeKey="u1:ws1"
        visible
        eligibility={makeBlocked('credits_exhausted')}
        platform="ios"
        locale="vi"
        onClose={jest.fn()}
      />
    );

    expect(
      screen.getByText(vi.assistantLiveBlockedIosCreditsTitle)
    ).toBeTruthy();
    expect(screen.queryByText(vi.assistantLiveBlockedManageOnWeb)).toBeNull();
    expect(screen.queryByTestId('live-blocked-open-billing')).toBeNull();
  });

  it('closes when scopeKey changes while visible', async () => {
    const onClose = jest.fn();
    const screen = await renderWithTheme(
      <AssistantLiveBlockedSheet
        scopeKey="u1:ws1"
        visible
        eligibility={makeBlocked('paused')}
        onClose={onClose}
      />
    );
    expect(onClose).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveBlockedSheet
          scopeKey="u2:ws2"
          visible
          eligibility={makeBlocked('paused')}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('AssistantLiveInfoSheet', () => {
  const LIVE_UI_STATE: AssistantLiveUiState = {
    kind: 'live',
    tone: 'positive',
    workspaceTier: 'PRO',
    activeTier: 'PRO',
    creditSource: 'personal',
    isEligible: true,
    isVisibleLiveSession: true,
  };

  const ALL_TIMINGS: AssistantLiveStartupTimings = {
    total: 250,
    ready: 50,
    socket: 40,
    audio: 80,
    history: 70,
    token: 30,
  };

  it('omits startup diagnostics when timings are empty and never fabricates values', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <AssistantLiveInfoSheet
        scopeKey="u1:ws1"
        visible
        liveUiState={LIVE_UI_STATE}
        startupTimings={{}}
        onClose={jest.fn()}
      />
    );

    expect(
      screen.queryByTestId('assistant-live-startup-diagnostics')
    ).toBeNull();
    expect(screen.queryByText(en.assistantLiveStartupTitle)).toBeNull();
  });

  it('renders startup phases in fixed order, keeps overlapping total, and omits missing phases', async () => {
    const en = getMessages('en');
    const screen = await renderWithTheme(
      <AssistantLiveInfoSheet
        scopeKey="u1:ws1"
        visible
        liveUiState={LIVE_UI_STATE}
        startupTimings={ALL_TIMINGS}
        onClose={jest.fn()}
      />
    );

    const diagnostics = screen.getByTestId(
      'assistant-live-startup-diagnostics'
    );
    expect(within(diagnostics).getByText('250 ms')).toBeTruthy();
    expect(within(diagnostics).queryByText('340 ms')).toBeNull();
    expect(screen.getByTestId('live-startup-token')).toBeTruthy();
    expect(screen.getByTestId('live-startup-total')).toBeTruthy();

    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveInfoSheet
          scopeKey="u1:ws1"
          visible
          liveUiState={LIVE_UI_STATE}
          startupTimings={{ token: 0, total: 10 }}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    expect(screen.getByText('0 ms')).toBeTruthy();
    expect(screen.getByText('10 ms')).toBeTruthy();
    expect(screen.queryByText(en.assistantLiveStartupAudio)).toBeNull();
    expect(screen.queryByText(en.assistantLiveStartupReady)).toBeNull();
  });

  it('localizes startup diagnostics in Vietnamese', async () => {
    const vi = getMessages('vi');
    const screen = await renderWithTheme(
      <AssistantLiveInfoSheet
        scopeKey="u1:ws1"
        visible
        liveUiState={LIVE_UI_STATE}
        startupTimings={ALL_TIMINGS}
        locale="vi"
        onClose={jest.fn()}
      />
    );

    expect(screen.getByText(vi.assistantLiveStartupTitle)).toBeTruthy();
    expect(screen.getByText(vi.assistantLiveStartupTotal)).toBeTruthy();
  });

  it('locks duplicate primary action presses and ignores late errors after scopeKey changes', async () => {
    const deferred = createDeferred<void>();
    const onPrimaryAction = jest.fn(() => deferred.promise);

    const screen = await renderWithTheme(
      <AssistantLiveInfoSheet
        scopeKey="u1:ws1"
        visible
        liveUiState={LIVE_UI_STATE}
        onPrimaryAction={onPrimaryAction}
        onClose={jest.fn()}
      />
    );

    await fireEvent.press(screen.getByTestId('assistant-live-info-primary'));
    await fireEvent.press(screen.getByTestId('assistant-live-info-primary'));
    expect(onPrimaryAction).toHaveBeenCalledTimes(1);

    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveInfoSheet
          scopeKey="u1:ws2"
          visible
          liveUiState={LIVE_UI_STATE}
          onPrimaryAction={onPrimaryAction}
          onClose={jest.fn()}
        />
      </ThemeProvider>
    );

    await act(async () => {
      deferred.reject(new Error('late error'));
      await Promise.resolve();
    });

    expect(screen.queryByTestId('assistant-live-info-error')).toBeNull();
  });

  it('closes when scopeKey changes while visible', async () => {
    const onClose = jest.fn();
    const screen = await renderWithTheme(
      <AssistantLiveInfoSheet
        scopeKey="u1:ws1"
        visible
        liveUiState={LIVE_UI_STATE}
        onClose={onClose}
      />
    );
    expect(onClose).not.toHaveBeenCalled();

    await screen.rerender(
      <ThemeProvider>
        <AssistantLiveInfoSheet
          scopeKey="u2:ws2"
          visible
          liveUiState={LIVE_UI_STATE}
          onClose={onClose}
        />
      </ThemeProvider>
    );
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
