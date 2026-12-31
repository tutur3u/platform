import { Pressable, StyleSheet, View } from 'react-native';
import { Text } from 'react-native-paper';
import { useStrings } from '../l10n/context';
import { useBrandTheme } from './theme';

/** Opens the sample family from the bar above the navy sign-in page. */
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
      style={({ pressed }) => [
        styles.button,
        { opacity: disabled ? 0.38 : pressed ? 0.6 : 1 },
      ]}
    >
      <View style={[styles.frame, { borderColor: colors.onHero }]}>
        <Text
          variant="labelMedium"
          // The bar stays one line high.
          maxFontSizeMultiplier={1.5}
          style={{ color: colors.onHero }}
        >
          {t('demo')}
        </Text>
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  // The touch area is larger than the frame.
  button: {
    minHeight: 48,
    minWidth: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  frame: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderWidth: 1,
    borderRadius: 8,
  },
});
