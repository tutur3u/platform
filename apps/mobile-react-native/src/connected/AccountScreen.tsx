import React, { useEffect, useRef, useState } from 'react';
import { ScrollView } from 'react-native';
import type { AccountUser } from '../auth/auth-service';
import {
  formatMessage,
  getMessages,
  type Locale,
  type MessageKey,
} from '../l10n';
import type { Profile } from '../data/account-settings-api';
import {
  Avatar,
  Dialog,
  ListRow,
  Screen,
  Section,
  Text,
  useTheme,
} from '../ui';

export interface AccountScreenProps {
  readonly user: AccountUser;
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  /** Null until it was read. */
  readonly profile: Profile | null;
  readonly onOpenProfile: () => void;
  readonly onOpenSettings: () => void;
  readonly onBack: () => void;
  /**
   * Sends what only this phone has. Answers with what is left, which signing out
   * deletes, or with null when the phone cannot tell.
   */
  readonly sendUnsaved: (
    signal: AbortSignal,
    onSending: () => void
  ) => Promise<readonly MessageKey[] | null>;
  readonly onSignOut: () => void;
}

export function AccountScreen({
  user,
  version,
  locale,
  profile,
  onOpenProfile,
  onOpenSettings,
  onBack,
  sendUnsaved,
  onSignOut,
}: AccountScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const name = profile?.displayName || profile?.fullName;
  const [step, setStep] = useState<'reading' | 'sending' | 'ready' | null>(
    null
  );
  const [lost, setLost] = useState<readonly MessageKey[] | null>([]);
  const sending = useRef<AbortController | null>(null);
  useEffect(() => () => sending.current?.abort(), []);
  const ask = () => {
    const run = new AbortController();
    sending.current = run;
    setLost([]);
    setStep('reading');
    // A cancelled run must not open the question again.
    const onSending = () => {
      if (!run.signal.aborted) setStep('sending');
    };
    void sendUnsaved(run.signal, onSending).then((left) => {
      if (run.signal.aborted) return;
      setLost(left);
      setStep('ready');
    });
  };
  const close = () => {
    sending.current?.abort();
    setStep(null);
  };
  const deletes = lost === null || lost.length > 0;
  return (
    <Screen
      testID="accountScreen"
      title={m.connectedAccount}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScrollView
        contentContainerStyle={{
          padding: theme.mobile.gutter,
          gap: theme.space['4'],
        }}
      >
        <Section>
          <ListRow
            testID="openProfile"
            title={name || user.email || m.profileTitle}
            subtitle={name && user.email ? user.email : undefined}
            leading={
              <Avatar
                name={name || user.email || m.profileTitle}
                uri={profile?.avatarUrl}
              />
            }
            showChevron
            divider
            onPress={onOpenProfile}
          />
          <ListRow
            testID="openSettings"
            title={m.settingsTitle}
            leadingIcon="settings-outline"
            showChevron
            divider
            onPress={onOpenSettings}
          />
          <ListRow
            testID="signOutItem"
            title={m.settingsSignOut}
            leadingIcon="log-out-outline"
            destructive
            onPress={ask}
          />
        </Section>
        <Text variant="small" tone="muted" align="center">
          {formatMessage(m.connectedVersion, {
            version: version.name,
            build: version.build,
          })}
        </Text>
      </ScrollView>
      <Dialog
        visible={step !== null}
        title={m.connectedSignOutTitle}
        description={
          step === 'sending'
            ? m.connectedSignOutSending
            : [
                lost === null && m.connectedSignOutUnknown,
                lost?.length &&
                  formatMessage(m.connectedSignOutLoses, {
                    items: lost.map((key) => m[key]).join(', '),
                  }),
                m.connectedSignOutBody,
              ]
                .filter(Boolean)
                .join(' ')
        }
        confirmLabel={deletes ? m.connectedSignOutDelete : m.settingsSignOut}
        confirmLoading={step !== 'ready'}
        cancelWhileLoading
        cancelLabel={m.commonCancel}
        destructive
        confirmTestID="confirmSignOut"
        onCancel={close}
        onConfirm={() => {
          close();
          onSignOut();
        }}
      />
    </Screen>
  );
}
