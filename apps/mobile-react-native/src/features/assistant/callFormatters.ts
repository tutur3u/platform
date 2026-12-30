import { Platform } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type {
  AssistantLiveBlockReason,
  AssistantLiveCallPhase,
  AssistantLiveCaption,
  AssistantLiveConnectionStatus,
  AssistantLiveCreditSource,
  AssistantLiveEligibility,
  AssistantLivePermissionState,
  AssistantLivePlatform,
  AssistantLiveTurnSummary,
  AssistantLiveUiKind,
  AssistantLiveUiState,
  AssistantLiveUiTone,
  ResolvedLiveBlockedCopy,
} from './callTypes';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';

export function resolveCurrentLivePlatform(): AssistantLivePlatform {
  if (Platform.OS === 'ios') return 'ios';
  if (Platform.OS === 'macos') return 'macos';
  if (Platform.OS === 'android') return 'android';
  return 'web';
}

export function isAppleStorePlatform(
  platform: AssistantLivePlatform = resolveCurrentLivePlatform()
): boolean {
  return platform === 'ios' || platform === 'macos';
}

export function deriveLiveCallPhase(
  status: AssistantLiveConnectionStatus,
  awaitingStart = false
): AssistantLiveCallPhase {
  if (awaitingStart && (status === 'disconnected' || status === 'error')) {
    return 'connecting';
  }
  switch (status) {
    case 'preparing':
    case 'connecting':
      return 'connecting';
    case 'connected':
      return 'connected';
    case 'reconnecting':
      return 'reconnecting';
    case 'error':
      return 'failed';
    case 'disconnected':
      return 'ended';
  }
}

export function isLiveCallPhaseActive(phase: AssistantLiveCallPhase): boolean {
  return (
    phase === 'connecting' || phase === 'connected' || phase === 'reconnecting'
  );
}

export function formatLiveCallDuration(elapsedMs: number): string {
  const safeMs =
    typeof elapsedMs === 'number' && Number.isFinite(elapsedMs) && elapsedMs > 0
      ? elapsedMs
      : 0;
  const totalSeconds = Math.floor(safeMs / 1000);
  const hours = Math.floor(totalSeconds / 3600);
  const minutes = String(Math.floor((totalSeconds % 3600) / 60)).padStart(
    2,
    '0'
  );
  const seconds = String(totalSeconds % 60).padStart(2, '0');
  return hours > 0 ? `${hours}:${minutes}:${seconds}` : `${minutes}:${seconds}`;
}

export function isLiveFailureRetryable(
  token: string | null | undefined
): boolean {
  switch (token) {
    case 'live_paused':
    case 'live_daily_limit':
    case 'live_credits':
    case 'live_not_allowed':
    case 'live_signed_out':
    case 'live_microphone_permission':
    case 'live_camera_permission':
    case 'live_no_workspace':
      return false;
    default:
      return true;
  }
}

export function needsLiveSettings(token: string | null | undefined): boolean {
  return (
    token === 'live_microphone_permission' || token === 'live_camera_permission'
  );
}

/**
 * Resolves a bounded failure token to localized copy. Raw server or exception
 * strings never reach the UI and fall back to `assistantLiveDescriptionError`.
 */
export function resolveLiveErrorMessage(
  error: string | null | undefined,
  locale: Locale = 'en',
  platform: AssistantLivePlatform = resolveCurrentLivePlatform()
): string {
  const m = getMessages(locale);
  switch (error) {
    case 'microphone_unavailable':
      return m.assistantMicrophoneUnavailable;
    case 'live_audio_unavailable':
      return m.assistantAudioUnavailable;
    case 'live_reconnect_exhausted':
      return m.assistantLiveReconnectExhausted;
    case 'live_paused':
      return m.assistantLiveFailurePaused;
    case 'live_daily_limit':
      return m.assistantLiveFailureDailyLimit;
    case 'live_busy':
      return m.assistantLiveFailureBusy;
    case 'live_credits':
      return isAppleStorePlatform(platform)
        ? m.assistantLiveFailureCreditsNoTopUp
        : m.assistantLiveFailureCredits;
    case 'live_not_allowed':
      return m.assistantLiveFailureNotAllowed;
    case 'live_signed_out':
      return m.assistantLiveFailureSignedOut;
    case 'live_offline':
      return m.assistantLiveFailureOffline;
    case 'live_timeout':
      return m.assistantLiveFailureTimeout;
    case 'live_server':
      return m.assistantLiveFailureServer;
    case 'live_dropped':
      return m.assistantLiveFailureDropped;
    case 'live_microphone_permission':
      return m.assistantLiveFailureMicrophone;
    case 'live_camera_permission':
      return m.assistantLiveFailureCamera;
    case 'live_no_workspace':
      return m.assistantLiveFailureNoWorkspace;
    case 'live_connect_failed':
      return m.assistantLiveFailureUnknown;
    default:
      return m.assistantLiveDescriptionError;
  }
}

