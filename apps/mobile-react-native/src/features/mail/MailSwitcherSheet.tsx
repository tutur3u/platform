import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  EmptyState,
  ErrorState,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  getSystemFolderIcon,
  getSystemFolderLabel,
  resolveLabelHue,
} from './organizeHelpers';
import {
  MAIL_SYSTEM_FOLDERS,
  type MailFolderRecord,
  type MailFolderSelection,
  type MailLabelRecord,
  type MailMailboxSummary,
  type MailSystemFolderKey,
} from './organizeTypes';

export interface MailSwitcherSheetProps {
  /** Account + workspace scope key; changing it resets expand state. */
  scopeKey: string;
  /** Active mailbox id; changing it resets expand state. */
  mailboxId: string | null;
  visible: boolean;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mailboxes: readonly MailMailboxSummary[];
  selection: MailFolderSelection;
  customFolders: readonly MailFolderRecord[];
  labels: readonly MailLabelRecord[];
  /** Verified management permission (`owner` or `admin`). */
  canManage?: boolean;
  readOnlySnapshot?: boolean;
  /** Disables switches while a mailbox list mutation is in flight. */
  busy?: boolean;
  onSelectMailbox: (mailboxId: string) => void;
  onSelectSystemFolder: (folder: MailSystemFolderKey) => void;
  onSelectCustomFolder: (folderId: string) => void;
  onSelectLabel: (labelId: string) => void;
  onClearFilter?: () => void;
  onManageLabels?: () => void;
  onManageFolders?: () => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function MailSwitcherSheet({
  scopeKey,
  mailboxId,
  visible,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mailboxes,
  selection,
  customFolders,
  labels,
  canManage = false,
  readOnlySnapshot = false,
  busy = false,
  onSelectMailbox,
  onSelectSystemFolder,
  onSelectCustomFolder,
  onSelectLabel,
  onClearFilter,
  onManageLabels,
  onManageFolders,
  onRetry,
  onClose,
}: MailSwitcherSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  // Matches Flutter defaults: Folders expanded, Labels collapsed (`mail_page.dart:242-243`).
  const [foldersExpanded, setFoldersExpanded] = useState(true);
  const [labelsExpanded, setLabelsExpanded] = useState(false);

  const scopeIdentity = `${scopeKey}:${mailboxId ?? 'none'}`;
  const prevScopeRef = useRef(scopeIdentity);
  const prevVisibleRef = useRef(visible);
  const wasVisible = prevVisibleRef.current;

  useEffect(() => {
    prevVisibleRef.current = visible;
  }, [visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeIdentity) return;
    prevScopeRef.current = scopeIdentity;
    setFoldersExpanded(true);
    setLabelsExpanded(false);
    if (wasVisible && visible) {
      onClose();
    }
  }, [onClose, scopeIdentity, visible, wasVisible]);

  const activeMailbox = useMemo(
    () => mailboxes.find((box) => box.id === mailboxId) ?? null,
    [mailboxId, mailboxes]
  );

  const visibleCustomFolders = useMemo(
    () =>
      customFolders.filter(
        (folder) => folder.kind !== 'system' && folder.name.trim().length > 0
      ),
    [customFolders]
  );

  const canShowManage =
    status !== 'no-permission' &&
    canManage &&
    !readOnlySnapshot &&
    Boolean(onManageLabels || onManageFolders);

  const hasSavedContent = mailboxes.length > 0;
  const effectiveStatus: ScreenStatus =
    status === 'ready' && !hasSavedContent ? 'empty' : status;

  const sheetTitle = status === 'no-permission' ? m.mailTitle : m.mailFolders;

