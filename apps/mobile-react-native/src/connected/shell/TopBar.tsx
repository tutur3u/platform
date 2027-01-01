import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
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
  news = null,
}: {
  readonly workspace: Workspace | null;
  readonly locale: Locale;
  readonly onSwitchWorkspace: () => void;
  readonly onOpenAccount: () => void;
  /** What waits for the person on the account page, in words. */
  readonly news?: string | null;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const name = workspace && workspaceLabel(workspace, locale);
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
      <Pressable
        testID="switchWorkspace"
        accessibilityRole="button"
        accessibilityLabel={
          name
            ? `${m.connectedSwitchWorkspace}, ${name}`
            : m.connectedSwitchWorkspace
        }
        onPress={onSwitchWorkspace}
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
      <View>
        <IconButton
          testID="openAccount"
          icon="person-circle-outline"
          size={24}
          accessibilityLabel={
            news ? `${m.connectedAccount}, ${news}` : m.connectedAccount
          }
          onPress={onOpenAccount}
        />
        {news ? (
          <View
            testID="account-news"
            pointerEvents="none"
            style={[
              styles.news,
              {
                backgroundColor: theme.colors.primary,
                borderColor: theme.colors.background,
              },
            ]}
          />
        ) : null}
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center' },
  workspace: { flex: 1, flexDirection: 'row', alignItems: 'center' },
  name: { flexShrink: 1 },
  news: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
  },
});
