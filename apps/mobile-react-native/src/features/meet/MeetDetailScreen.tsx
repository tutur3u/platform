import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  IconButton,
  Screen,
  ScreenStateGate,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { MeetDetailSheets } from './MeetDetailSheets';
import { MeetEndedReviewSection } from './MeetEndedReviewSection';
import { MeetLobbySection } from './MeetLobbySection';
import { buildMeetInviteUrl } from './meetHelpers';
import type { MeetDetailData, MeetSettingsRecord } from './types';

export interface MeetDetailScreenProps {
  /** Account + workspace key; changing it resets lobby choices and closes open sheets. */
  scopeKey: string;
  /** HTTPS Meet origin used with `detail.roomCode` to build invitation links. */
  meetOrigin: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  detail: MeetDetailData | null;
  canManage?: boolean;
  onJoinCall?: (options: {
    micEnabled: boolean;
    cameraEnabled: boolean;
  }) => void | Promise<void>;
  onShareInvite?: (url: string) => void;
  onAdmitWaiting?: (participantId: string) => void | Promise<void>;
  onDeclineWaiting?: (participantId: string) => void | Promise<void>;
  onSaveSettings?: (settings: MeetSettingsRecord) => void | Promise<void>;
  onRefreshReview?: () => void | Promise<void>;
  onRefreshCosts?: () => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const DEFAULT_SETTINGS: MeetSettingsRecord = {
  lockRoom: false,
  saveChat: true,
  shareNotes: false,
  shareRecordings: false,
  allowParticipantRecording: false,
};

export function MeetDetailScreen({
  scopeKey,
  meetOrigin,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  detail,
  canManage = true,
  onJoinCall,
  onShareInvite,
  onAdmitWaiting,
  onDeclineWaiting,
  onSaveSettings,
  onRefreshReview,
  onRefreshCosts,
  onBack,
  onRetry,
  errorDescription,
}: MeetDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const roomIdentity = `${scopeKey}:meet-detail:${detail?.id ?? 'none'}:${detail?.roomCode ?? 'none'}`;
  const sourceSettings = useMemo<MeetSettingsRecord>(
    () => ({
      lockRoom: detail?.settings.lockRoom ?? DEFAULT_SETTINGS.lockRoom,
      saveChat: detail?.settings.saveChat ?? DEFAULT_SETTINGS.saveChat,
      shareNotes: detail?.settings.shareNotes ?? DEFAULT_SETTINGS.shareNotes,
      shareRecordings:
        detail?.settings.shareRecordings ?? DEFAULT_SETTINGS.shareRecordings,
      allowParticipantRecording:
        detail?.settings.allowParticipantRecording ??
        DEFAULT_SETTINGS.allowParticipantRecording,
      extraFields: detail?.settings.extraFields,
    }),
    [
      detail?.settings.lockRoom,
      detail?.settings.saveChat,
      detail?.settings.shareNotes,
      detail?.settings.shareRecordings,
      detail?.settings.allowParticipantRecording,
      detail?.settings.extraFields,
    ]
  );

  const [micEnabled, setMicEnabled] = useState(true);
  const [cameraEnabled, setCameraEnabled] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [costsOpen, setCostsOpen] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [costsError, setCostsError] = useState<string | null>(null);

  const settingsDraft = useHydratedDraft({
    source: sourceSettings,
    ready: detail !== null,
    identity: roomIdentity,
  });
  const settingsLatestRef = useRef(settingsDraft.values);
  settingsLatestRef.current = settingsDraft.values;

  const lastRoomIdentityRef = useRef(roomIdentity);
  const touchedSettingsRef = useRef<Set<keyof MeetSettingsRecord>>(new Set());
  const epochRef = useRef(0);
  const actionEpochRef = useRef(0);
  const settingsEpochRef = useRef(0);
  const costsEpochRef = useRef(0);

  const actionLock = useSubmitLock({
    onError: () => {
      if (actionEpochRef.current === epochRef.current) {
        setActionError(m.commonSomethingWentWrong);
      }
    },
  });

  const settingsLock = useSubmitLock({
    onError: () => {
      if (settingsEpochRef.current === epochRef.current) {
        setSettingsError(m.commonSomethingWentWrong);
      }
    },
  });

  const costsLock = useSubmitLock({
    onError: () => {
      if (costsEpochRef.current === epochRef.current) {
        setCostsError(m.commonSomethingWentWrong);
      }
    },
  });

  const isNoPermission = status === 'no-permission';
  const isWaitingOrDenied =
    detail?.phase === 'waiting' || detail?.phase === 'denied';
  const isRestricted = isNoPermission || isWaitingOrDenied;
  const visibleDetail =
    !isRestricted &&
    detail !== null &&
    (status === 'ready' || (offline && !isNoPermission))
      ? detail
      : null;
  const isHost = Boolean(
    visibleDetail && visibleDetail.role === 'host' && canManage
  );
  const isLobby = visibleDetail?.phase === 'lobby';
  const isEnded = visibleDetail?.phase === 'ended';

  useEffect(() => {
    if (lastRoomIdentityRef.current !== roomIdentity) {
      lastRoomIdentityRef.current = roomIdentity;
      epochRef.current += 1;
      touchedSettingsRef.current = new Set();
      setMicEnabled(true);
      setCameraEnabled(false);
      setSettingsOpen(false);
      setCostsOpen(false);
      setActionError(null);
      setSettingsError(null);
      setCostsError(null);
      settingsDraft.reset(sourceSettings);
      return;
    }

    if (!settingsOpen || touchedSettingsRef.current.size === 0) {
      settingsDraft.reset(sourceSettings);
      return;
    }

    settingsDraft.setValues((prev) => ({
      lockRoom: touchedSettingsRef.current.has('lockRoom')
        ? prev.lockRoom
        : sourceSettings.lockRoom,
      saveChat: touchedSettingsRef.current.has('saveChat')
        ? prev.saveChat
        : sourceSettings.saveChat,
      shareNotes: touchedSettingsRef.current.has('shareNotes')
        ? prev.shareNotes
        : sourceSettings.shareNotes,
      shareRecordings: touchedSettingsRef.current.has('shareRecordings')
        ? prev.shareRecordings
        : sourceSettings.shareRecordings,
      allowParticipantRecording: touchedSettingsRef.current.has(
        'allowParticipantRecording'
      )
        ? prev.allowParticipantRecording
        : sourceSettings.allowParticipantRecording,
      extraFields: sourceSettings.extraFields ?? prev.extraFields,
    }));
  }, [
    roomIdentity,
    settingsOpen,
    sourceSettings,
    settingsDraft.reset,
    settingsDraft.setValues,
  ]);

  useEffect(() => {
    if (isRestricted || !isHost) {
      setSettingsOpen(false);
      setCostsOpen(false);
      setSettingsError(null);
      setCostsError(null);
    }
  }, [isRestricted, isHost]);

  const inviteUrl =
    isLobby && visibleDetail
      ? buildMeetInviteUrl(meetOrigin, visibleDetail.roomCode)
      : null;

  const handleOpenSettings = () => {
    if (!isHost || !visibleDetail) return;
    touchedSettingsRef.current = new Set();
    setSettingsError(null);
    settingsDraft.reset(sourceSettings);
    setSettingsOpen(true);
  };

  const handleCloseSettings = () => {
    if (settingsLock.isLocked) return;
    touchedSettingsRef.current = new Set();
    setSettingsError(null);
    settingsDraft.reset(sourceSettings);
    setSettingsOpen(false);
  };

  const handleUpdateSetting = <K extends keyof MeetSettingsRecord>(
    key: K,
    value: MeetSettingsRecord[K]
  ) => {
    touchedSettingsRef.current.add(key);
    settingsDraft.updateField(key, value);
  };

  const handleSaveSettings = () => {
    if (!isHost || !onSaveSettings || !visibleDetail || settingsLock.isLocked) {
      return;
    }
    const submitted = settingsLatestRef.current;
    const epoch = epochRef.current;
    settingsEpochRef.current = epoch;
    setSettingsError(null);
    settingsLock.run(async () => {
      await onSaveSettings({
        ...visibleDetail.settings,
        ...submitted,
        extraFields:
          visibleDetail.settings.extraFields ?? submitted.extraFields,
      });
      if (
        epochRef.current === epoch &&
        settingsLatestRef.current === submitted
      ) {
        touchedSettingsRef.current = new Set();
        settingsDraft.reset(submitted);
        setSettingsOpen(false);
      }
    });
  };

  const handleRefreshCosts = () => {
    if (!isHost || !onRefreshCosts || costsLock.isLocked) return;
    const epoch = epochRef.current;
    costsEpochRef.current = epoch;
    setCostsError(null);
    costsLock.run(() => onRefreshCosts());
  };

  const runAction = (action: () => unknown | Promise<unknown>) => {
    const epoch = epochRef.current;
    actionEpochRef.current = epoch;
    setActionError(null);
    actionLock.run(action);
  };

  const showCostsBtn =
    isHost &&
    (isLobby ||
      (isEnded && Boolean(visibleDetail?.estimatedCosts || onRefreshCosts)));
  const showSettingsBtn = isHost && isLobby && Boolean(onSaveSettings);

  return (
    <Screen
      title={visibleDetail ? visibleDetail.name || m.meetTitle : m.meetTitle}
      subtitle={
        visibleDetail
          ? (visibleDetail.timeRemainingLabel ?? undefined)
          : undefined
      }
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        showCostsBtn || showSettingsBtn ? (
          <View style={[styles.row, { gap: theme.space['1'] }]}>
            {showCostsBtn ? (
              <IconButton
                testID="meet-detail-costs-btn"
                icon="stats-chart-outline"
                variant="surface"
                accessibilityLabel={m.meetEstimatedCosts}
                onPress={() => {
                  setCostsError(null);
                  setCostsOpen(true);
                }}
              />
            ) : null}
            {showSettingsBtn ? (
              <IconButton
                testID="meet-detail-settings-btn"
                icon="settings-outline"
                variant="surface"
                accessibilityLabel={m.meetSettings}
                onPress={handleOpenSettings}
              />
            ) : null}
          </View>
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && detail !== null}
        errorBanner={isRestricted ? null : errorBanner}
        emptyIcon="videocam-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.meetReviewUnavailable,
          errorTitle: m.meetReviewCheckFailed,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.meetAccessDenied,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {detail ? (
          detail.phase === 'denied' ? (
            <View style={styles.center}>
              <EmptyState
                testID="meet-denied-state"
                icon="lock-closed-outline"
                title={m.meetAccessDenied}
              />
            </View>
          ) : detail.phase === 'waiting' ? (
            <View style={styles.center}>
              <EmptyState
                testID="meet-waiting-state"
                icon="time-outline"
                title={m.meetWaitingForHost}
              />
            </View>
          ) : (
            <ScrollView
              contentContainerStyle={{
                paddingHorizontal: theme.mobile.gutter,
                paddingVertical: theme.space['4'],
                gap: theme.space['4'],
              }}
            >
              {actionError ? (
                <Banner
                  testID="meet-detail-error"
                  title={actionError}
                  tone="error"
                />
              ) : null}

              {isLobby ? (
                <MeetLobbySection
                  locale={locale}
                  offline={offline}
                  isHost={isHost}
                  micEnabled={micEnabled}
                  cameraEnabled={cameraEnabled}
                  inviteUrl={inviteUrl}
                  participants={detail.participants}
                  waitingParticipants={detail.waitingParticipants}
                  actionLocked={actionLock.isLocked}
                  onChangeMic={setMicEnabled}
                  onChangeCamera={setCameraEnabled}
                  onJoinCall={
                    onJoinCall
                      ? () =>
                          runAction(() =>
                            onJoinCall({ micEnabled, cameraEnabled })
                          )
                      : undefined
                  }
                  onShareInvite={onShareInvite}
                  onAdmitWaiting={
                    onAdmitWaiting
                      ? (id) => runAction(() => onAdmitWaiting(id))
                      : undefined
                  }
                  onDeclineWaiting={
                    onDeclineWaiting
                      ? (id) => runAction(() => onDeclineWaiting(id))
                      : undefined
                  }
                />
              ) : (
                <MeetEndedReviewSection
                  locale={locale}
                  canReadNotes={Boolean(detail.canReadNotes)}
                  reviewSessions={detail.reviewSessions}
                  refreshing={actionLock.isLocked}
                  onRefreshReview={
                    onRefreshReview
                      ? () => runAction(() => onRefreshReview())
                      : undefined
                  }
                />
              )}
            </ScrollView>
          )
        ) : null}
      </ScreenStateGate>

      <MeetDetailSheets
        locale={locale}
        settingsOpen={settingsOpen && showSettingsBtn}
        costsOpen={costsOpen && showCostsBtn}
        settingsValues={settingsDraft.values}
        estimatedCosts={visibleDetail?.estimatedCosts ?? null}
        savingSettings={settingsLock.isLocked}
        settingsError={settingsError}
        refreshingCosts={costsLock.isLocked}
        costsError={costsError}
        onUpdateSetting={handleUpdateSetting}
        onSaveSettings={handleSaveSettings}
        onRefreshCosts={onRefreshCosts ? handleRefreshCosts : undefined}
        onCloseSettings={handleCloseSettings}
        onCloseCosts={() => {
          if (!costsLock.isLocked) {
            setCostsOpen(false);
            setCostsError(null);
          }
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
  row: { flexDirection: 'row', alignItems: 'center' },
});