  const renderCollapsibleHeading = (params: {
    testID: string;
    label: string;
    count?: number;
    expanded: boolean;
    onToggle: () => void;
  }) => (
    <Pressable
      testID={params.testID}
      accessibilityRole="button"
      accessibilityLabel={params.label}
      accessibilityState={{ expanded: params.expanded }}
      onPress={params.onToggle}
      style={({ pressed }) => [
        styles.sectionToggle,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['2'],
          borderRadius: theme.radius.md,
          backgroundColor: pressed ? theme.colors.hover : 'transparent',
        },
      ]}
    >
      <Text variant="label" tone="muted" style={styles.sectionToggleLabel}>
        {params.label}
      </Text>
      {params.count !== undefined && params.count > 0 ? (
        <Badge label={String(params.count)} tone="neutral" calm />
      ) : null}
      <Ionicons
        name={params.expanded ? 'chevron-down' : 'chevron-forward'}
        size={16}
        color={theme.colors.mutedForeground}
        accessible={false}
        importantForAccessibility="no"
      />
    </Pressable>
  );

  const renderBody = () => {
    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="mail-switcher-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    if (
      offline &&
      !hasSavedContent &&
      (effectiveStatus === 'empty' || effectiveStatus === 'error')
    ) {
      return (
        <EmptyState
          testID="mail-switcher-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.screenOfflineTitle}
          description={m.screenOfflineDescription}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    if (effectiveStatus === 'loading' && !(offline && hasSavedContent)) {
      return <SkeletonRows count={5} loadingLabel={m.commonLoading} />;
    }

    if (effectiveStatus === 'error' && !(offline && hasSavedContent)) {
      return (
        <ErrorState
          testID="mail-switcher-error"
          title={m.mailLoadFailed}
          description={m.mailLoadFailedDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (effectiveStatus === 'empty') {
      return (
        <EmptyState
          testID="mail-switcher-empty"
          icon="mail-outline"
          tone="blue"
          title={m.mailNoMailboxes}
          actionLabel={onRetry ? m.commonRetry : undefined}
          onAction={onRetry}
        />
      );
    }

    const activeUnread =
      typeof activeMailbox?.unreadCount === 'number' &&
      activeMailbox.unreadCount > 0
        ? activeMailbox.unreadCount
        : null;

    const hasActiveFilter =
      selection.customFolderId !== null || selection.labelId !== null;

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="mail-switcher-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {errorBanner ? (
          <Banner
            testID="mail-switcher-error-banner"
            tone="error"
            title={errorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        <Section title={m.mailMailbox}>
          {mailboxes.map((box, idx) => {
            const selected = box.id === mailboxId;
            const inactive =
              box.status !== undefined && box.status !== 'active';
            const unread =
              typeof box.unreadCount === 'number' && box.unreadCount > 0
                ? box.unreadCount
                : null;
            return (
              <ListRow
                key={box.id}
                testID={`mail-switcher-mailbox-${box.id}`}
                title={box.address}
                subtitle={
                  box.displayName && box.displayName !== box.address
                    ? box.displayName
                    : undefined
                }
                leadingIcon="at-outline"
                selected={selected}
                disabled={busy}
                divider={idx < mailboxes.length - 1}
                trailing={
                  <View style={[styles.trailing, { gap: theme.space['2'] }]}>
                    {inactive ? (
                      <Badge
                        testID={`mail-switcher-mailbox-inactive-${box.id}`}
                        label={m.mailMailboxInactive}
                        tone="orange"
                        calm
                      />
                    ) : null}
                    {unread !== null ? (
                      <Badge label={String(unread)} tone="primary" />
                    ) : null}
                    {selected ? (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : null}
                  </View>
                }
                accessibilityLabel={
                  unread !== null
                    ? `${box.address}, ${formatMessage(
                        m.mailUnreadCount,
                        { count: unread },
                        locale
                      )}`
                    : box.address
                }
                onPress={() => {
                  if (busy) return;
                  if (box.id !== mailboxId) {
                    onSelectMailbox(box.id);
                  }
                  onClose();
                }}
              />
            );
          })}
        </Section>

        <View style={{ gap: theme.space['1'] }}>
          {renderCollapsibleHeading({
            testID: 'mail-switcher-folders-toggle',
            label: m.mailFolders,
            expanded: foldersExpanded,
            onToggle: () => setFoldersExpanded((prev) => !prev),
          })}

          {foldersExpanded ? (
            <Section grouped>
              {MAIL_SYSTEM_FOLDERS.map((folderKey, idx) => {
                const label = getSystemFolderLabel(folderKey, m);
                const selected =
                  selection.systemFolder === folderKey &&
                  selection.customFolderId === null &&
                  selection.labelId === null;
                const count = folderKey === 'inbox' ? activeUnread : null;
                const totalRows =
                  MAIL_SYSTEM_FOLDERS.length + visibleCustomFolders.length;
                return (
                  <ListRow
                    key={folderKey}
                    testID={`mail-switcher-folder-${folderKey}`}
                    title={label}
                    leadingIcon={getSystemFolderIcon(folderKey)}
                    selected={selected}
                    disabled={busy}
                    divider={idx < totalRows - 1}
                    trailing={
                      <View
                        style={[styles.trailing, { gap: theme.space['2'] }]}
                      >
                        {count !== null ? (
                          <Badge
                            testID="mail-switcher-inbox-unread"
                            label={String(count)}
                            tone="primary"
                          />
                        ) : null}
                        {selected ? (
                          <Ionicons
                            name="checkmark"
                            size={18}
                            color={theme.colors.primary}
                            accessible={false}
                            importantForAccessibility="no"
                          />
                        ) : null}
                      </View>
                    }
                    accessibilityLabel={
                      count !== null
                        ? `${label}, ${formatMessage(
                            m.mailUnreadCount,
                            { count },
                            locale
                          )}`
                        : label
                    }
                    onPress={() => {
                      if (busy) return;
                      if (!selected) {
                        onSelectSystemFolder(folderKey);
                      }
                      onClose();
                    }}
                  />
                );
              })}

              {visibleCustomFolders.map((folder, idx) => {
                const selected = selection.customFolderId === folder.id;
                return (
                  <ListRow
                    key={folder.id}
                    testID={`mail-switcher-custom-folder-${folder.id}`}
                    title={folder.name}
                    leadingIcon="folder-outline"
                    selected={selected}
                    disabled={busy}
                    divider={idx < visibleCustomFolders.length - 1}
                    trailing={
                      selected ? (
                        <Ionicons
                          name="checkmark"
                          size={18}
                          color={theme.colors.primary}
                          accessible={false}
                          importantForAccessibility="no"
                        />
                      ) : undefined
                    }
                    onPress={() => {
                      if (busy) return;
                      if (!selected) {
                        onSelectCustomFolder(folder.id);
                      }
                      onClose();
                    }}
                  />
                );
              })}
            </Section>
          ) : null}
        </View>

        <View style={{ gap: theme.space['1'] }}>
          {renderCollapsibleHeading({
            testID: 'mail-switcher-labels-toggle',
            label: m.mailLabels,
            count: labels.length,
            expanded: labelsExpanded,
            onToggle: () => setLabelsExpanded((prev) => !prev),
          })}

          {labelsExpanded ? (
            labels.length === 0 && !hasActiveFilter ? (
              <View
                style={{
                  paddingHorizontal: theme.space['2'],
                  paddingVertical: theme.space['2'],
                }}
              >
                <Text
                  testID="mail-switcher-no-labels"
                  variant="body-sm"
                  tone="muted"
                >
                  {m.mailNoCustomLabels}
                </Text>
              </View>
            ) : (
              <Section grouped>
                {hasActiveFilter && onClearFilter ? (
                  <ListRow
                    testID="mail-switcher-clear-filter"
                    title={m.mailAllLabels}
                    leadingIcon="layers-outline"
                    disabled={busy}
                    divider={labels.length > 0}
                    onPress={() => {
                      if (busy) return;
                      onClearFilter();
                      onClose();
                    }}
                  />
                ) : null}
                {labels.map((label, idx) => {
                  const selected = selection.labelId === label.id;
                  const hue = resolveLabelHue(label.color);
                  return (
                    <ListRow
                      key={label.id}
                      testID={`mail-switcher-label-${label.id}`}
                      title={label.name}
                      selected={selected}
                      disabled={busy}
                      divider={idx < labels.length - 1}
                      leading={
                        <View
                          accessible={false}
                          style={[
                            styles.dotWrap,
                            {
                              backgroundColor: theme.hues[hue].calm,
                              borderRadius: theme.radius.md,
                            },
                          ]}
                        >
                          <View
                            style={[
                              styles.colorDot,
                              { backgroundColor: theme.hues[hue].ink },
                            ]}
                          />
                        </View>
                      }
                      trailing={
                        selected ? (
                          <Ionicons
                            name="checkmark"
                            size={18}
                            color={theme.colors.primary}
                            accessible={false}
                            importantForAccessibility="no"
                          />
                        ) : undefined
                      }
                      onPress={() => {
                        if (busy) return;
                        if (!selected) {
                          onSelectLabel(label.id);
                        }
                        onClose();
                      }}
                    />
                  );
                })}
              </Section>
            )
          ) : null}
        </View>

        {canShowManage ? (
          <Section title={m.mailSettingsOrganizeGroup}>
            {onManageLabels ? (
              <ListRow
                testID="mail-switcher-manage-labels"
                title={m.mailManageLabels}
                leadingIcon="pricetag-outline"
                showChevron
                disabled={busy}
                divider={Boolean(onManageFolders)}
                onPress={() => {
                  if (busy) return;
                  onClose();
                  onManageLabels();
                }}
              />
            ) : null}
            {onManageFolders ? (
              <ListRow
                testID="mail-switcher-manage-folders"
                title={m.mailManageFolders}
                leadingIcon="folder-outline"
                showChevron
                disabled={busy}
                onPress={() => {
                  if (busy) return;
                  onClose();
                  onManageFolders();
                }}
              />
            ) : null}
          </Section>
        ) : null}
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={busy}
      testID="mail-switcher-sheet"
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  sectionToggle: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
  },
  sectionToggleLabel: {
    flex: 1,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dotWrap: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  colorDot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});
