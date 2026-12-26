import React from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  type StyleProp,
  type ViewStyle,
} from 'react-native';
import { Text } from './Text';
import { useTheme } from './theme';

export interface TabItem<T extends string = string> {
  key: T;
  label: string;
  count?: number;
}

export interface TabsProps<T extends string = string> {
  items: readonly TabItem<T>[];
  value: T;
  onChange: (key: T) => void;
  scrollable?: boolean;
  style?: StyleProp<ViewStyle>;
  testID?: string;
}

export function Tabs<T extends string = string>({
  items,
  value,
  onChange,
  scrollable = false,
  style,
  testID,
}: TabsProps<T>) {
  const theme = useTheme();

  const pills = items.map((item) => {
    const selected = item.key === value;
    const labelText =
      item.count !== undefined ? `${item.label} (${item.count})` : item.label;

    return (
      <Pressable
        key={item.key}
        testID={testID ? `${testID}-${item.key}` : undefined}
        accessibilityRole="tab"
        accessibilityLabel={labelText}
        accessibilityState={{ selected }}
        onPress={() => onChange(item.key)}
        style={({ pressed }) => [
          styles.tab,
          !scrollable ? styles.tabEqual : undefined,
          {
            minHeight: theme.mobile.touchTarget,
            paddingHorizontal: theme.space['3'],
            borderRadius: theme.radius.control,
            backgroundColor: selected
              ? theme.colors.surface
              : pressed
                ? theme.colors.hover
                : 'transparent',
            borderWidth: selected ? 1 : 0,
            borderColor: selected ? theme.colors.border : 'transparent',
          },
          selected ? theme.shadow.sm : undefined,
        ]}
      >
        <Text
          variant="ui-sm"
          tone={selected ? 'default' : 'muted'}
          numberOfLines={1}
        >
          {labelText}
        </Text>
      </Pressable>
    );
  });

  if (scrollable) {
    return (
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        accessibilityRole="tablist"
        testID={testID}
        contentContainerStyle={[
          styles.scrollContainer,
          {
            backgroundColor: theme.colors.surfaceSunken,
            borderRadius: theme.radius.control,
            padding: theme.space['1'],
            gap: theme.space['1'],
          },
        ]}
        style={style}
      >
        {pills}
      </ScrollView>
    );
  }

  return (
    <View
      testID={testID}
      accessibilityRole="tablist"
      style={[
        styles.container,
        {
          backgroundColor: theme.colors.surfaceSunken,
          borderRadius: theme.radius.control,
          padding: theme.space['1'],
          gap: theme.space['1'],
        },
        style,
      ]}
    >
      {pills}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  scrollContainer: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  tab: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabEqual: {
    flex: 1,
  },
});
