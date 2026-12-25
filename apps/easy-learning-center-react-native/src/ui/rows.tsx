import type { ReactNode } from 'react';
import {
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
  type ViewStyle,
} from 'react-native';
import { Icon, Text } from 'react-native-paper';
import type { IconName } from './icon';
import { useBrandTheme } from './theme';

/**
 * The leading side of a line that ends in a value. It keeps room for whole
 * words, so with large text the value wraps below instead of splitting them.
 */
export function useLead(): ViewStyle {
  const { fontScale, width } = useWindowDimensions();
  return { flex: 1, minWidth: Math.min(120 * fontScale, width - 96) };
}

/** Row text for screen readers, without the icon font's characters. */
export const spoken = (...parts: (string | null | undefined | false)[]) =>
  parts.filter(Boolean).join(', ');

/** A titled part of a page. The title is a heading for screen readers. */
export function Section(props: {
  title: string;
  value?: string;
  /** Rows reach the edges of the screen; text keeps the page's margin. */
  rows?: boolean;
  children: ReactNode;
}) {
  const { colors } = useBrandTheme();
  const lead = useLead();
  return (
    <View style={styles.section}>
      <View style={styles.title}>
        <Text
          variant="titleMedium"
          accessibilityRole="header"
          style={[lead, { color: colors.primary }]}
        >
          {props.title}
        </Text>
        {props.value ? (
          <Text variant="bodyMedium" style={{ color: colors.onSurfaceVariant }}>
            {props.value}
          </Text>
        ) : null}
      </View>
      <View style={props.rows ? null : styles.text}>{props.children}</View>
    </View>
  );
}

/** A full-width line of a list, closed by a hairline. */
export function Row(props: {
  testID?: string;
  label: string;
  expanded?: boolean;
  /** Without it the row is only read. */
  onPress?: () => void;
  /** Shows that the row leads to a page of its own. */
  leads?: boolean;
  children: ReactNode;
}) {
  const { colors } = useBrandTheme();
  const { onPress, expanded, leads = onPress !== undefined } = props;
  const line = { borderBottomColor: colors.outlineVariant };
  const content = (
    <>
      <View style={styles.fill}>{props.children}</View>
      {leads ? (
        <Icon
          source="chevron-right"
          size={24}
          color={colors.onSurfaceVariant}
        />
      ) : null}
    </>
  );
  if (!onPress) {
    return (
      <View
        testID={props.testID}
        accessible
        accessibilityLabel={props.label}
        style={[styles.row, line]}
      >
        {content}
      </View>
    );
  }
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      accessibilityLabel={props.label}
      accessibilityState={expanded === undefined ? undefined : { expanded }}
      onPress={onPress}
      android_ripple={{ color: colors.outlineVariant }}
      style={({ pressed }) => [
        styles.row,
        line,
        pressed && { backgroundColor: colors.surfaceVariant },
      ]}
    >
      {content}
    </Pressable>
  );
}

/** Icon and words together, so color never carries the meaning alone. */
export function Status(props: {
  icon: IconName;
  label: string;
  color: string;
}) {
  return (
    <View style={styles.status}>
      <Icon source={props.icon} size={16} color={props.color} />
      <Text variant="labelLarge" style={{ color: props.color }}>
        {props.label}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { gap: 8 },
  title: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: 12,
    paddingHorizontal: 16,
  },
  text: { paddingHorizontal: 16 },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 56,
    paddingHorizontal: 16,
    paddingVertical: 14,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  fill: { flex: 1 },
  status: { flexDirection: 'row', alignItems: 'center', gap: 4 },
});
