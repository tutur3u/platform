import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  ListRow,
  Section,
  SkeletonRows,
  Switch,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  ProfileActionResult,
  ProfileSharedActivityMember,
  ProfileSharedActivityStats,
} from './partsTypes';
import {
  filterVisibleSharedMembers,
  isActionFailureResult,
  resolveActionFailureMessage,
} from './profilePartsLogic';
import { SharedActivitySheet } from './SharedActivitySheet';

export interface WorkspaceActivitySectionProps {
  /** Required account + workspace scope key; closes dialogs/sheets and ignores late answers on change. */
  scopeKey: string;
  workspaceName: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  /** Server-reported sharing state for the current actor in this workspace. */
  sharing: boolean;
  members: readonly ProfileSharedActivityMember[];
  hasMore?: boolean;
  loadingMore?: boolean;
  /** Permission to view shared activity in this workspace. */
  canViewSharedActivity?: boolean;
  /** Permission to change the actor's own activity sharing setting. */
  canToggleSharing?: boolean;
  locale?: Locale;
  now?: Date;
  timeZone?: string;
  onSetSharing?: (
    sharing: boolean
  ) => ProfileActionResult | Promise<ProfileActionResult>;
  onSelectMember?: (member: ProfileSharedActivityMember) => void;
  onLoadMemberStats?: (
    memberId: string
  ) => Promise<ProfileSharedActivityStats | null>;
  onLoadMore?: () => ProfileActionResult | Promise<ProfileActionResult>;
  onRetry?: () => ProfileActionResult | Promise<ProfileActionResult>;
}

