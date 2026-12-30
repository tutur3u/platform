import React, { useEffect, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import type { ApprovalStatus } from '../../logic/time-tracker/types';
import {
  Avatar,
  Badge,
  Button,
  Card,
  EmptyState,
  ScreenStateGate,
  Text,
  useTheme,
  type BadgeTone,
  type ScreenStatus,
} from '../../ui';
import {
  formatActivityRelativeTime,
  formatZonedShortDateTime,
  verifyHttpsProofUrl,
} from './partsHelpers';
import type { TimeRequestActivityItem } from './partsTypes';

export interface TimeRequestActivitySectionProps {
  /** Account and workspace scope key; changing it resets accordion state. */
  scopeKey: string;
  requestId: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  timeZone?: string;
  now?: () => Date;
  activities: readonly TimeRequestActivityItem[];
  totalCount: number;
  page: number;
  pageSize?: number;
  initialExpanded?: boolean;
  onPageChange?: (nextPage: number) => void;
  onRetry?: () => void;
}

const DEFAULT_NOW = () => new Date();

function statusBadgeInfo(
  status: ApprovalStatus,
  m: ReturnType<typeof getMessages>
): { label: string; tone: BadgeTone } {
  switch (status) {
    case 'approved':
      return { label: m.timerRequestApproved, tone: 'green' };
    case 'rejected':
      return { label: m.timerRequestRejected, tone: 'destructive' };
    case 'needs_info':
      return { label: m.timerRequestNeedsInfo, tone: 'orange' };
    default:
      return { label: m.timerRequestPending, tone: 'blue' };
  }
}

function fieldLabel(field: string, m: ReturnType<typeof getMessages>): string {
  switch (field) {
    case 'start_time':
      return m.timerRequestActivityFieldStartTime;
    case 'end_time':
      return m.timerRequestActivityFieldEndTime;
    case 'title':
      return m.timerRequestActivityFieldTitle;
    case 'description':
      return m.timerRequestActivityFieldDescription;
    default:
      return field.replace(/_/g, ' ');
  }
}

function formatFieldValue(
  raw: string | null,
  field: string,
  timeZone: string,
  emptyLabel: string
): string {
  if (raw === null || raw.trim().length === 0) {
    return emptyLabel;
  }
  if (field === 'start_time' || field === 'end_time') {
    return formatZonedShortDateTime(raw, timeZone) ?? raw;
  }
  return raw;
}

function actorDisplayName(
  item: TimeRequestActivityItem,
  fallback: string
): string {
  if (item.actorDisplayName && item.actorDisplayName.trim().length > 0) {
    return item.actorDisplayName.trim();
  }
  if (item.actorHandle && item.actorHandle.trim().length > 0) {
    return item.actorHandle.trim();
  }
  return fallback;
}

/**
 * Collapsible request activity timeline with pagination, matching Flutter's
 * `RequestActivitySection` (`request_activity_section.dart`).
 */
export function TimeRequestActivitySection({
  scopeKey,
  requestId,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  timeZone = 'UTC',
  now = DEFAULT_NOW,
  activities,
  totalCount,
  page,
  pageSize = 5,
  initialExpanded = false,
  onPageChange,
  onRetry,
}: TimeRequestActivitySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [expanded, setExpanded] = useState(initialExpanded);

  useEffect(() => {
    setExpanded(initialExpanded);
  }, [scopeKey, requestId, initialExpanded]);

  const totalPages = Math.max(1, Math.ceil(totalCount / Math.max(1, pageSize)));
  const isNoPermission = status === 'no-permission';

  return (
    <View
      style={{ gap: theme.space['2'] }}
      testID="time-request-activity-section"
    >
      <Pressable
        testID="time-request-activity-toggle"
        disabled={isNoPermission}
        accessibilityRole="button"
        accessibilityLabel={m.timerRequestActivity}
        accessibilityState={{
          expanded: !isNoPermission && expanded,
          disabled: isNoPermission,
        }}
        onPress={() => setExpanded((prev) => !prev)}
        style={[
          styles.headerButton,
          {
            minHeight: theme.mobile.touchTarget,
            paddingHorizontal: theme.space['3'],
            borderRadius: theme.radius.md,
            borderColor: theme.colors.border,
            backgroundColor: theme.colors.surface,
          },
        ]}
      >
        <Text variant="ui" style={styles.flex}>
          {m.timerRequestActivity}
        </Text>
        {!isNoPermission ? (
          <Badge
            testID="time-request-activity-count"
            label={String(totalCount)}
            tone="neutral"
            calm
          />
        ) : null}
        {!isNoPermission ? (
          <Ionicons
            name={expanded ? 'chevron-up' : 'chevron-down'}
            size={18}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        ) : null}
      </Pressable>

      {isNoPermission || expanded ? (
        <ScreenStateGate
          status={status}
          offline={offline}
          hasSavedContent={activities.length > 0}
          errorBanner={errorBanner}
          emptyIcon="time-outline"
          skeletonCount={3}
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.timerRequestNoActivity,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          {activities.length === 0 ? (
            <EmptyState icon="time-outline" title={m.timerRequestNoActivity} />
          ) : (
            <View style={{ gap: theme.space['2'] }}>
              {activities.map((item) => {
                const actorName = actorDisplayName(
                  item,
                  m.timerRequestActivityUnknownUser
                );
                const safeAvatarUrl = verifyHttpsProofUrl(item.actorAvatarUrl);
                const relativeTime = formatActivityRelativeTime(
                  item.createdAt,
                  now(),
                  timeZone,
                  locale
                );

                return (
                  <Card
                    key={item.id}
                    testID={`time-request-activity-item-${item.id}`}
                  >
                    <View style={{ gap: theme.space['2'] }}>
                      <View
                        style={[styles.itemHeader, { gap: theme.space['2'] }]}
                      >
                        <Avatar
                          testID={`time-request-activity-avatar-${item.id}`}
                          name={actorName}
                          uri={safeAvatarUrl}
                          size={28}
                          tone="blue"
                        />
                        <Text
                          variant="ui-sm"
                          numberOfLines={1}
                          style={styles.flex}
                        >
                          {actorName}
                        </Text>
                        {relativeTime ? (
                          <Text variant="small" tone="muted">
                            {relativeTime}
                          </Text>
                        ) : null}
                      </View>

                      {item.actionType === 'created' ? (
                        <View style={{ gap: theme.space['1'] }}>
                          <Text variant="body-sm">
                            {m.timerRequestActivityActionCreated}
                          </Text>
                          {item.createdTitle ? (
                            <Text variant="small" tone="muted">
                              {`${m.timerRequestActivityTitleLabel}: ${item.createdTitle}`}
                            </Text>
                          ) : null}
                        </View>
                      ) : null}

                      {item.actionType === 'status_changed' ? (
                        <View style={{ gap: theme.space['2'] }}>
                          <Text variant="body-sm">
                            {m.timerRequestActivityActionStatusChanged}
                          </Text>
                          <View
                            style={[
                              styles.statusRow,
                              { gap: theme.space['2'] },
                            ]}
                          >
                            {item.previousStatus ? (
                              <>
                                <Badge
                                  label={
                                    statusBadgeInfo(item.previousStatus, m)
                                      .label
                                  }
                                  tone={
                                    statusBadgeInfo(item.previousStatus, m).tone
                                  }
                                />
                                <Ionicons
                                  name="arrow-forward"
                                  size={14}
                                  color={theme.colors.mutedForeground}
                                  accessible={false}
                                  importantForAccessibility="no"
                                />
                              </>
                            ) : null}
                            {item.newStatus ? (
                              <Badge
                                label={statusBadgeInfo(item.newStatus, m).label}
                                tone={statusBadgeInfo(item.newStatus, m).tone}
                              />
                            ) : null}
                          </View>
                          {item.feedbackReason &&
                          item.feedbackReason.trim().length > 0 ? (
                            <View
                              style={[
                                styles.quoteBox,
                                {
                                  backgroundColor: theme.colors.surfaceSunken,
                                  borderColor: theme.colors.border,
                                  borderRadius: theme.radius.sm,
                                  padding: theme.space['2'],
                                },
                              ]}
                            >
                              <Text variant="small" tone="muted">
                                {`${m.timerRequestActivityFeedbackLabel}:`}
                              </Text>
                              <Text variant="body-sm">
                                {item.feedbackReason}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      ) : null}

                      {item.actionType === 'content_updated' ? (
                        <View style={{ gap: theme.space['1'] }}>
                          <Text variant="body-sm">
                            {m.timerRequestActivityActionContentUpdated}
                          </Text>
                          {item.changedFields
                            ? Object.entries(item.changedFields).map(
                                ([field, change]) => (
                                  <View
                                    key={field}
                                    style={[
                                      styles.diffRow,
                                      { gap: theme.space['1'] },
                                    ]}
                                  >
                                    <Text variant="small">
                                      {`${fieldLabel(field, m)}:`}
                                    </Text>
                                    <Text
                                      variant="small"
                                      tone="muted"
                                      strikeThrough
                                    >
                                      {formatFieldValue(
                                        change.old,
                                        field,
                                        timeZone,
                                        m.timerRequestActivityEmptyValue
                                      )}
                                    </Text>
                                    <Text variant="small" tone="muted">
                                      {'→'}
                                    </Text>
                                    <Text variant="small" tone="muted">
                                      {formatFieldValue(
                                        change.new,
                                        field,
                                        timeZone,
                                        m.timerRequestActivityEmptyValue
                                      )}
                                    </Text>
                                  </View>
                                )
                              )
                            : null}
                        </View>
                      ) : null}

                      {item.actionType === 'comment_added' ||
                      item.actionType === 'comment_updated' ||
                      item.actionType === 'comment_deleted' ? (
                        <View style={{ gap: theme.space['1.5'] }}>
                          <Text
                            variant="body-sm"
                            tone={
                              item.actionType === 'comment_deleted'
                                ? 'destructive'
                                : 'default'
                            }
                          >
                            {item.actionType === 'comment_added'
                              ? m.timerRequestActivityActionCommentAdded
                              : item.actionType === 'comment_updated'
                                ? m.timerRequestActivityActionCommentUpdated
                                : m.timerRequestActivityActionCommentDeleted}
                          </Text>
                          {item.commentContent ? (
                            <View
                              style={[
                                styles.quoteBox,
                                {
                                  backgroundColor: theme.colors.surfaceSunken,
                                  borderColor:
                                    item.actionType === 'comment_deleted'
                                      ? theme.hues.red.fill
                                      : theme.colors.border,
                                  borderRadius: theme.radius.sm,
                                  padding: theme.space['2'],
                                },
                              ]}
                            >
                              <Text
                                variant="body-sm"
                                tone={
                                  item.actionType === 'comment_deleted'
                                    ? 'muted'
                                    : 'default'
                                }
                                strikeThrough={
                                  item.actionType === 'comment_deleted'
                                }
                              >
                                {item.commentContent}
                              </Text>
                            </View>
                          ) : null}
                        </View>
                      ) : null}

                      {item.actionType === 'unknown' ? (
                        <Text variant="body-sm">
                          {m.timerRequestActivityUpdated}
                        </Text>
                      ) : null}
                    </View>
                  </Card>
                );
              })}

              {totalPages > 1 && onPageChange ? (
                <View
                  testID="time-request-activity-pagination"
                  style={[styles.paginationRow, { gap: theme.space['2'] }]}
                >
                  <Button
                    testID="time-request-activity-prev"
                    label={m.commonPrevious}
                    size="sm"
                    variant="outline"
                    disabled={page <= 1}
                    onPress={() => onPageChange(page - 1)}
                  />
                  <Text
                    testID="time-request-activity-page-info"
                    variant="small"
                    tone="muted"
                    align="center"
                    style={styles.flex}
                  >
                    {formatMessage(
                      m.timerRequestActivityPageInfo,
                      { current: page, total: totalPages },
                      locale
                    )}
                  </Text>
                  <Button
                    testID="time-request-activity-next"
                    label={m.commonNext}
                    size="sm"
                    variant="outline"
                    disabled={page >= totalPages}
                    onPress={() => onPageChange(page + 1)}
                  />
                </View>
              ) : null}
            </View>
          )}
        </ScreenStateGate>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  headerButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  itemHeader: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  statusRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  quoteBox: {
    borderWidth: 1,
    gap: 2,
  },
  diffRow: {
    flexDirection: 'row',
    alignItems: 'center',
    flexWrap: 'wrap',
  },
  paginationRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginTop: 4,
  },
});
