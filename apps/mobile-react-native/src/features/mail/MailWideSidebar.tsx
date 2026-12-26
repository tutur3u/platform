import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  EmptyState,
  ErrorState,
  IconButton,
  Skeleton,
  SkeletonRows,
  Text,
  useTheme,
  type IconName,
  type ScreenStatus,
} from '../../ui';
import {
  getSystemFolderIcon,
  getSystemFolderLabel,
  resolveLabelHue,
} from './organizeHelpers';
import type { MailSystemFolderKey } from './organizeTypes';
import {
  MailSidebarMailboxSheet,
  MailSidebarNavRow,
  MailSidebarRailContent,
  MailSidebarSectionToggle,
} from './MailWideSidebarParts';
import {
  filterVisibleCustomFolders,
  filterVisibleLabels,
  filterVisibleMailboxes,
  filterVisibleSystemFolders,
  MAIL_SIDEBAR_EXPANDED_WIDTH,
  MAIL_SIDEBAR_RAIL_WIDTH,
  resolveMailSidebarMode,
  sanitizeMailError,
} from './restHelpers';
import type {
  MailSidebarFolder,
  MailSidebarLabel,
  MailSidebarMailbox,
  MailSidebarMode,
  MailSidebarSelection,
} from './restTypes';

export interface MailWideSidebarProps {
  /** Account + workspace scope key; changing it resets expand and picker state. */
  scopeKey: string;
  mailboxId: string | null;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Viewport/body width used to resolve expanded (208), rail (48), or hidden (0). */
  containerWidth?: number;
  /** Optional explicit layout mode override. */
  mode?: MailSidebarMode;
  mailboxes: readonly MailSidebarMailbox[];
  selection: MailSidebarSelection;
  customFolders: readonly MailSidebarFolder[];
  labels: readonly MailSidebarLabel[];
  /** Verified send permission for the active mailbox. */
  canSend?: boolean;
  readOnlySnapshot?: boolean;
  busy?: boolean;
  onCompose?: () => void;
  onSelectMailbox: (mailboxId: string) => void;
  onSelectSystemFolder: (folder: MailSystemFolderKey) => void;
  onSelectCustomFolder: (folderId: string) => void;
  onSelectLabel: (labelId: string) => void;
  onOpenMailboxPicker?: () => void;
  onOpenFilter?: () => void;
  onRetry?: () => void;
}

