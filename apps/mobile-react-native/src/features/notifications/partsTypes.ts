import type { Locale } from '../../l10n';
import type { ScreenStatus } from '../../ui';

export interface NotificationDetailRecord {
  readonly id: string;
  readonly userId: string;
  readonly type: string;
  readonly title: string;
  readonly description?: string | null;
  readonly data?: Readonly<Record<string, unknown>>;
  readonly entityType?: string | null;
  readonly entityId?: string | null;
  readonly workspaceId?: string | null;
  readonly workspaceName?: string | null;
  readonly read: boolean;
  readonly timeLabel: string;
  readonly actionTaken?: 'accepted' | 'declined' | null;
  /**
   * Optional precomputed location hint. Validated strictly against the
   * in-app allowlist; unknown paths and external URLs are never opened.
   */
  readonly targetLocation?: string | null;
}

export interface NotificationWorkspaceOption {
  readonly id: string;
  readonly name: string;
}

export type NotificationOpenPlan =
  | {
      readonly kind: 'navigate';
      readonly location: string;
      readonly switchToWorkspaceId: string | null;
    }
  | {
      readonly kind: 'details';
      readonly targetUnavailable: boolean;
      /** The person left the workspace, so its text is not shown either. */
      readonly contentRevoked: boolean;
      readonly unsupportedAddress: boolean;
    };

export interface NotificationOpenTargetOptions {
  readonly switchToWorkspaceId: string | null;
}

export interface NotificationDetailSheetProps {
  /** Account + workspace key; changing it resets local state and ignores late responses. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorDescription?: string;
  locale?: Locale;
  notification: NotificationDetailRecord | null;
  /** Workspaces the active account currently has access to. */
  accessibleWorkspaces?: readonly NotificationWorkspaceOption[];
  currentWorkspaceId?: string | null;
  /** The target can't be opened here. The text stays; use `canViewContent` to hide it. */
  targetUnavailable?: boolean;
  /** When false, notification text and metadata are hidden so revoked content is never shown. */
  canViewContent?: boolean;
  onOpenTarget?: (
    location: string,
    options: NotificationOpenTargetOptions
  ) => void | Promise<void>;
  /**
   * Persists the read toggle (`PATCH /api/v1/notifications/{id}` with `{ read }`).
   * Returning `false` or rejecting reverts the optimistic toggle.
   */
  onToggleRead?: (
    notificationId: string,
    nextRead: boolean
  ) => boolean | void | Promise<boolean | void>;
  onRetry?: () => void;
  onClose: () => void;
}
