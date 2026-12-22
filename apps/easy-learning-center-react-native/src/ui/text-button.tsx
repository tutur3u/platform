import { Pressable, StyleSheet } from 'react-native';
import { Text, useTheme } from 'react-native-paper';

/** A text button whose label wraps; Paper's cuts it off at one line. */
export function TextButton(props: {
  testID: string;
  label: string;
  disabled?: boolean;
  onPress: () => void;
}) {
  const { colors } = useTheme();
  const { disabled = false } = props;
  return (
    <Pressable
      testID={props.testID}
      accessibilityRole="button"
      disabled={disabled}
      onPress={props.onPress}
      android_ripple={{ color: colors.outlineVariant }}
      style={({ pressed }) => [
        styles.button,
        { opacity: disabled ? 0.38 : pressed ? 0.6 : 1 },
      ]}
    >
      <Text
        variant="labelLarge"
        style={[styles.label, { color: colors.primary }]}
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
    borderRadius: 24,
    overflow: 'hidden',
  },
  label: { textAlign: 'center' },
});
