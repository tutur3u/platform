import { useEffect, useRef } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import {
  SafeAreaProvider,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import { translator } from '../l10n/strings';
import type { AppServices } from './app';
import { AppView } from './app-view';
import { type Preferences, useUnsavedPreferences } from './preferences';
import { themes } from './theme';

/**
 * The sample family inside a connected app. The bar stays above every page and
 * dialog, and nothing chosen here is stored.
 */
export function SampleView({
  services,
  preferences: device,
  onLeave,
}: {
  services: AppServices;
  preferences: Preferences;
  onLeave: () => void;
}) {
  const preferences = useUnsavedPreferences(device);
  const leave = useRef(onLeave);
  leave.current = onLeave;
  useEffect(() => {
    // Pages inside add their own handler later, and the latest one runs first.
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      leave.current();
      return true;
    });
    return () => back.remove();
  }, []);
  return (
    <SafeAreaProvider>
      <SampleBar preferences={preferences} onLeave={onLeave} />
      {/* Measures its own insets, so the bar's space is not left free twice. */}
      <View style={styles.fill}>
        <AppView
          services={services}
          preferences={preferences}
          onSignOut={async () => onLeave()}
        />
      </View>
    </SafeAreaProvider>
  );
}

function SampleBar({
  preferences: { language, scheme },
  onLeave,
}: {
  preferences: Preferences;
  onLeave: () => void;
}) {
  const t = translator(language);
  const { colors } = themes[scheme];
  const { top, left, right } = useSafeAreaInsets();
  return (
    <View
      testID="sampleBar"
      style={[
        styles.bar,
        {
          backgroundColor: colors.tertiaryContainer,
          paddingTop: top + 4,
          paddingLeft: left + 16,
          paddingRight: right + 4,
        },
      ]}
    >
      <Text
        testID="sampleNotice"
        theme={themes[scheme]}
        variant="bodySmall"
        // Leaves room for the page below at the largest text sizes.
        maxFontSizeMultiplier={1.5}
        style={[styles.fill, { color: colors.onTertiaryContainer }]}
      >
        {t('sampleNotice')}
      </Text>
      <Button
        testID="leaveSample"
        theme={themes[scheme]}
        textColor={colors.onTertiaryContainer}
        maxFontSizeMultiplier={1.5}
        contentStyle={styles.button}
        onPress={onLeave}
      >
        {t('leaveSample')}
      </Button>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    paddingBottom: 4,
  },
  button: { minHeight: 48 },
});
