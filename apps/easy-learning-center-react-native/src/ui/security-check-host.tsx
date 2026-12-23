import { useSyncExternalStore } from 'react';
import {
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { Button, Dialog, Portal, Text, useTheme } from 'react-native-paper';
import { WebView } from 'react-native-webview';
import type { TurnstileChallenge } from '../auth/security-check';
import {
  isAllowedNavigation,
  parseWidgetMessage,
  turnstilePage,
} from '../auth/turnstile-page';
import { useStrings } from '../l10n/context';
import { useAnnouncement } from './notice';

/** Renders whatever the running security check needs: nothing when idle. */
export function SecurityCheckHost({
  challenge,
}: {
  challenge: TurnstileChallenge;
}) {
  const state = useSyncExternalStore(
    challenge.subscribe,
    challenge.getSnapshot
  );
  if (state.phase === 'idle') return null;
  if (state.phase === 'background') {
    return (
      <View
        style={styles.hidden}
        pointerEvents="none"
        accessibilityElementsHidden
        importantForAccessibility="no-hide-descendants"
      >
        <Widget
          key={state.attempt}
          challenge={challenge}
          attempt={state.attempt}
          hidden
        />
      </View>
    );
  }
  return (
    <SecurityCheckDialog
      challenge={challenge}
      attempt={state.attempt}
      failed={state.failed}
    />
  );
}

function SecurityCheckDialog(props: {
  challenge: TurnstileChallenge;
  attempt: number;
  failed: boolean;
}) {
  const { t } = useStrings();
  const { colors } = useTheme();
  const { challenge, attempt, failed } = props;
  const { height } = useWindowDimensions();
  useAnnouncement(failed ? t('securityCheckFailed') : null);
  return (
    <Portal>
      <Dialog
        visible
        dismissable={false}
        dismissableBackButton
        onDismiss={challenge.cancel}
        testID="securityCheckDialog"
      >
        <Dialog.Title>{t('securityCheckTitle')}</Dialog.Title>
        <Dialog.Content>
          {/* Scrolls at large text so Cancel and Retry stay on screen. */}
          <ScrollView
            style={{ maxHeight: height * 0.45 }}
            contentContainerStyle={styles.content}
          >
            <Text variant="bodyMedium">{t('securityCheckBody')}</Text>
            <Widget key={attempt} challenge={challenge} attempt={attempt} />
            {failed ? (
              <Text
                accessibilityLiveRegion="polite"
                style={{ color: colors.error }}
              >
                {t('securityCheckFailed')}
              </Text>
            ) : null}
          </ScrollView>
        </Dialog.Content>
        <Dialog.Actions>
          <Button testID="securityCheckCancel" onPress={challenge.cancel}>
            {t('cancel')}
          </Button>
          {failed ? (
            <Button testID="securityCheckRetry" onPress={challenge.retry}>
              {t('retry')}
            </Button>
          ) : null}
        </Dialog.Actions>
      </Dialog>
    </Portal>
  );
}

function Widget(props: {
  challenge: TurnstileChallenge;
  attempt: number;
  hidden?: boolean;
}) {
  const { dark } = useTheme();
  const { width } = useWindowDimensions();
  const { challenge, attempt, hidden = false } = props;
  const { siteKey, baseUrl } = challenge.config;
  // The flexible widget needs 300 px beside the dialog's 52 px margins and
  // 24 px padding; narrow phones get the compact one.
  const size = width - 100 < 300 ? 'compact' : 'flexible';
  const fail = () => challenge.onFailure(attempt);
  return (
    <WebView
      testID="turnstile"
      style={size === 'compact' ? styles.compact : styles.flexible}
      source={{
        html: turnstilePage({
          siteKey,
          size,
          hidden,
          theme: dark ? 'dark' : 'light',
        }),
        baseUrl,
      }}
      // Every URL reaches the check below; an unlisted one would otherwise
      // open in the system browser.
      originWhitelist={['*']}
      onShouldStartLoadWithRequest={({ url }) =>
        isAllowedNavigation(url, baseUrl)
      }
      javaScriptCanOpenWindowsAutomatically={false}
      setSupportMultipleWindows={false}
      allowFileAccess={false}
      cacheEnabled={false}
      scrollEnabled={false}
      onError={fail}
      onContentProcessDidTerminate={fail}
      onRenderProcessGone={fail}
      onMessage={({ nativeEvent }) => {
        const message = parseWidgetMessage(nativeEvent.data);
        if (message?.type === 'token') {
          challenge.onToken(attempt, message.token);
        } else if (message) {
          fail();
        }
      }}
    />
  );
}

const styles = StyleSheet.create({
  hidden: {
    position: 'absolute',
    width: 300,
    height: 72,
    opacity: 0,
  },
  content: { gap: 16 },
  flexible: { height: 72, flex: 0, backgroundColor: 'transparent' },
  compact: { height: 144, flex: 0, backgroundColor: 'transparent' },
});