export function normalizeLiveWorkspaceTier(
  tier: string | null | undefined
): string {
  const normalized = (tier ?? '').trim().toUpperCase();
  return normalized.length > 0 ? normalized : 'FREE';
}

export function deriveLiveUiState(input: {
  readonly status: AssistantLiveConnectionStatus;
  readonly microphonePermission: AssistantLivePermissionState;
  readonly cameraPermission: AssistantLivePermissionState;
  readonly workspaceTier: string;
  readonly activeTier: string;
  readonly creditSource: AssistantLiveCreditSource;
  readonly isEligible: boolean;
  readonly isVisibleLiveSession: boolean;
  readonly error?: string | null;
  readonly showBlockedReason?: boolean;
}): AssistantLiveUiState {
  const showBlockedReason = Boolean(input.showBlockedReason);

  if (
    input.microphonePermission === 'denied' ||
    input.cameraPermission === 'denied'
  ) {
    return {
      kind: 'permissionDenied',
      tone: 'warning',
      workspaceTier: input.workspaceTier,
      activeTier: input.activeTier,
      creditSource: input.creditSource,
      isEligible: input.isEligible,
      isVisibleLiveSession: input.isVisibleLiveSession,
      showBlockedReason,
    };
  }

  if (input.status === 'error') {
    return {
      kind: 'error',
      tone: 'error',
      workspaceTier: input.workspaceTier,
      activeTier: input.activeTier,
      creditSource: input.creditSource,
      isEligible: input.isEligible,
      isVisibleLiveSession: input.isVisibleLiveSession,
      error: input.error,
      showBlockedReason,
    };
  }

  const kind: AssistantLiveUiKind = (() => {
    switch (input.status) {
      case 'preparing':
        return 'preparing';
      case 'connecting':
        return 'connecting';
      case 'connected':
        return 'live';
      case 'reconnecting':
        return 'reconnecting';
      case 'disconnected':
        return input.isEligible ? 'available' : 'unavailable';
    }
  })();

  const tone: AssistantLiveUiTone =
    kind === 'available' || kind === 'live'
      ? 'positive'
      : kind === 'unavailable'
        ? 'neutral'
        : 'warning';

  return {
    kind,
    tone,
    workspaceTier: input.workspaceTier,
    activeTier: input.activeTier,
    creditSource: input.creditSource,
    isEligible: input.isEligible,
    isVisibleLiveSession: input.isVisibleLiveSession,
    error: input.error,
    showBlockedReason,
  };
}

export function resolveLiveUiStatusLabel(
  kind: AssistantLiveUiKind,
  locale: Locale = 'en'
): string {
  const m = getMessages(locale);
  switch (kind) {
    case 'available':
      return m.assistantLiveStatusAvailable;
    case 'unavailable':
      return m.assistantLiveStatusUnavailable;
    case 'preparing':
      return m.assistantLiveStatusPreparing;
    case 'connecting':
      return m.assistantLiveStatusConnecting;
    case 'live':
      return m.assistantLiveStatusReady;
    case 'reconnecting':
      return m.assistantLiveStatusReconnecting;
    case 'permissionDenied':
    case 'error':
      return m.assistantLiveStatusError;
  }
}

