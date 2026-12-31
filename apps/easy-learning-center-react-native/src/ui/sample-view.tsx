import { useEffect, useRef } from 'react';
import { BackHandler, StyleSheet } from 'react-native';
import { Button } from 'react-native-paper';
import { translator } from '../l10n/strings';
import type { AppServices } from './app';
import { AppView } from './app-view';
import { MarkedView } from './marked-view';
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
  const { language, scheme } = preferences;
  const t = translator(language);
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
    <MarkedView
      testID="sample"
      scheme={scheme}
      text={t('sampleNotice')}
      action={
        <Button
          testID="leaveSample"
          theme={themes[scheme]}
          textColor={themes[scheme].colors.onTertiaryContainer}
          maxFontSizeMultiplier={1.5}
          contentStyle={styles.button}
          onPress={onLeave}
        >
          {t('leaveSample')}
        </Button>
      }
    >
      <AppView
        services={services}
        preferences={preferences}
        onSignOut={async () => onLeave()}
      />
    </MarkedView>
  );
}

const styles = StyleSheet.create({ button: { minHeight: 48 } });
