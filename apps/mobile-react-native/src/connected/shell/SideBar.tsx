import React from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { getMessages, type Locale } from '../../l10n';
import type { Workspace } from '../../logic/workspace';
import { Ionicons } from '@expo/vector-icons';
import { Text, useTheme } from '../../ui';
import { BarIcon, type BarItem } from './TabBar';
import { WorkspaceButton } from './TopBar';

const WIDTH = 232;

/** The bar of a tablet: the workspace, every app and the account. */
export function SideBar({
  workspace,
  items,
  selected,
  inert,
  locale,
  onSelect,
  onSwitchWorkspace,
  onOpenAccount,
}: {
  readonly workspace: Workspace | null;
  readonly items: readonly BarItem[];
  readonly selected: string;
  /** While a page is open that has to be closed first. */
  readonly inert: boolean;
  readonly locale: Locale;
  readonly onSelect: (id: string) => void;
  readonly onSwitchWorkspace: () => void;
  readonly onOpenAccount: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const row = (isCurrent: boolean, pressed: boolean) => [
    styles.row,
    {
      minHeight: theme.mobile.touchTarget,
      gap: theme.space['3'],
      paddingHorizontal: theme.space['3'],
      borderRadius: theme.radius.md,
      backgroundColor: isCurrent
        ? theme.colors.accent
        : pressed
          ? theme.colors.hover
          : 'transparent',
    },
  ];
  return (
    <SafeAreaView
      testID="side-bar"
      edges={['top', 'left', 'bottom']}
      pointerEvents={inert ? 'none' : 'auto'}
      accessibilityElementsHidden={inert}
      importantForAccessibility={inert ? 'no-hide-descendants' : 'auto'}
      style={{
        opacity: inert ? 0.5 : 1,
        backgroundColor: theme.colors.ground,
        borderRightWidth: StyleSheet.hairlineWidth,
        borderRightColor: theme.colors.border,
      }}
    >
      <View style={[styles.bar, { padding: theme.space['3'] }]}>
        <View style={styles.row}>
          <WorkspaceButton
            workspace={workspace}
            locale={locale}
            onPress={onSwitchWorkspace}
          />
        </View>
        <ScrollView
          style={styles.flex}
          accessibilityRole="tablist"
          contentContainerStyle={{
            gap: theme.space['1'],
            paddingVertical: theme.space['3'],
          }}
        >
          {items.map(({ id, label, icon }) => {
            const isCurrent = id === selected;
            return (
              <Pressable
                key={id}
                testID={`tab-${id}`}
                accessibilityRole="tab"
                accessibilityLabel={label}
                accessibilityState={{ selected: isCurrent }}
                onPress={() => onSelect(id)}
                style={({ pressed }) => row(isCurrent, pressed)}
              >
                <BarIcon id={id} icon={icon} current={isCurrent} />
                <Text variant="ui" numberOfLines={1} style={styles.flex}>
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
        <Pressable
          testID="openAccount"
          accessibilityRole="button"
          accessibilityLabel={m.connectedAccount}
          onPress={onOpenAccount}
          style={({ pressed }) => row(false, pressed)}
        >
          <Ionicons
            name="person-circle-outline"
            size={26}
            color={theme.colors.foreground}
            accessible={false}
          />
          <Text variant="ui" numberOfLines={1} style={styles.flex}>
            {m.connectedAccount}
          </Text>
        </Pressable>
      </View>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  bar: { flex: 1, width: WIDTH },
  row: { flexDirection: 'row', alignItems: 'center' },
  flex: { flex: 1 },
});
