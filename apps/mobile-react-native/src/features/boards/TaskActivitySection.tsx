import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Card,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskHistorySectionCard } from './TaskHistorySectionCard';
import {
  formatActivityDetail,
  formatActivityVerb,
  formatHistoryTimestamp,
  isEventRestorable,
  resolveActionFailureMessage,
  resolvePersonDisplayName,
} from './taskHistoryLogic';
import type {
  TaskHistoryActionReturn,
  TaskHistoryFailureKind,
  TaskTimelineEvent,
} from './taskHistoryTypes';

export interface TaskActivitySectionProps {
  /** Account + workspace identity; changing it resets local state and ignores late answers. */
  scopeKey: string;
  taskId: string;
  status: ScreenStatus;
  events: readonly TaskTimelineEvent[];
  canRevert: boolean;
  locale?: Locale;
  offline?: boolean;
  loadFailure?: TaskHistoryFailureKind | null;
  errorBanner?: string | null;
  enabled?: boolean;
  hasMore?: boolean;
  loadingMore?: boolean;
  onRetry?: () => void;
  onLoadMore?: () => TaskHistoryActionReturn;
  onOpenRevert?: (event: TaskTimelineEvent) => void;
}

/**
 * Merged task timeline (history, comments, links) newest-first, matching
 * Flutter's `TaskActivitySection`. Shows "View snapshot & revert" only on
 * restorable entries and only when `canRevert` is granted.
 */
export function TaskActivitySection(props: TaskActivitySectionProps) {
  const contextKey = `${props.scopeKey}\u0000${props.taskId}`;
  return <TaskActivitySectionInner key={contextKey} {...props} />;
}

function TaskActivitySectionInner({
  status,
  events,
  canRevert,
  locale = 'en',
  offline = false,
  loadFailure = null,
  errorBanner = null,
  enabled = true,
  hasMore = false,
  loadingMore = false,
  onRetry,
  onLoadMore,
  onOpenRevert,
}: TaskActivitySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [loadMoreError, setLoadMoreError] = useState<string | null>(null);
  const mountedRef = useRef(true);
  const moreLock = useSubmitLock({ locked: loadingMore });

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const handleLoadMore = () => {
    if (!onLoadMore || !hasMore || offline || moreLock.isLocked) {
      return;
    }
    setLoadMoreError(null);
    moreLock.run(async () => {
      try {
        const result = await onLoadMore();
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabActivityLoadFailed,
          locale
        );
        if (failure !== null) {
          setLoadMoreError(failure);
          return;
        }
        setLoadMoreError(null);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setLoadMoreError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabActivityLoadFailed,
            locale
          )
        );
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && events.length === 0 ? 'empty' : status;

  return (
    <TaskHistorySectionCard
      title={m.taskCollabActivity}
      status={effectiveStatus}
      locale={locale}
      offline={offline}
      hasSavedContent={events.length > 0}
      loadFailure={loadFailure}
      errorBanner={errorBanner}
      emptyMessage={m.taskCollabNoActivity}
      loadErrorMessage={m.taskCollabActivityLoadFailed}
      onRetry={onRetry}
      testIDPrefix="task-activity"
    >
      <View style={{ gap: theme.space['2'] }}>
        {events.length > 0 ? (
          <Card padded={false}>
            {events.map((event, idx) => {
              const actorName = resolvePersonDisplayName(
                event.actor,
                event.externalActor,
                m.taskCollabUnknownUser
              );
              const verb = formatActivityVerb(event, locale);
              const detail = formatActivityDetail(event, locale);
              const timestamp = formatHistoryTimestamp(event.at, locale);
              const showRevert =
                canRevert && isEventRestorable(event) && Boolean(onOpenRevert);

              return (
                <View
                  key={event.id}
                  testID={`task-activity-${event.id}`}
                  style={[
                    styles.row,
                    {
                      paddingHorizontal: theme.space['4'],
                      paddingVertical: theme.space['3'],
                      gap: theme.space['3'],
                      borderTopWidth: idx > 0 ? StyleSheet.hairlineWidth : 0,
                      borderTopColor: theme.colors.border,
                    },
                  ]}
                >
                  <Avatar
                    name={actorName}
                    uri={event.actor?.avatarUrl}
                    size={28}
                  />
                  <View style={[styles.flex, { gap: theme.space['1'] }]}>
                    <Text variant="body-sm">
                      <Text variant="ui-sm">{actorName}</Text>
                      {` ${verb}`}
                    </Text>
                    {detail ? (
                      <Text variant="body-sm" tone="muted" numberOfLines={3}>
                        {detail}
                      </Text>
                    ) : null}
                    {timestamp ? (
                      <Text variant="small" tone="muted">
                        {timestamp}
                      </Text>
                    ) : null}
                    {showRevert ? (
                      <View style={styles.revertRow}>
                        <Button
                          testID={`task-activity-revert-${event.id}`}
                          label={m.taskCollabViewSnapshot}
                          icon="time-outline"
                          variant="ghost"
                          size="sm"
                          disabled={!enabled || offline}
                          onPress={() => onOpenRevert?.(event)}
                        />
                      </View>
                    ) : null}
                  </View>
                </View>
              );
            })}
          </Card>
        ) : null}

        {loadMoreError ? (
          <Banner
            testID="task-activity-more-error"
            tone="error"
            title={loadMoreError}
          />
        ) : null}

        {hasMore && onLoadMore && events.length > 0 ? (
          <Button
            testID="task-activity-more"
            label={m.commonLoadMore}
            variant="ghost"
            loading={moreLock.isLocked}
            disabled={offline || moreLock.isLocked}
            onPress={handleLoadMore}
            fullWidth
          />
        ) : null}
      </View>
    </TaskHistorySectionCard>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'flex-start',
  },
  revertRow: {
    alignItems: 'flex-start',
  },
});
