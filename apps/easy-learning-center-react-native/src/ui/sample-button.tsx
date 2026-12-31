import { Pressable, StyleSheet } from 'react-native';
import { Text } from 'react-native-paper';
import { useStrings } from '../l10n/context';
import { useBrandTheme } from './theme';

/**
 * Opens the sample family from the navy sign-in page. The label wraps at large
 * text sizes; Paper's button cuts it off at one line.
 */
export function SampleButton({
  disabled,
  onPress,
}: {
  disabled: boolean;
  onPress: () => void;
}) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  return (
    <Pressable
      testID="openSample"
      accessibilityRole="button"
      disabled={disabled}
      onPress={onPress}
      android_ripple={{ color: colors.onHero }}
      style={({ pressed }) => [
        styles.button,
        {
          borderColor: colors.onHero,
          opacity: disabled ? 0.38 : pressed ? 0.6 : 1,
        },
      ]}
    >
      <Text
        variant="labelLarge"
        style={[styles.label, { color: colors.onHero }]}
      >
        {t('openDemo')}
      </Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  button: {
    minHeight: 52,
    marginTop: 16,
    paddingHorizontal: 24,
    paddingVertical: 10,
    justifyContent: 'center',
    borderWidth: 1,
    // The same corners as the sign-in button.
    borderRadius: 10,
    overflow: 'hidden',
  },
  label: { textAlign: 'center' },
});