export function resolveLiveUiDetailLabel(
  liveUiState: AssistantLiveUiState,
  isMicrophoneActive: boolean,
  locale: Locale = 'en',
  platform: AssistantLivePlatform = resolveCurrentLivePlatform()
): string {
  const m = getMessages(locale);

  if (
    (liveUiState.kind === 'error' || liveUiState.kind === 'reconnecting') &&
    liveUiState.error &&
    liveUiState.error.length > 0
  ) {
    return resolveLiveErrorMessage(liveUiState.error, locale, platform);
  }
  if (liveUiState.kind === 'permissionDenied') {
    return m.assistantLivePermissionDenied;
  }
  if (liveUiState.kind === 'preparing')
    return m.assistantLiveDescriptionPreparing;
  if (liveUiState.kind === 'connecting')
    return m.assistantLiveDescriptionConnecting;
  if (liveUiState.kind === 'live') {
    return isMicrophoneActive
      ? m.assistantLiveDescriptionListening
      : m.assistantLiveDescriptionReady;
  }
  if (liveUiState.kind === 'reconnecting') {
    return m.assistantLiveDescriptionReconnecting;
  }
  if (liveUiState.kind === 'unavailable' && liveUiState.showBlockedReason) {
    return m.assistantLiveTierRequired;
  }

  const workspaceTier = normalizeLiveWorkspaceTier(liveUiState.workspaceTier);
  const activeTier = normalizeLiveWorkspaceTier(liveUiState.activeTier);
  const workspaceLabel = formatMessage(
    m.assistantLiveWorkspaceTierLabel,
    { tier: workspaceTier },
    locale
  );
  const sourceLabel =
    liveUiState.creditSource === 'personal'
      ? formatMessage(
          m.assistantLiveAccessUsingPersonal,
          { tier: activeTier },
          locale
        )
      : formatMessage(
          m.assistantLiveAccessUsingWorkspace,
          { tier: activeTier },
          locale
        );

  return formatMessage(
    m.assistantLiveAccessSummary,
    { workspace: workspaceLabel, source: sourceLabel },
    locale
  );
}

export function isLiveEligibilityBlocked(
  eligibility: AssistantLiveEligibility | null | undefined
): eligibility is AssistantLiveEligibility {
  return Boolean(eligibility && !eligibility.eligible && eligibility.reason);
}

function formatPlanName(tier: string): string {
  switch (tier.trim().toUpperCase()) {
    case 'PLUS':
      return 'Plus';
    case 'PRO':
      return 'Pro';
    case 'MAX':
      return 'Max';
    case 'ULTRA':
      return 'Ultra';
    case 'ENTERPRISE':
      return 'Enterprise';
    default:
      return tier;
  }
}

function formatDecimalInteger(value: number, locale: Locale): string {
  const safe = Number.isFinite(value) ? Math.trunc(value) : 0;
  try {
    return new Intl.NumberFormat(locale).format(safe);
  } catch {
    return String(safe);
  }
}