export function MailWideSidebar({
  scopeKey,
  mailboxId,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  containerWidth,
  mode,
  mailboxes,
  selection,
  customFolders,
  labels,
  canSend = false,
  readOnlySnapshot = false,
  busy = false,
  onCompose,
  onSelectMailbox,
  onSelectSystemFolder,
  onSelectCustomFolder,
  onSelectLabel,
  onOpenMailboxPicker,
  onOpenFilter,
  onRetry,
}: MailWideSidebarProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const resolvedMode: MailSidebarMode =
    mode ??
    (containerWidth !== undefined
      ? resolveMailSidebarMode(containerWidth)
      : 'expanded');

  // Matches Flutter defaults: Folders expanded, Labels collapsed (`mail_page.dart:242-243`).
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [labelsExpanded, setLabelsExpanded] = useState(false);
  const [mailboxPickerOpen, setMailboxPickerOpen] = useState(false);

  const scopeIdentity = `${scopeKey}:${mailboxId ?? 'none'}`;
  useEffect(() => {
    setFoldersExpanded(true);
    setLabelsExpanded(false);
    setMailboxPickerOpen(false);
  }, [scopeIdentity]);

  const visibleMailboxes = useMemo(
    () => filterVisibleMailboxes(mailboxes),
    [mailboxes]
  );

  const activeMailbox = useMemo(
    () => visibleMailboxes.find((box) => box.id === mailboxId) ?? null,
    [mailboxId, visibleMailboxes]
  );

  const visibleSystemFolders = useMemo(
    () => filterVisibleSystemFolders(activeMailbox),
    [activeMailbox]
  );

  const visibleCustomFolders = useMemo(
    () => (activeMailbox ? filterVisibleCustomFolders(customFolders) : []),
    [activeMailbox, customFolders]
  );

  const visibleLabels = useMemo(
    () => (activeMailbox ? filterVisibleLabels(labels) : []),
    [activeMailbox, labels]
  );

  if (resolvedMode === 'hidden') {
    return null;
  }

  const sidebarWidth =
    resolvedMode === 'expanded'
      ? MAIL_SIDEBAR_EXPANDED_WIDTH
      : MAIL_SIDEBAR_RAIL_WIDTH;

  const containerStyle = [
    styles.container,
    {
      width: sidebarWidth,
      backgroundColor: theme.colors.background,
      borderRightColor: theme.colors.border,
    },
  ];

  const renderRailState = (params: {
    testID: string;
    icon: IconName;
    accessibilityLabel: string;
    showRetry?: boolean;
  }) => (
    <View
      testID={params.testID}
      style={[
        containerStyle,
        styles.railState,
        { paddingVertical: theme.space['3'], gap: theme.space['2'] },
      ]}
    >
      <View
        accessible
        accessibilityLabel={params.accessibilityLabel}
        style={styles.railIconBox}
      >
        <Ionicons
          name={params.icon}
          size={20}
          color={theme.colors.mutedForeground}
          accessible={false}
          importantForAccessibility="no"
        />
      </View>
      {params.showRetry && onRetry ? (
        <IconButton
          testID="mail-wide-sidebar-rail-retry"
          icon="refresh-outline"
          accessibilityLabel={m.commonRetry}
          onPress={onRetry}
        />
      ) : null}
    </View>
  );

  if (status === 'no-permission') {
    if (resolvedMode === 'rail') {
      return renderRailState({
        testID: 'mail-wide-sidebar-no-permission',
        icon: 'lock-closed-outline',
        accessibilityLabel: m.mailTitle,
      });
    }
    return (
      <View testID="mail-wide-sidebar-no-permission" style={containerStyle}>
        <EmptyState
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      </View>
    );
  }

  const hasSavedContent = visibleMailboxes.length > 0;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  if (
    offline &&
    !hasSavedContent &&
    (effectiveStatus === 'empty' || effectiveStatus === 'error')
  ) {
    if (resolvedMode === 'rail') {
      return renderRailState({
        testID: 'mail-wide-sidebar-offline',
        icon: 'cloud-offline-outline',
        accessibilityLabel: m.screenOfflineTitle,
        showRetry: true,
      });
    }
    return (
      <View testID="mail-wide-sidebar-offline" style={containerStyle}>
        <EmptyState
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      </View>
    );
  }

  if (effectiveStatus === 'loading' && !(offline && hasSavedContent)) {
    if (resolvedMode === 'rail') {
      return (
        <View
          testID="mail-wide-sidebar-loading"
          accessible
          accessibilityLabel={m.commonLoading}
          style={[
            containerStyle,
            styles.railState,
            { paddingVertical: theme.space['3'], gap: theme.space['2'] },
          ]}
        >
          <Skeleton width={28} height={28} radius={theme.radius.md} />
          <Skeleton width={28} height={28} radius={theme.radius.md} />
          <Skeleton width={28} height={28} radius={theme.radius.md} />
        </View>
      );
    }
    return (
      <View
        testID="mail-wide-sidebar-loading"
        style={[containerStyle, { padding: theme.space['2'] }]}
      >
        <SkeletonRows count={5} loadingLabel={m.commonLoading} />
      </View>
    );
  }

  if (effectiveStatus === 'error' && !(offline && hasSavedContent)) {
    if (resolvedMode === 'rail') {
      return renderRailState({
        testID: 'mail-wide-sidebar-error',
        icon: 'alert-circle-outline',
        accessibilityLabel: m.mailLoadFailed,
        showRetry: true,
      });
    }
    return (
      <View testID="mail-wide-sidebar-error" style={containerStyle}>
        <ErrorState
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      </View>
    );
  }

  if (effectiveStatus === 'empty') {
    if (resolvedMode === 'rail') {
      return renderRailState({
        testID: 'mail-wide-sidebar-empty',
        icon: 'mail-outline',
        accessibilityLabel: m.mailNoMailboxes,
        showRetry: true,
      });
    }
    return (
      <View testID="mail-wide-sidebar-empty" style={containerStyle}>
        <EmptyState
          icon="mail-outline"
          tone="blue"
          title={m.mailNoMailboxes}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      </View>
    );
  }

  const mailboxLabel = activeMailbox?.address ?? m.mailMailbox;
  const activeUnread =
    typeof activeMailbox?.unreadCount === 'number' &&
    activeMailbox.unreadCount > 0
      ? activeMailbox.unreadCount
      : null;

  const canShowCompose =
    canSend &&
    !readOnlySnapshot &&
    activeMailbox !== null &&
    (activeMailbox.status === undefined || activeMailbox.status === 'active') &&
    Boolean(onCompose);

  const handleOpenMailbox = () => {
    if (busy || visibleMailboxes.length === 0) return;
    if (onOpenMailboxPicker) {
      onOpenMailboxPicker();
    } else {
      setMailboxPickerOpen(true);
    }
  };

  const safeErrorBanner = errorBanner
    ? sanitizeMailError(errorBanner, m.mailActionFailed)
    : null;

  if (resolvedMode === 'rail') {
    return (
      <View testID="mail-wide-sidebar-rail" style={containerStyle}>
        <MailSidebarRailContent
          canShowCompose={canShowCompose}
          mailboxLabel={mailboxLabel}
          hasMailboxes={visibleMailboxes.length > 0}
          visibleSystemFolders={visibleSystemFolders}
          hasFilters={
            visibleCustomFolders.length > 0 || visibleLabels.length > 0
          }
          selection={selection}
          busy={busy}
          m={m}
          onCompose={onCompose}
          onOpenMailbox={handleOpenMailbox}
          onSelectSystemFolder={onSelectSystemFolder}
          onOpenFilter={onOpenFilter}
        />
        <MailSidebarMailboxSheet
          visible={mailboxPickerOpen}
          mailboxId={mailboxId}
          mailboxes={visibleMailboxes}
          busy={busy}
          m={m}
          onSelectMailbox={onSelectMailbox}
          onClose={() => setMailboxPickerOpen(false)}
        />
      </View>
    );
  }

  return (
    <View testID="mail-wide-sidebar" style={containerStyle}>
      <ScrollView
        contentContainerStyle={{
          padding: theme.space['2'],
          gap: theme.space['2'],
        }}
      >
        {offline ? (
          <Banner
            testID="mail-wide-sidebar-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
          />
        ) : null}

        {safeErrorBanner ? (
          <Banner
            testID="mail-wide-sidebar-error-banner"
            tone="error"
            title={safeErrorBanner}
          />
        ) : null}

        {canShowCompose && onCompose ? (
          <Button
            testID="mail-sidebar-compose"
            label={m.mailCompose}
            icon="create-outline"
            fullWidth
            disabled={busy}
            onPress={onCompose}
          />
        ) : null}

        <Pressable
          testID="mail-sidebar-mailbox"
          disabled={busy || visibleMailboxes.length === 0}
          accessibilityRole="button"
          accessibilityLabel={mailboxLabel}
          accessibilityState={{
            disabled: busy || visibleMailboxes.length === 0,
          }}
          onPress={handleOpenMailbox}
          style={({ pressed }) => [
            styles.mailboxRow,
            {
              minHeight: theme.mobile.touchTarget,
              paddingHorizontal: theme.space['2'] + theme.space['0.5'],
              borderRadius: theme.radius.md,
              backgroundColor: pressed ? theme.colors.hover : 'transparent',
              opacity: busy || visibleMailboxes.length === 0 ? 0.45 : 1,
            },
          ]}
        >
          <Ionicons
            name="at-outline"
            size={16}
            color={theme.colors.foreground}
            accessible={false}
            importantForAccessibility="no"
          />
          <Text variant="ui-sm" numberOfLines={1} style={styles.flexText}>
            {mailboxLabel}
          </Text>
          <Ionicons
            name="chevron-down"
            size={14}
            color={theme.colors.mutedForeground}
            accessible={false}
            importantForAccessibility="no"
          />
        </Pressable>

        {activeMailbox ? (
          <>
            <MailSidebarSectionToggle
              testID="mail-sidebar-section-folders"
              label={m.mailFolders}
              expanded={foldersExpanded}
              onToggle={() => setFoldersExpanded((prev) => !prev)}
            />

            {foldersExpanded ? (
              <View style={{ gap: 2 }}>
                {visibleSystemFolders.map((folderKey) => {
                  const label = getSystemFolderLabel(folderKey, m);
                  const selected =
                    selection.systemFolder === folderKey &&
                    selection.customFolderId === null &&
                    selection.labelId === null;
                  const count = folderKey === 'inbox' ? activeUnread : null;
                  return (
                    <MailSidebarNavRow
                      key={folderKey}
                      testID={`mail-sidebar-folder-${folderKey}`}
                      label={label}
                      accessibilityLabel={
                        count !== null
                          ? `${label}, ${formatMessage(
                              m.mailUnreadCount,
                              { count },
                              locale
                            )}`
                          : label
                      }
                      icon={getSystemFolderIcon(folderKey)}
                      badgeCount={count}
                      badgeTestID="mail-sidebar-inbox-unread"
                      selected={selected}
                      disabled={busy}
                      onPress={() => {
                        if (!busy && !selected) {
                          onSelectSystemFolder(folderKey);
                        }
                      }}
                    />
                  );
                })}

                {visibleCustomFolders.map((folder) => {
                  const selected = selection.customFolderId === folder.id;
                  return (
                    <MailSidebarNavRow
                      key={folder.id}
                      testID={`mail-sidebar-custom-folder-${folder.id}`}
                      label={folder.name}
                      icon="folder-outline"
                      selected={selected}
                      disabled={busy}
                      onPress={() => {
                        if (!busy && !selected) {
                          onSelectCustomFolder(folder.id);
                        }
                      }}
                    />
                  );
                })}
              </View>
            ) : null}

            <MailSidebarSectionToggle
              testID="mail-sidebar-section-labels"
              label={m.mailLabels}
              expanded={labelsExpanded}
              count={visibleLabels.length}
              countTestID="mail-sidebar-labels-count"
              onToggle={() => setLabelsExpanded((prev) => !prev)}
            />

            {labelsExpanded ? (
              visibleLabels.length === 0 ? (
                <View
                  style={{
                    paddingHorizontal: theme.space['2'] + theme.space['0.5'],
                    paddingVertical: theme.space['1'],
                  }}
                >
                  <Text
                    testID="mail-sidebar-no-labels"
                    variant="small"
                    tone="muted"
                  >
                    {m.mailNoCustomLabels}
                  </Text>
                </View>
              ) : (
                <View style={{ gap: 2 }}>
                  {visibleLabels.map((label) => {
                    const selected = selection.labelId === label.id;
                    const hue = resolveLabelHue(label.color);
                    return (
                      <MailSidebarNavRow
                        key={label.id}
                        testID={`mail-sidebar-label-${label.id}`}
                        label={label.name}
                        dotColor={theme.hues[hue].ink}
                        selected={selected}
                        disabled={busy}
                        onPress={() => {
                          if (!busy && !selected) {
                            onSelectLabel(label.id);
                          }
                        }}
                      />
                    );
                  })}
                </View>
              )
            ) : null}
          </>
        ) : null}
      </ScrollView>

      <MailSidebarMailboxSheet
        visible={mailboxPickerOpen}
        mailboxId={mailboxId}
        mailboxes={visibleMailboxes}
        busy={busy}
        m={m}
        onSelectMailbox={onSelectMailbox}
        onClose={() => setMailboxPickerOpen(false)}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    borderRightWidth: StyleSheet.hairlineWidth,
  },
  railState: {
    alignItems: 'center',
  },
  railIconBox: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mailboxRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  flexText: {
    flex: 1,
  },
});
