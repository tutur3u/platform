import React from 'react';
import {
  Image,
  Pressable,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import googleLogo from '../../assets/google-g.png';
import { nativeAppleButton } from '../auth/native-provider-sign-in';
import type { Provider } from '../auth/provider-identity';
import { getMessages, type Locale } from '../l10n';
import { Text, useTheme } from '../ui';

/**
 * Google's published button colors. Its brand rules allow no others, so they
 * do not come from the theme.
 */
const googleColors = {
  light: { fill: '#FFFFFF', stroke: '#747775', text: '#1F1F1F' },
  dark: { fill: '#131314', stroke: '#8E918F', text: '#E3E3E3' },
} as const;

/** Apple's button draws its title in proportion to its height. */
const MAX_HEIGHT_SCALE = 1.6;

interface ProviderButtonProps {
  readonly locale: Locale;
  readonly disabled: boolean;
  /** This provider's sign-in is running. */
  readonly busy: boolean;
  readonly onPress: () => void;
}

/** One size for both, as Apple asks, growing with the person's text size. */
function useButtonHeight() {
  const theme = useTheme();
  const { fontScale } = useWindowDimensions();
  const scale = Math.min(Math.max(fontScale, 1), MAX_HEIGHT_SCALE);
  return Math.max(theme.control.lg, theme.mobile.touchTarget) * scale;
}

function GoogleButton({
  locale,
  disabled,
  busy,
  onPress,
}: ProviderButtonProps) {
  const theme = useTheme();
  const minHeight = useButtonHeight();
  const colors = googleColors[theme.mode];
  const label = getMessages(locale).authContinueWithGoogle;
  return (
    <Pressable
      testID="signInWithGoogle"
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled, busy }}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [
        styles.google,
        {
          minHeight,
          paddingVertical: theme.space['2'],
          borderRadius: theme.radius.control,
          backgroundColor: colors.fill,
          borderColor: colors.stroke,
          opacity: disabled ? 0.45 : pressed ? 0.82 : 1,
        },
      ]}
    >
      <Image
        source={googleLogo}
        style={styles.logo}
        accessible={false}
        importantForAccessibility="no"
      />
      <Text variant="ui" style={[styles.label, { color: colors.text }]}>
        {label}
      </Text>
    </Pressable>
  );
}

function AppleButton({ disabled, onPress }: ProviderButtonProps) {
  const theme = useTheme();
  const height = useButtonHeight();
  const NativeButton = nativeAppleButton();
  return (
    <NativeButton
      testID="signInWithApple"
      dark={theme.mode === 'dark'}
      cornerRadius={theme.radius.control}
      enabled={!disabled}
      onButtonPress={onPress}
      style={{ height, opacity: disabled ? 0.45 : 1 }}
    />
  );
}

const buttons = { google: GoogleButton, apple: AppleButton } as const;

export function ProviderButtons({
  providers,
  running,
  disabled,
  locale,
  onPress,
}: {
  readonly providers: readonly Provider[];
  readonly running: Provider | null;
  readonly disabled: boolean;
  readonly locale: Locale;
  readonly onPress: (provider: Provider) => void;
}) {
  const theme = useTheme();
  if (providers.length === 0) return null;
  return (
    <View style={{ gap: theme.space['3'] }}>
      <Text variant="small" tone="muted" align="center">
        {getMessages(locale).authContinueWithSocial}
      </Text>
      {providers.map((provider) => {
        const Button = buttons[provider];
        return (
          <Button
            key={provider}
            locale={locale}
            disabled={disabled}
            busy={running === provider}
            onPress={() => onPress(provider)}
          />
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  google: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 12,
    paddingHorizontal: 16,
    borderWidth: 1,
  },
  logo: { width: 18, height: 18 },
  label: { flexShrink: 1, textAlign: 'center' },
});
