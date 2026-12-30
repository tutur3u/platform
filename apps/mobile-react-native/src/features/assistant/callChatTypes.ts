import type {
  AssistantLiveConnectionStatus,
  AssistantLiveEligibility,
  AssistantLivePermissionState,
  AssistantLivePlatform,
  AssistantLiveScreenShareError,
  AssistantLiveUiKind,
  AssistantLiveUiState,
  AssistantLiveUiTone,
} from './callTypes';
import type { SafeToolLink } from './toolUrl';

export type {
  AssistantLiveConnectionStatus,
  AssistantLiveEligibility,
  AssistantLivePermissionState,
  AssistantLivePlatform,
  AssistantLiveScreenShareError,
  AssistantLiveUiKind,
  AssistantLiveUiState,
  AssistantLiveUiTone,
  SafeToolLink,
};

/**
 * Plain-data message part projected into the Live transcript section.
 * Matches Flutter `AssistantMessagePart` and `mira-chat` `AssistantRichMessagePart`;
 * `type` stays open so unknown part kinds degrade safely to plain text.
 */
export interface AssistantLiveTranscriptPart {
  readonly type: string;
  readonly text?: string | null;
  readonly toolName?: string | null;
  readonly toolCallId?: string | null;
  readonly state?: string | null;
  readonly input?: unknown;
  readonly output?: unknown;
  readonly sourceId?: string | null;
  readonly url?: string | null;
  readonly title?: string | null;
}

/** Read-only attachment summary attached to a history message in the Live transcript. */
export interface AssistantLiveTranscriptAttachment {
  readonly id: string;
  readonly name: string;
  readonly status?: string | null;
}

/** History message matching Flutter `AssistantMessage` projected into Live transcript. */
export interface AssistantLiveHistoryMessage {
  readonly id: string;
  readonly liveTurnId?: string | null;
  readonly role: 'user' | 'assistant';
  readonly text?: string | null;
  readonly parts?: readonly AssistantLiveTranscriptPart[];
  readonly attachments?: readonly AssistantLiveTranscriptAttachment[];
  readonly createdAtMs?: number | null;
  readonly createdAtLabel?: string | null;
  readonly scopeKey?: string | null;
  readonly conversationId?: string | null;
}

/** Completed in-memory Live turn matching Flutter `AssistantLiveTurnSnapshot`. */
export interface AssistantLiveCompletedTurn {
  readonly id: string;
  readonly userText?: string | null;
  readonly userTranscript?: string | null;
  readonly assistantText?: string | null;
  readonly assistantTranscript?: string | null;
  readonly parts?: readonly AssistantLiveTranscriptPart[];
  readonly createdAtMs?: number | null;
  readonly createdAtLabel?: string | null;
  readonly scopeKey?: string | null;
  readonly conversationId?: string | null;
  readonly callId?: string | null;
}

/** Normalized merged entry displayed by `AssistantLiveTranscriptSection`. */
export interface AssistantLiveTranscriptEntry {
  readonly key: string;
  readonly id: string;
  readonly liveTurnId: string | null;
  readonly role: 'user' | 'assistant';
  readonly text: string;
  readonly transcript: string;
  readonly parts: readonly AssistantLiveTranscriptPart[];
  readonly attachments: readonly AssistantLiveTranscriptAttachment[];
  readonly createdAtMs: number;
  readonly createdAtLabel: string | null;
  readonly isDraft: boolean;
}

/**
 * Read-only Live call snapshot owned by the single `useLiveCallMediaLifecycle`
 * controller and passed down to chat-surface Live views as props.
 */
export interface AssistantLiveSurfaceState {
  readonly status: AssistantLiveConnectionStatus;
  readonly hasEnded?: boolean;
  readonly isMicrophoneActive: boolean;
  readonly isCameraActive: boolean;
  readonly isScreenSharing: boolean;
  readonly isScreenSharingPending?: boolean;
  readonly screenSharingSupported?: boolean;
  readonly screenShareRequiresMicrophone?: boolean;
  readonly screenSharingError?: AssistantLiveScreenShareError | null;
  readonly isAssistantSpeaking?: boolean;
  readonly microphonePermission?: AssistantLivePermissionState;
  readonly cameraPermission?: AssistantLivePermissionState;
  readonly goAwayTimeLeft?: string | null;
  readonly error?: string | null;
}

/** Explicit permission flags checked on every render by Live chat surfaces. */
export interface AssistantLivePermissions {
  readonly canUseLive?: boolean;
  readonly canToggleMicrophone?: boolean;
  readonly canToggleCamera?: boolean;
  readonly canShareScreen?: boolean;
  readonly canTypeMessage?: boolean;
}

/** Callback invoked only after user tap and host confirmation for a verified HTTPS link. */
export type AssistantLiveOpenUrlHandler = (
  url: string,
  host: string
) => void | Promise<void>;
