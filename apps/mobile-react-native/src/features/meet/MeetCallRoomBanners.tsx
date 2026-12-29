import React from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { Banner, useTheme } from '../../ui';
import type {
  MeetCallAdmission,
  MeetCallConnectionState,
  MeetCallNoticeItem,
  MeetMediaFailureStage,
  MeetPhonePermissionIssue,
} from './callTypes';

export interface MeetCallRoomBannersProps {
  admission: MeetCallAdmission;
  connectionState: MeetCallConnectionState;
  locale?: Locale;
  waitingCount: number;
  showWaitingBanner: boolean;
  canAdmitWaiting?: boolean;
  roomMiraActive: boolean;
  roomMiraAcceptorName?: string | null;
  latestNotice?: MeetCallNoticeItem | null;
  chatOpen: boolean;
  mediaFailureStage?: MeetMediaFailureStage | null;
  phonePermissionIssue?: MeetPhonePermissionIssue | null;
  mediaActionError?: string | null;
  onOpenParticipants: () => void;
  onOpenChat: () => void;
  onOpenMiraDetails: () => void;
  onOpenAppSettings?: () => void | Promise<void>;
  onRetryMedia?: () => void | Promise<void>;
}

function resolveMediaFailureText(
  stage: MeetMediaFailureStage,
  m: ReturnType<typeof getMessages>
): string {
  switch (stage) {
    case 'capture':
      return m.meetMediaCaptureFailed;
    case 'send':
      return m.meetMediaSendFailed;
    case 'session':
      return m.meetMediaSessionFailed;
    case 'publish':
      return m.meetMediaPublishFailed;
    case 'receive':
      return m.meetMediaReceiveFailed;
    case 'connect':
      return m.meetMediaConnectFailed;
    default:
      return m.meetMediaUnavailable;
  }
}

function resolvePhonePermissionCopy(
  issue: MeetPhonePermissionIssue,
  m: ReturnType<typeof getMessages>
): { title: string; reason: string } {
  switch (issue) {
    case 'microphone':
      return {
        title: m.meetMicPermissionTitle,
        reason: m.meetMicPermissionReason,
      };
    case 'camera':
      return {
        title: m.meetCameraPermissionTitle,
        reason: m.meetCameraPermissionReason,
      };
    case 'screen-share':
      return {
        title: m.meetScreenSharePermissionTitle,
        reason: m.meetScreenSharePermissionReason,
      };
    case 'media':
      return {
        title: m.meetMediaPermissionTitle,
        reason: m.meetMediaPermissionReason,
      };
  }
}

export function MeetCallRoomBanners({
  admission,
  connectionState,
  locale = 'en',
  waitingCount,
  showWaitingBanner,
  canAdmitWaiting = false,
  roomMiraActive,
  roomMiraAcceptorName = null,
  latestNotice = null,
  chatOpen,
  mediaFailureStage = null,
  phonePermissionIssue = null,
  mediaActionError = null,
  onOpenParticipants,
  onOpenChat,
  onOpenMiraDetails,
  onOpenAppSettings,
  onRetryMedia,
}: MeetCallRoomBannersProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (admission !== 'admitted') {
    return null;
  }

  const effectivePermissionIssue: MeetPhonePermissionIssue | null =
    phonePermissionIssue ?? (mediaFailureStage === 'capture' ? 'media' : null);
  const permissionCopy = effectivePermissionIssue
    ? resolvePhonePermissionCopy(effectivePermissionIssue, m)
    : null;

  const visibleNotice =
    latestNotice &&
    !(latestNotice.kind === 'chat' && chatOpen) &&
    !(latestNotice.kind === 'waiting' && !canAdmitWaiting)
      ? latestNotice
      : null;

  const noticeText = visibleNotice
    ? visibleNotice.kind === 'joined'
      ? formatMessage(m.meetNoticeJoined, { name: visibleNotice.name }, locale)
      : visibleNotice.kind === 'waiting'
        ? formatMessage(
            m.meetNoticeWaiting,
            { name: visibleNotice.name },
            locale
          )
        : formatMessage(m.meetNoticeChat, { name: visibleNotice.name }, locale)
    : null;

  const hasAnyBanner =
    connectionState === 'reconnecting' ||
    showWaitingBanner ||
    roomMiraActive ||
    Boolean(noticeText && visibleNotice) ||
    Boolean(permissionCopy) ||
    Boolean(mediaFailureStage) ||
    Boolean(mediaActionError);

  if (!hasAnyBanner) {
    return null;
  }

  return (
    <View style={{ gap: theme.space['2'] }}>
      {connectionState === 'reconnecting' ? (
        <Banner
          testID="meet-reconnecting-banner"
          tone="warning"
          title={m.meetReconnecting}
        />
      ) : null}

      {showWaitingBanner ? (
        <Banner
          testID="meet-waiting-banner"
          tone="info"
          title={`${m.meetParticipants} (${waitingCount})`}
          actionLabel={m.meetNoticeView}
          onAction={onOpenParticipants}
        />
      ) : null}

      {roomMiraActive ? (
        <Banner
          testID="meet-room-mira-notice"
          tone="info"
          title={
            roomMiraAcceptorName?.trim()
              ? formatMessage(
                  m.meetRoomMiraNoticeBy,
                  { name: roomMiraAcceptorName.trim() },
                  locale
                )
              : m.meetRoomMiraNoticeOn
          }
          description={m.meetRoomMiraNoticeBody}
          actionLabel={m.meetRoomMiraNoticeDetails}
          onAction={onOpenMiraDetails}
        />
      ) : null}

      {noticeText && visibleNotice ? (
        <Banner
          testID="meet-live-notice-banner"
          tone="info"
          title={noticeText}
          actionLabel={m.meetNoticeView}
          onAction={() => {
            if (visibleNotice.kind === 'chat') {
              onOpenChat();
            } else {
              onOpenParticipants();
            }
          }}
        />
      ) : null}

      {permissionCopy ? (
        <Banner
          testID="meet-phone-permission-banner"
          tone="warning"
          title={permissionCopy.title}
          description={permissionCopy.reason}
          actionLabel={onOpenAppSettings ? m.meetOpenPhoneSettings : undefined}
          onAction={
            onOpenAppSettings ? () => void onOpenAppSettings() : undefined
          }
        />
      ) : null}

      {mediaFailureStage ? (
        <Banner
          testID="meet-media-status-banner"
          tone="error"
          title={resolveMediaFailureText(mediaFailureStage, m)}
          actionLabel={onRetryMedia ? m.commonRetry : undefined}
          onAction={onRetryMedia ? () => void onRetryMedia() : undefined}
        />
      ) : null}

      {mediaActionError ? (
        <Banner
          testID="meet-media-action-error"
          tone="error"
          title={mediaActionError}
        />
      ) : null}
    </View>
  );
}