function parseDateValue(value: Date | string | null | undefined): Date | null {
  if (!value) return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

function formatResetPart(
  date: Date,
  locale: Locale,
  kind: 'date' | 'time'
): string {
  try {
    return new Intl.DateTimeFormat(
      locale,
      kind === 'time'
        ? { hour: 'numeric', minute: '2-digit' }
        : { month: 'short', day: 'numeric' }
    ).format(date);
  } catch {
    return kind === 'time'
      ? `${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`
      : `${date.getMonth() + 1}/${date.getDate()}`;
  }
}

export function resolveLiveBlockedCopy(
  eligibility: AssistantLiveEligibility,
  locale: Locale = 'en',
  options: {
    readonly platform?: AssistantLivePlatform;
    readonly now?: Date;
  } = {}
): ResolvedLiveBlockedCopy {
  const m = getMessages(locale);
  const platform = options.platform ?? resolveCurrentLivePlatform();
  const apple = isAppleStorePlatform(platform);
  const reason: AssistantLiveBlockReason = eligibility.reason ?? 'paused';
  const plans =
    eligibility.plans && eligibility.plans.length > 0
      ? eligibility.plans
      : ['PLUS', 'PRO', 'ENTERPRISE'];

  const shortReason =
    reason === 'plan_required'
      ? apple
        ? m.assistantLiveBlockedIosPlanShort
        : m.assistantLiveBlockedPlanShort
      : reason === 'credits_exhausted'
        ? m.assistantLiveBlockedCreditsShort
        : reason === 'limit_reached'
          ? m.assistantLiveBlockedLimitShort
          : reason === 'role_not_allowed'
            ? m.assistantLiveBlockedRoleShort
            : m.assistantLiveBlockedPausedShort;

  const title =
    reason === 'plan_required'
      ? apple
        ? m.assistantLiveBlockedIosPlanTitle
        : m.assistantLiveBlockedPlanTitle
      : reason === 'credits_exhausted'
        ? apple
          ? m.assistantLiveBlockedIosCreditsTitle
          : m.assistantLiveBlockedCreditsTitle
        : reason === 'limit_reached'
          ? m.assistantLiveBlockedLimitTitle
          : reason === 'role_not_allowed'
            ? m.assistantLiveBlockedRoleTitle
            : m.assistantLiveBlockedPausedTitle;

  const body = (() => {
    switch (reason) {
      case 'plan_required':
        return apple
          ? m.assistantLiveBlockedIosPlanBody
          : formatMessage(
              m.assistantLiveBlockedPlanBody,
              { plans: plans.map(formatPlanName).join(', ') },
              locale
            );
      case 'credits_exhausted':
        return formatMessage(
          m.assistantLiveBlockedCreditsBody,
          {
            balance: formatDecimalInteger(eligibility.balance ?? 0, locale),
            minimum: formatDecimalInteger(
              eligibility.minimumCredits ?? 500,
              locale
            ),
          },
          locale
        );
      case 'limit_reached': {
        const reset = parseDateValue(eligibility.resetAt);
        if (!reset) return m.assistantLiveBlockedLimitBodyLater;
        const today = options.now ?? new Date();
        const sameDay =
          reset.getFullYear() === today.getFullYear() &&
          reset.getMonth() === today.getMonth() &&
          reset.getDate() === today.getDate();
        const time = formatResetPart(reset, locale, 'time');
        return sameDay
          ? formatMessage(
              m.assistantLiveBlockedLimitBodyToday,
              { time },
              locale
            )
          : formatMessage(
              m.assistantLiveBlockedLimitBodyOn,
              { date: formatResetPart(reset, locale, 'date'), time },
              locale
            );
      }
      case 'role_not_allowed':
        return m.assistantLiveBlockedRoleBody;
      case 'paused':
        return m.assistantLiveBlockedPausedBody;
    }
  })();

  const trimmedBillingName = eligibility.billingName?.trim() ?? '';
  const billedTo =
    trimmedBillingName.length > 0
      ? formatMessage(
          m.assistantLiveBlockedBilledTo,
          { workspace: trimmedBillingName },
          locale
        )
      : eligibility.billingPersonal
        ? formatMessage(
            m.assistantLiveBlockedBilledTo,
            { workspace: m.assistantLiveBlockedPersonalWorkspace },
            locale
          )
        : null;

  return {
    title,
    body,
    shortReason,
    billedTo,
    isBillingReason:
      reason === 'plan_required' || reason === 'credits_exhausted',
  };
}

export function buildAssistantLiveBillingUrl(
  wsId: string | null | undefined
): SafeToolLink | null {
  const trimmed = wsId?.trim() ?? '';
  if (trimmed.length === 0) return null;
  return resolveSafeToolUrl(
    `https://pay.tuturuuu.com/${encodeURIComponent(trimmed)}/billing`
  );
}

export function buildLiveCaptions(input: {
  readonly completedTurns?: readonly AssistantLiveTurnSummary[];
  readonly userDraft?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantDraft?: string | null;
  readonly assistantTranscript?: string | null;
  readonly maxTurns?: number;
}): readonly AssistantLiveCaption[] {
  const lines: AssistantLiveCaption[] = [];
  const maxTurns = input.maxTurns ?? 3;
  const push = (raw: string | null | undefined, fromAssistant: boolean) => {
    const trimmed = (raw ?? '').trim();
    if (trimmed.length > 0) lines.push({ fromAssistant, text: trimmed });
  };

  const turns = input.completedTurns ?? [];
  const start = turns.length > maxTurns ? turns.length - maxTurns : 0;
  for (let i = start; i < turns.length; i += 1) {
    const turn = turns[i];
    if (!turn) continue;
    push(turn.userText?.trim() ? turn.userText : turn.userTranscript, false);
    push(
      turn.assistantText?.trim()
        ? turn.assistantText
        : turn.assistantTranscript,
      true
    );
  }
  push(input.userDraft?.trim() ? input.userDraft : input.userTranscript, false);
  push(
    input.assistantDraft?.trim()
      ? input.assistantDraft
      : input.assistantTranscript,
    true
  );
  return lines;
}
