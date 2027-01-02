import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { AppLogo, type IconName, Text, useTheme } from '../../ui';

export interface BarItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
}

/** The item for the list of all apps, which is no app itself. */
export const APPS = 'apps';

export function BarIcon({
  id,
  icon,
  current,
}: {
  readonly id: string;
  readonly icon: IconName;
  readonly current: boolean;
}) {
  const theme = useTheme();
  if (id !== APPS) return <AppLogo app={id} icon={icon} size={26} />;
  return (
    <Ionicons
      name={icon}
      size={26}
      color={current ? theme.colors.primary : theme.colors.mutedForeground}
      accessible={false}
    />
  );
}

export function TabBar({
  items,
  selected,
  onSelect,
}: {
  readonly items: readonly BarItem[];
  readonly selected: string;
  readonly onSelect: (id: string) => void;
}) {
  const theme = useTheme();
  return (
    <SafeAreaView
      edges={['bottom', 'left', 'right']}
      accessibilityRole="tablist"
      style={[
        styles.row,
        {
          backgroundColor: theme.colors.surface,
          borderTopColor: theme.colors.border,
        },
      ]}
    >
      {items.map(({ id, label, icon }) => {
        const current = id === selected;
        return (
          <Pressable
            key={id}
            testID={`tab-${id}`}
            accessibilityRole="tab"
            accessibilityLabel={label}
            accessibilityState={{ selected: current }}
            onPress={() => onSelect(id)}
            style={({ pressed }) => [
              styles.item,
              {
                minHeight: theme.mobile.dockHeight,
                gap: theme.space['1'],
                opacity: pressed ? 0.7 : 1,
              },
            ]}
          >
            <View
              style={[
                styles.pill,
                {
                  borderRadius: theme.radius.full,
                  backgroundColor: current
                    ? theme.colors.accent
                    : 'transparent',
                },
              ]}
            >
              <BarIcon id={id} icon={icon} current={current} />
            </View>
            <Text
              variant="small"
              tone={current ? 'primary' : 'muted'}
              numberOfLines={1}
            >
              {label}
            </Text>
          </Pressable>
        );
      })}
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', borderTopWidth: StyleSheet.hairlineWidth },
  item: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  pill: { paddingHorizontal: 14, paddingVertical: 3 },
});
