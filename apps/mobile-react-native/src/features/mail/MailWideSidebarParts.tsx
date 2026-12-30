import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import type { Messages } from '../../l10n';
import {
  Badge,
  IconButton,
  ListRow,
  Section,
  Sheet,
  Text,
  useTheme,
  type IconName,
} from '../../ui';
import { getSystemFolderIcon, getSystemFolderLabel } from './organizeHelpers';
import type { MailSystemFolderKey } from './organizeTypes';
import type { MailSidebarMailbox, MailSidebarSelection } from './restTypes';

export interface MailSidebarSectionToggleProps {
  testID: string;
  label: string;
  expanded: boolean;
  count?: number;
  countTestID?: string;
  onToggle: () => void;
}

export function MailSidebarSectionToggle({
  testID,
  label,
  expanded,
  count,
  countTestID,
  onToggle,
}: MailSidebarSectionToggleProps) {
  const theme = useTheme();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ expanded }}
      onPress={onToggle}
      style={({ pressed }) => [
        styles.headingRow,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['2'],
          borderRadius: theme.radius.md,
          backgroundColor: pressed ? theme.colors.hover : 'transparent',
        },
      ]}
    >
      <Text variant="label" tone="muted" style={styles.flexText}>
        {label}
      </Text>
      {count !== undefined && count > 0 ? (
        <Badge testID={countTestID} label={String(count)} tone="neutral" calm />
      ) : null}
      <Ionicons
        name={expanded ? 'chevron-down' : 'chevron-forward'}
        size={14}
        color={theme.colors.mutedForeground}
        accessible={false}
        importantForAccessibility="no"
      />
    </Pressable>
  );
}

export interface MailSidebarNavRowProps {
  testID: string;
  label: string;
  accessibilityLabel?: string;
  icon?: IconName;
  dotColor?: string;
  badgeCount?: number | null;
  badgeTestID?: string;
  selected?: boolean;
  disabled?: boolean;
  onPress: () => void;
}

export function MailSidebarNavRow({
  testID,
  label,
  accessibilityLabel,
  icon,
  dotColor,
  badgeCount,
  badgeTestID,
  selected = false,
  disabled = false,
  onPress,
}: MailSidebarNavRowProps) {
  const theme = useTheme();
  return (
    <Pressable
      testID={testID}
      disabled={disabled}
      accessibilityRole="button"
      accessibilityLabel={accessibilityLabel ?? label}
      accessibilityState={{ selected, disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.navRow,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['2'] + theme.space['0.5'],
          borderRadius: theme.radius.md,
          backgroundColor: selected
            ? theme.colors.accent
            : pressed
              ? theme.colors.hover
              : 'transparent',
          opacity: disabled ? 0.45 : 1,
        },
      ]}
    >
      {dotColor ? (
        <View
          accessible={false}
          style={[styles.dot, { backgroundColor: dotColor }]}
        />
      ) : icon ? (
        <Ionicons
          name={icon}
          size={16}
          color={theme.colors.foreground}
          accessible={false}
          importantForAccessibility="no"
        />
      ) : null}
      <Text variant="ui-sm" numberOfLines={1} style={styles.flexText}>
        {label}
      </Text>
      {badgeCount !== null && badgeCount !== undefined && badgeCount > 0 ? (
        <Badge testID={badgeTestID} label={String(badgeCount)} tone="primary" />
      ) : null}
    </Pressable>
  );
}

export interface MailSidebarMailboxSheetProps {
  visible: boolean;
  mailboxId: string | null;
  mailboxes: readonly MailSidebarMailbox[];
  busy: boolean;
  m: Messages;
  onSelectMailbox: (mailboxId: string) => void;
  onClose: () => void;
}

export function MailSidebarMailboxSheet({
  visible,
  mailboxId,
  mailboxes,
  busy,
  m,
  onSelectMailbox,
  onClose,
}: MailSidebarMailboxSheetProps) {
  const theme = useTheme();
  return (
    <Sheet
      testID="mail-wide-sidebar-mailbox-sheet"
      visible={visible}
      onClose={onClose}
      title={m.mailMailbox}
      closeLabel={m.commonClose}
      dismissDisabled={busy}
    >
      <Section grouped>
        {mailboxes.map((box, idx) => {
          const selected = box.id === mailboxId;
          const inactive = box.status !== undefined && box.status !== 'active';
          return (
            <ListRow
              key={box.id}
              testID={`mail-wide-sidebar-mailbox-option-${box.id}`}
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
                <View style={[styles.rowTrailing, { gap: theme.space['1'] }]}>
                  {inactive ? (
                    <Badge label={m.mailMailboxInactive} tone="orange" calm />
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
    </Sheet>
  );
}

export interface MailSidebarRailContentProps {
  canShowCompose: boolean;
  mailboxLabel: string;
  hasMailboxes: boolean;
  visibleSystemFolders: readonly MailSystemFolderKey[];
  hasFilters: boolean;
  selection: MailSidebarSelection;
  busy: boolean;
  m: Messages;
  onCompose?: () => void;
  onOpenMailbox: () => void;
  onSelectSystemFolder: (folder: MailSystemFolderKey) => void;
  onOpenFilter?: () => void;
}

export function MailSidebarRailContent({
  canShowCompose,
  mailboxLabel,
  hasMailboxes,
  visibleSystemFolders,
  hasFilters,
  selection,
  busy,
  m,
  onCompose,
  onOpenMailbox,
  onSelectSystemFolder,
  onOpenFilter,
}: MailSidebarRailContentProps) {
  const theme = useTheme();
  return (
    <ScrollView
      contentContainerStyle={[
        styles.railContent,
        { paddingVertical: theme.space['2'], gap: theme.space['1'] },
      ]}
    >
      {canShowCompose && onCompose ? (
        <IconButton
          testID="mail-sidebar-rail-compose"
          icon="create-outline"
          variant="primary"
          accessibilityLabel={m.mailCompose}
          disabled={busy}
          onPress={onCompose}
        />
      ) : null}

      <IconButton
        testID="mail-sidebar-rail-mailbox"
        icon="at-outline"
        accessibilityLabel={mailboxLabel}
        disabled={busy || !hasMailboxes}
        onPress={onOpenMailbox}
      />

      {visibleSystemFolders.map((folderKey) => {
        const label = getSystemFolderLabel(folderKey, m);
        const selected =
          selection.systemFolder === folderKey &&
          selection.customFolderId === null &&
          selection.labelId === null;
        return (
          <IconButton
            key={folderKey}
            testID={`mail-sidebar-rail-folder-${folderKey}`}
            icon={getSystemFolderIcon(folderKey)}
            accessibilityLabel={`${m.mailFolders} · ${label}`}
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

      {hasFilters && onOpenFilter ? (
        <IconButton
          testID="mail-sidebar-rail-filter"
          icon="funnel-outline"
          accessibilityLabel={m.mailLabels}
          selected={
            selection.labelId !== null || selection.customFolderId !== null
          }
          disabled={busy}
          onPress={onOpenFilter}
        />
      ) : null}
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  railContent: {
    alignItems: 'center',
  },
  headingRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  navRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  flexText: {
    flex: 1,
  },
  rowTrailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  dot: {
    width: 10,
    height: 10,
    borderRadius: 5,
  },
});
