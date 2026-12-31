import { useEffect, useState } from 'react';
import { ScrollView, StyleSheet, useWindowDimensions } from 'react-native';
import { Button, Dialog, Icon, Portal, Text } from 'react-native-paper';
import type { Server } from '../data/parent-api';
import { useStrings } from '../l10n/context';
import type { AppSession } from '../state/app-session';
import { useReturnToApp } from './app-state';
import { useBrandTheme } from './theme';

/** Titles and buttons stop growing here, so both buttons stay on screen. */
const LARGEST = 1.5;

export function SwitchServerDialog(props: {
  /** The server to switch to; null hides the question. */
  server: Server | null;
  /** True when a tapped alert asks. */
  fromAlert?: boolean;
  onCancel: () => void;
  onConfirm: () => void;
}) {
  const { t } = useStrings();
  const { height } = useWindowDimensions();
  // The text stays while the dialog fades out.
  const [last, setLast] = useState<Server>('staging');
  if (props.server && props.server !== last) setLast(props.server);
  const server = props.server ?? last;
  return (
    <Portal>
      <Dialog visible={props.server !== null} onDismiss={props.onCancel}>
        <Dialog.Title maxFontSizeMultiplier={LARGEST}>
          {t('switchServer', { server: t(server) })}
        </Dialog.Title>
        <Dialog.Content>
          {/* Scrolls at large text so the buttons stay on screen. */}
          <ScrollView testID="switchText" style={{ maxHeight: height * 0.4 }}>
            <Text variant="bodyMedium">
              {t(
                props.fromAlert
                  ? 'alertFromProduction'
                  : server === 'staging'
                    ? 'switchToStaging'
                    : 'switchToProduction'
              )}
            </Text>
          </ScrollView>
        </Dialog.Content>
        <Dialog.Actions>
          <Button
            testID="cancelSwitch"
            maxFontSizeMultiplier={LARGEST}
            onPress={props.onCancel}
          >
            {t('cancel')}
          </Button>
          <Button
            testID="confirmSwitch"
            maxFontSizeMultiplier={LARGEST}
            mode="contained"
            contentStyle={styles.confirm}
            onPress={props.onConfirm}
          >
            {t('switch')}
          </Button>
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

/**
 * While staging is on screen: asks before a tapped alert opens production, and
 * notices when the account may not use staging any more.
 */
export function StagingWatch({ session }: { session: AppSession }) {
  const [asking, setAsking] = useState(false);
  useReturnToApp(session.checkServers);
  useEffect(() => session.onStagingTap(() => setAsking(true)), [session]);
  return (
    <SwitchServerDialog
      server={asking ? 'production' : null}
      fromAlert
      onCancel={() => setAsking(false)}
      onConfirm={() => session.useServer('production', true)}
    />
  );
}

/** Never falls back by itself: the person must see which server they read. */
export function StagingRefused({ onProduction }: { onProduction: () => void }) {
  const { t } = useStrings();
  const { colors } = useBrandTheme();
  return (
    <ScrollView
      testID="stagingRefused"
      style={{ backgroundColor: colors.background }}
      contentContainerStyle={styles.refused}
    >
      <Icon source="error-outline" size={48} color={colors.primary} />
      <Text variant="titleMedium" style={styles.title}>
        {t('stagingRefused')}
      </Text>
      <Button
        testID="useProduction"
        maxFontSizeMultiplier={LARGEST}
        mode="contained"
        onPress={onProduction}
      >
        {t('useProduction')}
      </Button>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  confirm: { paddingHorizontal: 16 },
  // Fills the page, and scrolls when large text needs more room.
  refused: {
    flexGrow: 1,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 24,
    gap: 20,
  },
  title: { textAlign: 'center' },
});
