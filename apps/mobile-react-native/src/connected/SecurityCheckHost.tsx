import React, { useSyncExternalStore } from 'react';
import {
  Modal,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from 'react-native';
import { WebView } from 'react-native-webview';
import type { TurnstileChallenge } from '../auth/security-check';
import {
  isAllowedNavigation,
  parseWidgetMessage,
  turnstilePage,
} from '../auth/turnstile-page';
import { getMessages, type Locale } from '../l10n';
import { Button, Text, useTheme } from '../ui';

interface HostProps {
  readonly challenge: TurnstileChallenge;
  readonly locale: Locale;
  /** What the check is for; signing in when left out. */
  readonly body?: string;
}

/** Renders whatever the running security check needs: nothing when idle. */
export function SecurityCheckHost({ challenge, locale, body }: HostProps) {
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
      locale={locale}
      body={body}
      attempt={state.attempt}
      failed={state.failed}
    />
  );
}

function SecurityCheckDialog({
  challenge,
  locale,
  body,
  attempt,
  failed,
}: HostProps & { readonly attempt: number; readonly failed: boolean }) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { height } = useWindowDimensions();
  return (
    <Modal
      visible
      transparent
      statusBarTranslucent
      onRequestClose={challenge.cancel}
    >
      <View
        style={[
          styles.backdrop,
          { padding: theme.space['4'], backgroundColor: theme.colors.scrim },
        ]}
      >
        <View
          testID="securityCheckDialog"
          accessibilityViewIsModal
          style={[
            styles.card,
            {
              backgroundColor: theme.colors.surface,
              borderRadius: theme.radius.xl,
              padding: theme.space['5'],
              gap: theme.space['3'],
            },
          ]}
        >
          <Text variant="heading" accessibilityRole="header">
            {m.connectedCheckTitle}
          </Text>
          {/* Scrolls at large text so Cancel and Retry stay on screen. */}
          <ScrollView
            style={{ maxHeight: height * 0.45 }}
            contentContainerStyle={{ gap: theme.space['3'] }}
          >
            <Text variant="body-sm" tone="muted">
              {body ?? m.connectedCheckBody}
            </Text>
            <Widget key={attempt} challenge={challenge} attempt={attempt} />
            {failed ? (
              <Text
                variant="small"
                tone="destructive"
                accessibilityRole="alert"
              >
                {m.connectedCheckFailed}
              </Text>
            ) : null}
          </ScrollView>
          {failed ? (
            <Button
              testID="securityCheckRetry"
              label={m.commonRetry}
              onPress={challenge.retry}
            />
          ) : null}
          <Button
            testID="securityCheckCancel"
            label={m.commonCancel}
            variant="outline"
            onPress={challenge.cancel}
          />
        </View>
      </View>
    </Modal>
  );
}

function Widget({
  challenge,
  attempt,
  hidden = false,
}: {
  readonly challenge: TurnstileChallenge;
  readonly attempt: number;
  readonly hidden?: boolean;
}) {
  const theme = useTheme();
  const { width } = useWindowDimensions();
  const { siteKey, baseUrl } = challenge.config;
  // The flexible widget needs 300 px inside the dialog's margins and padding;
  // narrow phones get the compact one.
  const size =
    width - 2 * (theme.space['4'] + theme.space['5']) < 300
      ? 'compact'
      : 'flexible';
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
          theme: theme.mode === 'dark' ? 'dark' : 'light',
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
  hidden: { position: 'absolute', width: 300, height: 72, opacity: 0 },
  backdrop: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  card: { width: '100%', maxWidth: 400 },
  flexible: { height: 72, flex: 0, backgroundColor: 'transparent' },
  compact: { height: 144, flex: 0, backgroundColor: 'transparent' },
});
