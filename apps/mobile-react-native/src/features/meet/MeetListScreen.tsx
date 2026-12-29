import React, { useEffect, useMemo, useRef, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  IconButton,
  matchesSearchQuery,
  Screen,
  ScreenStateGate,
  SearchField,
  Sheet,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { MeetListItem } from './types';

export interface MeetListScreenProps {
  /** Account + workspace key; changing it clears search and open sheets/dialogs. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  meetings: readonly MeetListItem[];
  hasMore?: boolean;
  canManage?: boolean;
  onOpenMeeting: (meeting: MeetListItem) => void;
  onStartInstantMeeting?: () => void | Promise<void>;
  onScheduleMeeting?: () => void;
  onEditMeeting?: (meeting: MeetListItem) => void;
  onDeleteMeeting?: (meetingId: string) => void | Promise<void>;
  onLoadMore?: () => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

export function MeetListScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  meetings,
  hasMore = false,
  canManage = true,
  onOpenMeeting,
  onStartInstantMeeting,
  onScheduleMeeting,
  onEditMeeting,
  onDeleteMeeting,
  onLoadMore,
  onBack,
  onRetry,
  errorDescription,
}: MeetListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [searchQuery, setSearchQuery] = useState('');
  const [newSheetOpen, setNewSheetOpen] = useState(false);
  const [deleting, setDeleting] = useState<MeetListItem | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);
  const [newSheetError, setNewSheetError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);

  const epochRef = useRef(0);
  const instantEpochRef = useRef(0);
  const deleteEpochRef = useRef(0);
  const loadMoreEpochRef = useRef(0);

  const instantLock = useSubmitLock({
    onError: () => {
      if (instantEpochRef.current === epochRef.current) {
        setNewSheetError(m.commonSomethingWentWrong);
      }
    },
  });

  const deleteLock = useSubmitLock({
    onError: () => {
      if (deleteEpochRef.current === epochRef.current) {
        setDeleteError(m.commonSomethingWentWrong);
      }
    },
  });

  const loadMoreLock = useSubmitLock({
    onError: () => {
      if (loadMoreEpochRef.current === epochRef.current) {
        setActionError(m.commonSomethingWentWrong);
      }
    },
  });

  useEffect(() => {
    epochRef.current += 1;
    setSearchQuery('');
    setNewSheetOpen(false);
    setDeleting(null);
    setActionError(null);
    setNewSheetError(null);
    setDeleteError(null);
  }, [scopeKey]);

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setNewSheetOpen(false);
      setDeleting(null);
      setNewSheetError(null);
      setDeleteError(null);
    }
  }, [isNoPermission, canManage]);

  const filtered = useMemo(() => {
    if (searchQuery.trim().length === 0) return meetings;
    return meetings.filter((item) =>
      matchesSearchQuery(`${item.name} ${item.timeLabel}`, searchQuery)
    );
  }, [meetings, searchQuery]);

  const canCreate =
    !isNoPermission &&
    canManage &&
    Boolean(onStartInstantMeeting || onScheduleMeeting);

  const openNewSheet = () => {
    setNewSheetError(null);
    setNewSheetOpen(true);
  };

  const closeNewSheet = () => {
    if (instantLock.isLocked) return;
    setNewSheetOpen(false);
    setNewSheetError(null);
  };

  const deletingName = deleting
    ? deleting.name.trim() || m.meetUntitledMeeting
    : '';

  return (
    <Screen
      title={m.meetTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreate ? (
          <IconButton
            testID="meet-list-new"
            icon="add"
            variant="primary"
            accessibilityLabel={m.meetNewMeeting}
            onPress={openNewSheet}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={!isNoPermission && meetings.length > 0}
        errorBanner={errorBanner}
        emptyIcon="videocam-outline"
        onRetry={onRetry}
        onEmptyAction={canCreate ? openNewSheet : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.meetTitle,
          emptyDescription: m.meetEmptyDescription,
          emptyActionLabel: canCreate ? m.meetNewMeeting : undefined,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.meetAccessDenied,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
          }}
        >
          {actionError ? (
            <Banner testID="meet-list-error" title={actionError} tone="error" />
          ) : null}

          <SearchField
            testID="meet-list-search"
            value={searchQuery}
            onChangeText={setSearchQuery}
            placeholder={m.meetSearchHint}
            clearLabel={m.commonClearSearch}
          />

          {filtered.length === 0 ? (
            <EmptyState
              icon="videocam-outline"
              title={
                searchQuery.trim().length > 0
                  ? m.commonNoSearchResults
                  : m.meetEmptyDescription
              }
              actionLabel={
                searchQuery.trim().length === 0 && canCreate
                  ? m.meetNewMeeting
                  : undefined
              }
              onAction={
                searchQuery.trim().length === 0 && canCreate
                  ? openNewSheet
                  : undefined
              }
            />
          ) : (
            filtered.map((meeting) => (
              <Card
                key={meeting.id}
                testID={`meet-row-${meeting.id}`}
                onPress={() => onOpenMeeting(meeting)}
              >
                <View style={{ gap: theme.space['2'] }}>
                  <View style={[styles.rowBetween, { gap: theme.space['2'] }]}>
                    <View style={styles.flex}>
                      <Text variant="ui-sm" numberOfLines={2}>
                        {meeting.name || m.meetUntitledMeeting}
                      </Text>
                      <Text variant="small" tone="muted">
                        {meeting.timeLabel}
                      </Text>
                    </View>
                    <View style={[styles.row, { gap: theme.space['1'] }]}>
                      {meeting.syncPending ? (
                        <Badge
                          testID={`meet-sync-pending-${meeting.id}`}
                          label={m.offlineEditQueued}
                          tone="orange"
                        />
                      ) : null}
                      {(meeting.recordingCount ?? 0) > 0 ? (
                        <Badge
                          label={formatMessage(
                            m.meetRecordingSessions,
                            { count: meeting.recordingCount ?? 0 },
                            locale
                          )}
                          tone="blue"
                        />
                      ) : null}
                    </View>
                  </View>

                  {canManage && (onEditMeeting || onDeleteMeeting) ? (
                    <View
                      style={[styles.actionsRow, { gap: theme.space['2'] }]}
                    >
                      {onEditMeeting ? (
                        <Button
                          testID={`meet-edit-${meeting.id}`}
                          label={m.meetEditMeeting}
                          size="sm"
                          variant="outline"
                          onPress={() => onEditMeeting(meeting)}
                        />
                      ) : null}
                      {onDeleteMeeting ? (
                        <Button
                          testID={`meet-delete-${meeting.id}`}
                          label={m.meetDelete}
                          size="sm"
                          variant="destructive"
                          disabled={deleteLock.isLocked}
                          onPress={() => {
                            setDeleteError(null);
                            setDeleting(meeting);
                          }}
                        />
                      ) : null}
                    </View>
                  ) : null}
                </View>
              </Card>
            ))
          )}

          {hasMore && onLoadMore ? (
            <Button
              testID="meet-list-load-more"
              label={m.commonLoadMore}
              variant="outline"
              loading={loadMoreLock.isLocked}
              disabled={loadMoreLock.isLocked}
              onPress={() => {
                const epoch = epochRef.current;
                loadMoreEpochRef.current = epoch;
                setActionError(null);
                loadMoreLock.run(() => onLoadMore());
              }}
              fullWidth
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Sheet
        visible={newSheetOpen && canCreate}
        onClose={closeNewSheet}
        dismissDisabled={instantLock.isLocked}
        title={m.meetNewMeeting}
        closeLabel={m.commonClose}
        testID="meet-new-sheet"
      >
        <View style={{ gap: theme.space['2'] }}>
          {newSheetError ? (
            <Banner
              testID="meet-new-error"
              title={newSheetError}
              tone="error"
            />
          ) : null}
          {onStartInstantMeeting ? (
            <Button
              testID="meet-instant-button"
              label={m.meetInstantMeeting}
              variant="primary"
              loading={instantLock.isLocked}
              disabled={instantLock.isLocked}
              onPress={() => {
                const epoch = epochRef.current;
                instantEpochRef.current = epoch;
                setNewSheetError(null);
                instantLock.run(async () => {
                  await onStartInstantMeeting();
                  if (epochRef.current === epoch) {
                    setNewSheetOpen(false);
                    setNewSheetError(null);
                  }
                });
              }}
              fullWidth
            />
          ) : null}
          {onScheduleMeeting ? (
            <Button
              testID="meet-schedule-button"
              label={m.meetScheduleMeeting}
              variant="outline"
              disabled={instantLock.isLocked}
              onPress={() => {
                setNewSheetOpen(false);
                setNewSheetError(null);
                onScheduleMeeting();
              }}
              fullWidth
            />
          ) : null}
        </View>
      </Sheet>

      <Dialog
        visible={deleting !== null && !isNoPermission && canManage}
        title={m.meetDelete}
        description={m.meetDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={() => {
          if (!deleting || !onDeleteMeeting) return;
          const id = deleting.id;
          const epoch = epochRef.current;
          deleteEpochRef.current = epoch;
          setDeleteError(null);
          deleteLock.run(async () => {
            await onDeleteMeeting(id);
            if (epochRef.current === epoch) {
              setDeleting(null);
              setDeleteError(null);
            }
          });
        }}
        onCancel={() => {
          if (!deleteLock.isLocked) {
            setDeleting(null);
            setDeleteError(null);
          }
        }}
        testID="meet-delete-dialog"
      >
        <View style={{ gap: theme.space['2'] }}>
          {deleting ? (
            <Text testID="meet-delete-name" variant="ui-sm">
              {deletingName}
            </Text>
          ) : null}
          {deleteError ? (
            <Banner
              testID="meet-delete-error"
              title={deleteError}
              tone="error"
            />
          ) : null}
        </View>
      </Dialog>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  actionsRow: { flexDirection: 'row', justifyContent: 'flex-end' },
});
