import type { SafeToolLink } from './toolUrl';
import type {
  AssistantAttachmentItem,
  AssistantMessageItem,
  AssistantMessageRole,
  AssistantMessageStatus,
  AssistantModelOption,
  AssistantStarterPrompt,
  AssistantToolStep,
  AssistantToolStepStatus,
  MiraReportReason,
} from './types';

export type {
  AssistantAttachmentItem,
  AssistantMessageItem,
  AssistantMessageRole,
  AssistantMessageStatus,
  AssistantModelOption,
  AssistantStarterPrompt,
  AssistantToolStep,
  AssistantToolStepStatus,
  MiraReportReason,
  SafeToolLink,
};

/** Exact Flutter `AssistantAttachmentUploadState` values. */
export type AssistantAttachmentUploadState =
  | 'pending'
  | 'uploading'
  | 'uploaded'
  | 'error';

/**
 * Exact Flutter `AssistantAttachmentFailure` values (excluding `consentRequired`,
 * which belongs to the out-of-scope consent flow).
 */
export type AssistantAttachmentFailureKind =
  | 'tooLarge'
  | 'unsupported'
  | 'forbidden'
  | 'network'
  | 'server'
  | 'newChatRequired';

/**
 * Rich attachment model matching Flutter `AssistantAttachment` (`assistant_models.dart`),
 * plus optional `detectedType` when the host inspects magic bytes before display.
 */
export interface AssistantChatAttachment {
  readonly id: string;
  readonly name: string;
  readonly size: number;
  /** MIME type declared by the sender or picker; never trusted alone. */
  readonly type: string;
  /** Optional MIME type sniffed from actual file bytes by the caller. */
  readonly detectedType?: string | null;
  readonly localPath?: string | null;
  readonly previewUrl?: string | null;
  readonly storagePath?: string | null;
  readonly signedUrl?: string | null;
  readonly uploadState: AssistantAttachmentUploadState;
  /** Fraction in [0, 1] while uploading, or null while preparing. */
  readonly uploadProgress?: number | null;
  readonly failure?: AssistantAttachmentFailureKind | null;
}

export type AssistantAttachmentCategory =
  | 'image'
  | 'video'
  | 'audio'
  | 'document'
  | 'file';

export interface InspectedAssistantAttachment {
  readonly id: string;
  readonly displayName: string;
  readonly rawName: string;
  readonly sizeBytes: number;
  readonly sizeLabel: string;
  readonly declaredType: string;
  readonly extensionType: string | null;
  readonly detectedType: string | null;
  readonly effectiveType: string;
  readonly typeLabel: string;
  readonly category: AssistantAttachmentCategory;
  readonly typeMismatch: boolean;
  readonly unsafeType: boolean;
  readonly isTooLarge: boolean;
  readonly canPreviewMedia: boolean;
  readonly safeMediaUrl: string | null;
  readonly safeDocumentLink: SafeToolLink | null;
  readonly retryable: boolean;
}

/** Exact Flutter `AssistantVoiceCaptureStatus`. */
export type AssistantVoiceCaptureStatus =
  | 'idle'
  | 'starting'
  | 'recording'
  | 'paused'
  | 'finishing';

/** Exact Flutter `AssistantVoiceCaptureError`. */
export type AssistantVoiceCaptureError = 'permission' | 'recording';

export interface AssistantVoiceCaptureViewState {
  readonly status: AssistantVoiceCaptureStatus;
  readonly seconds: number;
  readonly levels: readonly number[];
  readonly error?: AssistantVoiceCaptureError | null;
}

/** Exact 4 Flutter `AssistantReaction` options. */
export type AssistantReactionKind =
  | 'like'
  | 'love'
  | 'celebrate'
  | 'insightful';

/** Exact Flutter `ChatReactionSummary` shape. */
export interface AssistantReactionSummary {
  readonly emoji: string;
  readonly count: number;
  readonly userIds: readonly string[];
}

/** Exact Flutter `AssistantReactionResult`. */
export type AssistantReactionResult =
  | 'updated'
  | 'unavailable'
  | 'busy'
  | 'refreshRequired'
  | 'unknown'
  | 'stale';

/** Exact Flutter `AssistantMessagePart` shape; `type` stays open so unknown kinds degrade safely. */
export interface AssistantRichMessagePart {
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
  readonly blockId?: string | null;
}

export interface AssistantGeneratedImageItem {
  readonly id: string;
  readonly imageUrl?: string | null;
  readonly storagePath?: string | null;
  readonly alt?: string | null;
}

export interface AssistantChangePreviewField {
  readonly key: string;
  readonly label: string;
  readonly value: string;
}

