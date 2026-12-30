import React from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Banner, ListRow, Sheet, Text, useTheme } from '../../ui';
import type { MeetCallAdmission } from './callTypes';

export interface MeetCallRoomModalsProps {
  admission: MeetCallAdmission;
  locale?: Locale;
  offline: boolean;
  hostMenuOpen: boolean;
  exitSheetOpen: boolean;
  miraDetailsOpen: boolean;
  roomMiraActive: boolean;
  canManageSettings: boolean;
  canViewCosts: boolean;
  canEndForAll: boolean;
  exitLocked: boolean;
  exitError: string | null;
  onCloseHostMenu: () => void;
  onCloseExitSheet: () => void;
  onCloseMiraDetails: () => void;
  onOpenSettings?: () => void;
  onOpenCosts?: () => void;
  onRequestExitChoice: () => void;
  onLeaveCall: () => void;
  onConfirmEndForAll: () => void;
}

export function MeetCallRoomModals({
  admission,
  locale = 'en',
  offline,
  hostMenuOpen,
  exitSheetOpen,
  miraDetailsOpen,
  roomMiraActive,
  canManageSettings,
  canViewCosts,
  canEndForAll,
  exitLocked,
  exitError,
  onCloseHostMenu,
  onCloseExitSheet,
  onCloseMiraDetails,
  onOpenSettings,
  onOpenCosts,
  onRequestExitChoice,
  onLeaveCall,
  onConfirmEndForAll,
}: MeetCallRoomModalsProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (admission !== 'admitted') {
    return null;
  }

  const hasHostMenuItems =
    (canManageSettings && Boolean(onOpenSettings)) ||
    (canViewCosts && Boolean(onOpenCosts)) ||
    canEndForAll;

  return (
    <>
      <Sheet
        visible={hostMenuOpen && hasHostMenuItems}
        onClose={onCloseHostMenu}
        title={m.meetHostActions}
        closeLabel={m.commonClose}
        testID="meet-host-actions-sheet"
      >
        <View>
          {canManageSettings && onOpenSettings ? (
            <ListRow
              testID="meet-host-action-settings"
              title={m.meetSettings}
              leadingIcon="settings-outline"
              divider
              onPress={() => {
                onCloseHostMenu();
                onOpenSettings();
              }}
            />
          ) : null}
          {canViewCosts && onOpenCosts ? (
            <ListRow
              testID="meet-host-action-costs"
              title={m.meetEstimatedCosts}
              leadingIcon="stats-chart-outline"
              divider={canEndForAll}
              onPress={() => {
                onCloseHostMenu();
                onOpenCosts();
              }}
            />
          ) : null}
          {canEndForAll ? (
            <ListRow
              testID="meet-host-action-end"
              title={m.meetEndForEveryone}
              leadingIcon="call-outline"
              destructive
              onPress={() => {
                onCloseHostMenu();
                onRequestExitChoice();
              }}
            />
          ) : null}
        </View>
      </Sheet>

      <Sheet
        visible={exitSheetOpen && canEndForAll}
        onClose={() => {
          if (!exitLocked) onCloseExitSheet();
        }}
        dismissDisabled={exitLocked}
        title={m.meetLeaveOrEnd}
        closeLabel={m.commonClose}
        testID="meet-exit-choice-sheet"
      >
        <View style={{ gap: theme.space['2'] }}>
          {exitError ? (
            <Banner testID="meet-exit-error" tone="error" title={exitError} />
          ) : null}
          <ListRow
            testID="meet-exit-leave"
            title={m.meetLeave}
            leadingIcon="log-out-outline"
            disabled={exitLocked}
            divider
            onPress={() => {
              onCloseExitSheet();
              onLeaveCall();
            }}
          />
          <ListRow
            testID="meet-exit-end-all"
            title={m.meetEndForEveryone}
            leadingIcon="call-outline"
            destructive
            disabled={exitLocked || offline}
            onPress={onConfirmEndForAll}
          />
        </View>
      </Sheet>

      <Sheet
        visible={miraDetailsOpen && roomMiraActive}
        onClose={onCloseMiraDetails}
        title={m.meetRoomMiraNoticeDetailsTitle}
        closeLabel={m.commonClose}
        testID="meet-room-mira-details-sheet"
      >
        <Text variant="body-sm">{m.meetRoomMiraNoticeDetailsBody}</Text>
      </Sheet>
    </>
  );
}
