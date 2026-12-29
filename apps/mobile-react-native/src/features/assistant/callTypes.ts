export {
  buildAssistantLiveBillingUrl,
  buildLiveCaptions,
  deriveLiveCallPhase,
  deriveLiveUiState,
  formatLiveCallDuration,
  isAppleStorePlatform,
  isLiveCallPhaseActive,
  isLiveEligibilityBlocked,
  isLiveFailureRetryable,
  needsLiveSettings,
  normalizeLiveWorkspaceTier,
  resolveCurrentLivePlatform,
  resolveLiveBlockedCopy,
  resolveLiveErrorMessage,
  resolveLiveUiDetailLabel,
  resolveLiveUiStatusLabel,
} from './callFormatters';

export type AssistantLiveConnectionStatus =
  | 'disconnected'
  | 'preparing'
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'error';

export type AssistantLivePermissionState = 'unknown' | 'granted' | 'denied';

export type AssistantLiveCallPhase =
  | 'connecting'
  | 'connected'
  | 'reconnecting'
  | 'ended'
  | 'failed';

/**
 * Server Live refusal codes shown by `AssistantLiveBlockedSheet`.
 * `ai_consent_required` is omitted here because consent is handled separately.
 */
export type AssistantLiveBlockReason =
  | 'plan_required'
  | 'credits_exhausted'
  | 'limit_reached'
  | 'role_not_allowed'
  | 'paused';

export type AssistantLiveFailureToken =
  | 'live_paused'
  | 'live_daily_limit'
  | 'live_busy'
  | 'live_credits'
  | 'live_not_allowed'
  | 'live_signed_out'
  | 'live_offline'
  | 'live_timeout'
  | 'live_server'
  | 'live_dropped'
  | 'live_microphone_permission'
  | 'live_camera_permission'
  | 'live_no_workspace'
  | 'live_connect_failed'
  | 'microphone_unavailable'
  | 'live_audio_unavailable'
  | 'live_reconnect_exhausted';

export type AssistantLiveStartupPhase =
  | 'token'
  | 'history'
  | 'audio'
  | 'socket'
  | 'ready'
  | 'total';

export const ASSISTANT_LIVE_STARTUP_PHASES: readonly AssistantLiveStartupPhase[] =
  ['token', 'history', 'audio', 'socket', 'ready', 'total'];

export const ASSISTANT_LIVE_DEFAULT_MODEL_LABEL = 'Gemini 3.8 Live';

export type AssistantLiveStartupTimings = Readonly<
  Partial<Record<AssistantLiveStartupPhase, number>>
>;

export type AssistantLiveCreditSource = 'personal' | 'workspace';

export type AssistantLiveUiKind =
  | 'available'
  | 'unavailable'
  | 'preparing'
  | 'connecting'
  | 'live'
  | 'reconnecting'
  | 'permissionDenied'
  | 'error';

export type AssistantLiveUiTone = 'neutral' | 'positive' | 'warning' | 'error';

export type AssistantLiveScreenShareError =
  | 'microphone_required'
  | 'connection_required'
  | 'capture_unavailable';

export type AssistantLivePlatform = 'ios' | 'macos' | 'android' | 'web';

export interface AssistantLiveEligibility {
  readonly eligible: boolean;
  readonly reason?: AssistantLiveBlockReason | null;
  readonly tier?: string | null;
  readonly billingName?: string | null;
  readonly billingPersonal?: boolean;
  readonly plans?: readonly string[];
  readonly balance?: number | null;
  readonly minimumCredits?: number | null;
  readonly resetAt?: Date | string | null;
}

export interface AssistantLiveUiState {
  readonly kind: AssistantLiveUiKind;
  readonly tone: AssistantLiveUiTone;
  readonly workspaceTier: string;
  readonly activeTier: string;
  readonly creditSource: AssistantLiveCreditSource;
  readonly isEligible: boolean;
  readonly isVisibleLiveSession: boolean;
  readonly error?: string | null;
  readonly showBlockedReason?: boolean;
}

export interface AssistantLiveTurnSummary {
  readonly id: string;
  readonly userText?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantText?: string | null;
  readonly assistantTranscript?: string | null;
}

export interface AssistantLiveCaption {
  readonly fromAssistant: boolean;
  readonly text: string;
}

export interface AssistantLiveInsightCard {
  readonly id: string;
  readonly title: string;
  readonly body: string;
  readonly kind?: string | null;
  readonly url?: string | null;
}

export interface ResolvedLiveBlockedCopy {
  readonly title: string;
  readonly body: string;
  readonly shortReason: string;
  readonly billedTo: string | null;
  readonly isBillingReason: boolean;
}
