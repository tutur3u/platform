import { StatusBar } from 'expo-status-bar';
import { useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { Button, Text } from 'react-native-paper';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useStrings } from '../l10n/context';
import { SettingsAction, SettingsScreen } from './account-menu';
import { Wordmark } from './brand';
import type { Preferences } from './preferences';
import { useBrandTheme } from './theme';

export function DemoLanding({
  preferences,
  preview,
}: {
  preferences: Preferences;
  preview: { marker: string; enter: () => void };
}) {
  const { t } = useStrings();
  const { colors, dark } = useBrandTheme();
  const [settings, setSettings] = useState(false);
  if (settings)
    return (
      <SettingsScreen
        preferences={preferences}
        demo
        onSignIn={preview.enter}
        onBack={() => setSettings(false)}
      />
    );
  return (
    <SafeAreaView
      testID={preview.marker}
      style={[
        styles.fill,
        { backgroundColor: dark ? colors.background : colors.hero },
      ]}
    >
      <StatusBar style="light" />
      <View style={styles.toolbar}>
        <SettingsAction
          color={colors.onHero}
          onPress={() => setSettings(true)}
        />
      </View>
      <ScrollView
        style={styles.fill}
        contentContainerStyle={styles.landing}
        contentInsetAdjustmentBehavior="never"
      >
        <View style={styles.center}>
          <Wordmark height={68} color={colors.onHero} />
          <Button
            mode="contained"
            buttonColor={colors.accent}
            textColor={colors.onAccent}
            testID="demoEnter"
            onPress={preview.enter}
            contentStyle={styles.button}
            labelStyle={styles.label}
          >
            {t('openDemo')}
          </Button>
          <Text
            testID="sampleNotice"
            style={[styles.notice, { color: colors.onHero }]}
          >
            {t('sampleNotice')}
          </Text>
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}
const styles = StyleSheet.create({
  fill: { flex: 1 },
  toolbar: { alignItems: 'flex-end', paddingHorizontal: 12 },
  landing: {
    flexGrow: 1,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: 20,
    paddingTop: 24,
    paddingBottom: 72,
  },
  center: { width: '100%', maxWidth: 360, alignItems: 'center', gap: 40 },
  button: { minHeight: 52, paddingHorizontal: 10 },
  label: { fontSize: 16 },
  notice: { fontSize: 16, lineHeight: 24, textAlign: 'center' },
});
