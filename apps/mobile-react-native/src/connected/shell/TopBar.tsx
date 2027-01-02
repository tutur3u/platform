import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMessages, type Locale } from '../../l10n';
import { type Workspace, workspaceInitials } from '../../logic/workspace';
import { Avatar, IconButton, Text, useTheme } from '../../ui';
import { workspaceLabel } from '../workspaceLabel';

/** The workspace everything below belongs to, and the account. */
export function TopBar({
  workspace,
  locale,
  onSwitchWorkspace,
  onOpenAccount,
}: {
  readonly workspace: Workspace | null;
  readonly locale: Locale;
  readonly onSwitchWorkspace: () => void;
  readonly onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      style={[
        styles.row,
        {
          backgroundColor: theme.colors.background,
          paddingHorizontal: theme.mobile.gutter,
          gap: theme.space['2'],
        },
      ]}
    >
      <WorkspaceButton
        workspace={workspace}
        locale={locale}
        onPress={onSwitchWorkspace}
      />
      <IconButton
        testID="openAccount"
        icon="person-circle-outline"
        size={24}
        accessibilityLabel={m.connectedAccount}
        onPress={onOpenAccount}
      />
    </SafeAreaView>
  );
}

/** Names the workspace on the screen and leads to the others. */
export function WorkspaceButton({
  workspace,
  locale,
  onPress,
}: {
  readonly workspace: Workspace | null;
  readonly locale: Locale;
  readonly onPress: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const name = workspace && workspaceLabel(workspace, locale);
  return (
    <Pressable
      testID="switchWorkspace"
      accessibilityRole="button"
      accessibilityLabel={
        name
          ? `${m.connectedSwitchWorkspace}, ${name}`
          : m.connectedSwitchWorkspace
      }
      onPress={onPress}
      style={({ pressed }) => [
        styles.workspace,
        {
          minHeight: theme.mobile.touchTarget,
          gap: theme.space['2'],
          opacity: pressed ? 0.7 : 1,
        },
      ]}
    >
      {workspace && name ? (
        <Avatar
          name={name}
          uri={workspace.avatarUrl}
          initials={workspaceInitials(name)}
          size={24}
        />
      ) : null}
      <Text variant="ui-sm" numberOfLines={1} style={styles.name}>
        {name ?? m.settingsWorkspaceSectionTitle}
      </Text>
      <Ionicons
        name="chevron-down"
        size={16}
        color={theme.colors.mutedForeground}
        accessible={false}
      />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  workspace: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  name: { flexShrink: 1 },
});