export function WorkspaceActivitySection({
  scopeKey,
  workspaceName,
  status,
  offline = false,
  errorBanner,
  sharing,
  members,
  hasMore = false,
  loadingMore = false,
  canViewSharedActivity = false,
  canToggleSharing = false,
  locale = 'en',
  now,
  timeZone,
  onSetSharing,
  onSelectMember,
  onLoadMemberStats,
  onLoadMore,
  onRetry,
}: WorkspaceActivitySectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmEnable, setConfirmEnable] = useState(false);
  const [savingSharing, setSavingSharing] = useState(false);
  const [optimisticSharing, setOptimisticSharing] = useState<boolean | null>(
    null
  );
  const [localLoadingMore, setLocalLoadingMore] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const [selectedMember, setSelectedMember] =
    useState<ProfileSharedActivityMember | null>(null);

  const generationRef = useRef(0);
  const savingRef = useRef(false);
  const loadingMoreRef = useRef(false);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Reset all transient state, close open dialogs/sheets, and fence late answers on scope change.
  useEffect(() => {
    generationRef.current += 1;
    savingRef.current = false;
    loadingMoreRef.current = false;
    setConfirmEnable(false);
    setSavingSharing(false);
    setOptimisticSharing(null);
    setLocalLoadingMore(false);
    setLocalError(null);
    setSelectedMember(null);
  }, [scopeKey]);

  // Close open dialogs/sheets and fence late answers when permission is lost.
  useEffect(() => {
    if (status === 'no-permission' || !canViewSharedActivity) {
      generationRef.current += 1;
      savingRef.current = false;
      loadingMoreRef.current = false;
      setConfirmEnable(false);
      setSavingSharing(false);
      setOptimisticSharing(null);
      setLocalLoadingMore(false);
      setLocalError(null);
      setSelectedMember(null);
      return;
    }
    if (!canToggleSharing) {
      setConfirmEnable(false);
    }
  }, [status, canViewSharedActivity, canToggleSharing]);

  // Reconcile optimistic value once server prop updates.
  useEffect(() => {
    if (!savingRef.current) {
      setOptimisticSharing(null);
    }
  }, [sharing]);

  const effectiveSharing = optimisticSharing ?? sharing;
  const visibleMembers = useMemo(
    () => filterVisibleSharedMembers(members),
    [members]
  );

  // Close sheet if the currently open member is no longer in the visible shared list.
  useEffect(() => {
    if (
      selectedMember &&
      !visibleMembers.some((member) => member.id === selectedMember.id)
    ) {
      setSelectedMember(null);
    }
  }, [selectedMember, visibleMembers]);

  const commitSharingChange = useCallback(
    (nextValue: boolean) => {
      if (!onSetSharing || savingRef.current) return;
      const generation = generationRef.current;
      savingRef.current = true;
      setSavingSharing(true);
      setOptimisticSharing(nextValue);
      setLocalError(null);

      let result: ProfileActionResult | Promise<ProfileActionResult>;
      try {
        result = onSetSharing(nextValue);
      } catch (error: unknown) {
        savingRef.current = false;
        if (mountedRef.current && generationRef.current === generation) {
          setSavingSharing(false);
          // Revert back to server's sharing value on failure.
          setOptimisticSharing(null);
          setLocalError(
            resolveActionFailureMessage(error, m.commonSomethingWentWrong)
          );
        }
        return;
      }

      if (result && 'then' in result) {
        Promise.resolve(result).then(
          (resolved) => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            savingRef.current = false;
            setSavingSharing(false);
            if (isActionFailureResult(resolved)) {
              // Revert back to server's sharing value on failure.
              setOptimisticSharing(null);
              setLocalError(
                resolved.message?.trim() || m.commonSomethingWentWrong
              );
            } else {
              setOptimisticSharing(null);
            }
          },
          (error: unknown) => {
            if (!mountedRef.current || generationRef.current !== generation) {
              return;
            }
            savingRef.current = false;
            setSavingSharing(false);
            // Revert back to server's sharing value on failure.
            setOptimisticSharing(null);
            setLocalError(
              resolveActionFailureMessage(error, m.commonSomethingWentWrong)
            );
          }
        );
      } else {
        savingRef.current = false;
        if (mountedRef.current && generationRef.current === generation) {
          setSavingSharing(false);
          if (isActionFailureResult(result)) {
            setOptimisticSharing(null);
            setLocalError(result.message?.trim() || m.commonSomethingWentWrong);
          } else {
            setOptimisticSharing(null);
          }
        }
      }
    },
    [m.commonSomethingWentWrong, onSetSharing]
  );

  const handleToggleRequest = (nextValue: boolean) => {
    if (
      !canToggleSharing ||
      !onSetSharing ||
      savingSharing ||
      status === 'loading' ||
      status === 'error'
    ) {
      return;
    }
    if (nextValue) {
      setConfirmEnable(true);
      return;
    }
    commitSharingChange(false);
  };

  const handleLoadMore = useCallback(() => {
    if (
      !onLoadMore ||
      loadingMore ||
      localLoadingMore ||
      loadingMoreRef.current
    ) {
      return;
    }
    const generation = generationRef.current;
    loadingMoreRef.current = true;
    setLocalLoadingMore(true);
    setLocalError(null);

    let result: ProfileActionResult | Promise<ProfileActionResult>;
    try {
      result = onLoadMore();
    } catch (error: unknown) {
      loadingMoreRef.current = false;
      if (mountedRef.current && generationRef.current === generation) {
        setLocalLoadingMore(false);
        setLocalError(
          resolveActionFailureMessage(error, m.commonSomethingWentWrong)
        );
      }
      return;
    }

    if (result && 'then' in result) {
      Promise.resolve(result).then(
        (resolved) => {
          if (!mountedRef.current || generationRef.current !== generation) {
            return;
          }
          loadingMoreRef.current = false;
          setLocalLoadingMore(false);
          if (isActionFailureResult(resolved)) {
            setLocalError(
              resolved.message?.trim() || m.commonSomethingWentWrong
            );
          }
        },
        (error: unknown) => {
          if (!mountedRef.current || generationRef.current !== generation) {
            return;
          }
          loadingMoreRef.current = false;
          setLocalLoadingMore(false);
          setLocalError(
            resolveActionFailureMessage(error, m.commonSomethingWentWrong)
          );
        }
      );
    } else {
      loadingMoreRef.current = false;
      if (mountedRef.current && generationRef.current === generation) {
        setLocalLoadingMore(false);
        if (isActionFailureResult(result)) {
          setLocalError(result.message?.trim() || m.commonSomethingWentWrong);
        }
      }
    }
  }, [loadingMore, localLoadingMore, m.commonSomethingWentWrong, onLoadMore]);

  const handleRetry = useCallback(() => {
    if (!onRetry) return;
    const generation = generationRef.current;
    setLocalError(null);
    Promise.resolve()
      .then(() => onRetry())
      .then(
        (resolved) => {
          if (!mountedRef.current || generationRef.current !== generation) {
            return;
          }
          if (isActionFailureResult(resolved)) {
            setLocalError(
              resolved.message?.trim() || m.commonSomethingWentWrong
            );
          }
        },
        (error: unknown) => {
          if (!mountedRef.current || generationRef.current !== generation) {
            return;
          }
          setLocalError(
            resolveActionFailureMessage(error, m.commonSomethingWentWrong)
          );
        }
      );
  }, [m.commonSomethingWentWrong, onRetry]);

  const handlePressMember = (member: ProfileSharedActivityMember) => {
    onSelectMember?.(member);
    if (onLoadMemberStats) {
      setSelectedMember(member);
    }
  };

  // No-permission state shows only the general area title and no workspace/member details.
  if (status === 'no-permission' || !canViewSharedActivity) {
    return (
      <Section title={m.profileWorkspaceActivity}>
        <EmptyState
          testID="workspace-activity-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      </Section>
    );
  }

  const isLoading = status === 'loading';
  const isError = status === 'error';
  const hasSavedContent = visibleMembers.length > 0 || status === 'ready';
  const toggleDisabled =
    !canToggleSharing || !onSetSharing || isLoading || savingSharing || isError;
  const activeError = errorBanner ?? localError;

  if (offline && !hasSavedContent) {
    return (
      <Section title={m.profileWorkspaceActivity}>
        <EmptyState
          testID="workspace-activity-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry ? handleRetry : undefined}
        />
      </Section>
    );
  }

  return (
    <View testID="workspace-activity-section" style={{ gap: theme.space['3'] }}>
      {offline ? (
        <Banner
          testID="workspace-activity-offline-banner"
          tone="offline"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry ? handleRetry : undefined}
        />
      ) : null}

      <Card>
        <Switch
          testID="workspace-activity-share-toggle"
          value={effectiveSharing}
          onValueChange={handleToggleRequest}
          disabled={toggleDisabled}
          label={m.profileShareActivityTitle}
          description={
            effectiveSharing
              ? formatMessage(
                  m.profileSharedWithWorkspace,
                  { workspace: workspaceName },
                  locale
                )
              : m.profilePrivateByDefault
          }
        />
      </Card>

      {isError || activeError ? (
        <Banner
          testID="workspace-activity-error"
          tone="error"
          title={activeError?.trim() || m.commonSomethingWentWrong}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry ? handleRetry : undefined}
        />
      ) : null}

      <Section title={m.profileWorkspaceActivity}>
        {isLoading && visibleMembers.length === 0 ? (
          <View style={{ padding: theme.space['3'] }}>
            <SkeletonRows count={3} loadingLabel={m.commonLoading} />
          </View>
        ) : visibleMembers.length === 0 && !isError ? (
          <View
            testID="workspace-activity-empty"
            style={{ padding: theme.space['4'] }}
          >
            <Text variant="body-sm" tone="muted">
              {m.profileNoSharedActivity}
            </Text>
          </View>
        ) : visibleMembers.length > 0 ? (
          <View>
            {visibleMembers.map((member, index) => {
              const displayName = member.name?.trim() || m.profileTitle;
              return (
                <ListRow
                  key={member.id}
                  testID={`workspace-activity-member-${member.id}`}
                  title={displayName}
                  leadingIcon="person-outline"
                  leadingTone="blue"
                  showChevron={Boolean(onSelectMember || onLoadMemberStats)}
                  divider={index < visibleMembers.length - 1}
                  accessibilityLabel={displayName}
                  onPress={
                    onSelectMember || onLoadMemberStats
                      ? () => handlePressMember(member)
                      : undefined
                  }
                />
              );
            })}
          </View>
        ) : null}
      </Section>

      {hasMore && !isLoading && onLoadMore ? (
        <View style={styles.moreWrap}>
          <Button
            testID="workspace-activity-load-more"
            label={m.profileMoreActivity}
            variant="outline"
            size="sm"
            loading={loadingMore || localLoadingMore}
            disabled={loadingMore || localLoadingMore}
            onPress={handleLoadMore}
          />
        </View>
      ) : null}

      <Dialog
        testID="workspace-activity-consent-dialog"
        visible={confirmEnable}
        title={m.profileShareActivityTitle}
        description={formatMessage(
          m.profileShareActivityConsent,
          { workspace: workspaceName },
          locale
        )}
        cancelLabel={m.commonCancel}
        confirmLabel={m.profileShareActivityTitle}
        confirmLoading={savingSharing}
        onCancel={() => setConfirmEnable(false)}
        onConfirm={() => {
          setConfirmEnable(false);
          commitSharingChange(true);
        }}
      />

      {onLoadMemberStats && selectedMember ? (
        <SharedActivitySheet
          scopeKey={scopeKey}
          memberId={selectedMember.id}
          memberName={selectedMember.name}
          visible
          offline={offline}
          locale={locale}
          now={now}
          timeZone={timeZone}
          onLoadStats={onLoadMemberStats}
          onClose={() => setSelectedMember(null)}
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  moreWrap: {
    alignItems: 'center',
  },
});