export type AssistantRenderUiAction =
  | {
      readonly kind: 'submit_form';
      readonly title: string | null;
      readonly values: Readonly<Record<string, unknown>>;
      readonly formattedText: string;
    }
  | {
      readonly kind: 'ui_action';
      /** The words on the button; nothing else is sent in the person's name. */
      readonly label: string;
      readonly formattedText: string;
    }
  | {
      readonly kind: 'log_transaction';
      readonly amount: number;
      readonly walletId: string;
      readonly description: string | null;
      readonly categoryId: string | null;
      readonly previewFields: readonly AssistantChangePreviewField[];
    }
  | {
      readonly kind: 'create_time_tracking_request';
      readonly title: string;
      readonly startTime: string;
      readonly endTime: string;
      readonly description: string | null;
      readonly categoryId: string | null;
      readonly imageLocalPaths: readonly string[];
      readonly previewFields: readonly AssistantChangePreviewField[];
    };

export interface AssistantRenderUiTaskItem {
  readonly id: string;
  readonly name: string;
  readonly listName?: string | null;
  readonly boardName?: string | null;
  readonly endDateLabel?: string | null;
}

export interface AssistantRenderUiTasksInsight {
  readonly overdue: readonly AssistantRenderUiTaskItem[];
  readonly today: readonly AssistantRenderUiTaskItem[];
  readonly upcoming: readonly AssistantRenderUiTaskItem[];
  readonly total: number;
}

export interface AssistantRenderUiTimeStats {
  readonly totalDurationSeconds: number;
  readonly sessionCount: number;
  readonly categoryCount: number;
}

/** Exact Flutter `AssistantNewChatDecision`. */
export type AssistantNewChatDecision = 'inspectHistory' | 'createNew';

/** Exact Flutter `AssistantResetDisposition` + cleanup failure notice. */
export type AssistantNewChatResetOutcome =
  | 'deniedBeforeEffect'
  | 'uncertain'
  | 'committedStale'
  | 'committedCurrent'
  | 'cleanupFailed';

export interface AssistantStreamPieceBase {
  readonly scopeKey: string;
  readonly conversationId: string | null;
  readonly requestId: string;
}

export type AssistantStreamPiece =
  | (AssistantStreamPieceBase & {
      readonly type: 'start';
      readonly messageId?: string | null;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'text-delta';
      readonly id?: string | null;
      readonly delta: string;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'reasoning-delta';
      readonly id?: string | null;
      readonly delta: string;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'source-url';
      readonly sourceId?: string | null;
      readonly url: string;
      readonly title?: string | null;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'tool-input-start';
      readonly toolCallId?: string | null;
      readonly toolName?: string | null;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'tool-input-available';
      readonly toolCallId?: string | null;
      readonly toolName?: string | null;
      readonly input: unknown;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'tool-output-available';
      readonly toolCallId?: string | null;
      readonly toolName?: string | null;
      readonly output: unknown;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'step-start';
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'error';
      readonly errorText?: string | null;
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'abort';
    })
  | (AssistantStreamPieceBase & {
      readonly type: 'done';
    })
  | (AssistantStreamPieceBase & {
      readonly type: string;
      readonly payload?: unknown;
    });

export interface AssistantStreamState {
  readonly scopeKey: string;
  readonly conversationId: string | null;
  readonly requestId: string | null;
  readonly messageId: string | null;
  readonly status: 'idle' | 'streaming' | 'interrupted' | 'done' | 'error';
  readonly parts: readonly AssistantRichMessagePart[];
  readonly errorMessage: string | null;
  readonly interrupted: boolean;
}

export interface AssistantScrollFollowerState {
  readonly following: boolean;
  readonly userScrolling: boolean;
  readonly pointers: number;
  readonly showJumpToNewest: boolean;
}

export interface AssistantChatPermissions {
  readonly canManage: boolean;
  readonly canAttach: boolean;
  readonly canVoice: boolean;
  readonly canReact: boolean;
  readonly canReply: boolean;
  readonly canReport: boolean;
  readonly canStartNewChat: boolean;
  readonly canViewHistory: boolean;
}

export interface AssistantReplyPreviewData {
  readonly id: string;
  readonly senderLabel: string;
  readonly text: string;
}

export interface AssistantRichMessage extends AssistantMessageItem {
  /** Only server-saved messages support persisted reactions and replies. */
  readonly isPersisted?: boolean;
  readonly parts?: readonly AssistantRichMessagePart[];
  readonly richAttachments?: readonly AssistantChatAttachment[];
  readonly reactions?: readonly AssistantReactionSummary[];
  readonly reactionRefreshRequired?: boolean;
  readonly interrupted?: boolean;
  readonly transcript?: string | null;
  readonly receiptStatus?: 'delivered' | 'read' | null;
  readonly replyPreview?: AssistantReplyPreviewData | null;
}

export type AssistantOpenLinkHandler = (
  href: string,
  host: string
) => void | Promise<void>;
