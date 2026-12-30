import React, { useEffect, useState } from 'react';
import { AccessibilityInfo } from 'react-native';
import { type Edge, SafeAreaView } from 'react-native-safe-area-context';
import { getMessages, type Locale } from '../../l10n';
import { Banner, Dialog, useTheme } from '../../ui';

const sides: readonly Edge[] = ['left', 'right'];

/** The session is over, and the text on the page is still there. */
export function SessionRefused({
  atTop,
  locale,
  onSignIn,
}: {
  /** Nothing of the app is above it. */
  readonly atTop: boolean;
  readonly locale: Locale;
  readonly onSignIn: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [asking, setAsking] = useState(false);
  const spoken = m.connectedSessionEnded;
  useEffect(() => {
    AccessibilityInfo.announceForAccessibility(spoken);
  }, [spoken]);
  return (
    <SafeAreaView
      edges={atTop ? ['top', ...sides] : sides}
      style={{
        paddingHorizontal: theme.mobile.gutter,
        paddingBottom: theme.space['2'],
      }}
    >
      <Banner
        testID="session-refused"
        tone="warning"
        title={m.connectedSessionOver}
        actionLabel={m.authSignInAgain}
        onAction={() => setAsking(true)}
      />
      <Dialog
        testID="session-refused-dialog"
        visible={asking}
        title={m.authSignInAgain}
        description={m.connectedSignInLosesText}
        confirmLabel={m.authSignInAgain}
        confirmTestID="session-refused-sign-in"
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={() => setAsking(false)}
        onConfirm={onSignIn}
      />
    </SafeAreaView>
  );
}
