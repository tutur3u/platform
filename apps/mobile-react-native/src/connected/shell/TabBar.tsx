import { Ionicons } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { type IconName, Text, useTheme } from '../../ui';

export interface BarItem {
  readonly id: string;
  readonly label: string;
  readonly icon: IconName;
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
            <Ionicons
              name={icon}
              size={22}
              color={
                current ? theme.colors.primary : theme.colors.mutedForeground
              }
              accessible={false}
            />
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
});
