import { Pressable, StyleSheet } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

/** A text button whose label wraps; Paper's cuts it off at one line. */
export function TextButton(props: {
  testID: string;
  label: string;
  /** `link` when it leaves the app. */
  role?: 'button' | 'link';
  disabled?: boolean;
  small?: boolean;
  color?: string;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const { disabled = false } = props;
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole={props.role ?? 'button'}
      disabled={disabled}
      onPress={props.onPress}
      android_ripple={{ color: colors.outlineVariant }}
      style={({ pressed }) => [
        styles.button,
        { opacity: disabled ? 0.38 : pressed ? 0.6 : 1 },
      ]}
    >
      <Text
        variant={props.small ? 'bodySmall' : 'labelLarge'}
        // Small links stay smaller than the button above them.
        maxFontSizeMultiplier={props.small ? 1.5 : undefined}
        style={[styles.label, { color: props.color ?? colors.primary }]}
      >
        {props.label}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 48,
    marginTop: 8,
    paddingHorizontal: 12,
    paddingVertical: 10,
    justifyContent: 'center',
    borderRadius: 8,
    overflow: 'hidden',
  },
  label: { textAlign: 'center' },
});
