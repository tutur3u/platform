import { getMessages } from '../../l10n';
import {
  buildAssistantLiveBillingUrl,
  buildLiveCaptions,
  deriveLiveCallPhase,
  deriveLiveUiState,
  formatLiveCallDuration,
  isAppleStorePlatform,
  isLiveFailureRetryable,
  needsLiveSettings,
  resolveLiveBlockedCopy,
  resolveLiveErrorMessage,
  resolveLiveUiDetailLabel,
  resolveLiveUiStatusLabel,
} from './callTypes';

describe('callTypes helpers', () => {
  it('maps connection status and awaitingStart to the Flutter call phases', () => {
    expect(deriveLiveCallPhase('disconnected', true)).toBe('connecting');
    expect(deriveLiveCallPhase('error', true)).toBe('connecting');
    expect(deriveLiveCallPhase('preparing', false)).toBe('connecting');
    expect(deriveLiveCallPhase('connecting', false)).toBe('connecting');
    expect(deriveLiveCallPhase('connected', false)).toBe('connected');
    expect(deriveLiveCallPhase('reconnecting', false)).toBe('reconnecting');
    expect(deriveLiveCallPhase('error', false)).toBe('failed');
    expect(deriveLiveCallPhase('disconnected', false)).toBe('ended');
  });

  it('formats elapsed call durations as mm:ss and h:mm:ss', () => {
    expect(formatLiveCallDuration(-5000)).toBe('00:00');
    expect(formatLiveCallDuration(0)).toBe('00:00');
    expect(formatLiveCallDuration(59_000)).toBe('00:59');
    expect(formatLiveCallDuration(60_000)).toBe('01:00');
    expect(formatLiveCallDuration(192_000)).toBe('03:12');
    expect(formatLiveCallDuration(3_660_000)).toBe('1:01:00');
  });

  it('classifies retryable and settings-requiring failure tokens and never leaks raw server errors', () => {
    const en = getMessages('en');
    expect(needsLiveSettings('live_microphone_permission')).toBe(true);
    expect(needsLiveSettings('live_camera_permission')).toBe(true);
    expect(needsLiveSettings('live_server')).toBe(false);

    expect(isLiveFailureRetryable('live_paused')).toBe(false);
    expect(isLiveFailureRetryable('live_credits')).toBe(false);
    expect(isLiveFailureRetryable('live_microphone_permission')).toBe(false);
    expect(isLiveFailureRetryable('live_offline')).toBe(true);
    expect(isLiveFailureRetryable('live_timeout')).toBe(true);

    expect(resolveLiveErrorMessage('live_credits', 'en', 'ios')).toBe(
      en.assistantLiveFailureCreditsNoTopUp
    );
    expect(resolveLiveErrorMessage('live_credits', 'en', 'android')).toBe(
      en.assistantLiveFailureCredits
    );
    expect(
      resolveLiveErrorMessage(
        'Raw internal SQL/socket stack trace',
        'en',
        'ios'
      )
    ).toBe(en.assistantLiveDescriptionError);
  });

  it('resolves Apple store vs Android blocked copy and builds safe HTTPS billing URLs', () => {
    const en = getMessages('en');
    expect(isAppleStorePlatform('ios')).toBe(true);
    expect(isAppleStorePlatform('macos')).toBe(true);
    expect(isAppleStorePlatform('android')).toBe(false);

    const planEligibility = {
      eligible: false,
      reason: 'plan_required' as const,
      plans: ['PLUS', 'PRO', 'ENTERPRISE'],
      billingName: 'Linh personal',
      billingPersonal: true,
    };

    const iosCopy = resolveLiveBlockedCopy(planEligibility, 'en', {
      platform: 'ios',
    });
    expect(iosCopy.title).toBe(en.assistantLiveBlockedIosPlanTitle);
    expect(iosCopy.body).toBe(en.assistantLiveBlockedIosPlanBody);
    expect(iosCopy.billedTo).toContain('Linh personal');

    const androidCopy = resolveLiveBlockedCopy(planEligibility, 'en', {
      platform: 'android',
    });
    expect(androidCopy.title).toBe(en.assistantLiveBlockedPlanTitle);
    expect(androidCopy.body).toContain('Plus, Pro, Enterprise');

    const billing = buildAssistantLiveBillingUrl('ws 1');
    expect(billing).toEqual({
      href: 'https://pay.tuturuuu.com/ws%201/billing',
      host: 'pay.tuturuuu.com',
    });
    expect(buildAssistantLiveBillingUrl('   ')).toBeNull();
  });

  it('derives UI state and labels for permission denied, error, and live access', () => {
    const en = getMessages('en');
    const denied = deriveLiveUiState({
      status: 'connected',
      microphonePermission: 'denied',
      cameraPermission: 'granted',
      workspaceTier: 'pro',
      activeTier: 'pro',
      creditSource: 'personal',
      isEligible: true,
      isVisibleLiveSession: true,
    });
    expect(denied.kind).toBe('permissionDenied');
    expect(denied.tone).toBe('warning');
    expect(resolveLiveUiStatusLabel(denied.kind, 'en')).toBe(
      en.assistantLiveStatusError
    );
    expect(resolveLiveUiDetailLabel(denied, false, 'en', 'android')).toBe(
      en.assistantLivePermissionDenied
    );
  });

  it('extracts newest-last captions from recent turns and active drafts', () => {
    const captions = buildLiveCaptions({
      completedTurns: [
        { id: 't1', userText: 'Turn 1', assistantText: 'Reply 1' },
        { id: 't2', userTranscript: 'Turn 2', assistantTranscript: 'Reply 2' },
        { id: 't3', userText: 'Turn 3', assistantText: 'Reply 3' },
        { id: 't4', userText: 'Turn 4', assistantText: 'Reply 4' },
      ],
      userDraft: 'Speaking now',
      assistantDraft: 'Answering now',
      maxTurns: 2,
    });

    expect(captions).toEqual([
      { fromAssistant: false, text: 'Turn 3' },
      { fromAssistant: true, text: 'Reply 3' },
      { fromAssistant: false, text: 'Turn 4' },
      { fromAssistant: true, text: 'Reply 4' },
      { fromAssistant: false, text: 'Speaking now' },
      { fromAssistant: true, text: 'Answering now' },
    ]);
  });
});
