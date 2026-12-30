import React, { useState } from 'react';
import { ScrollView } from 'react-native';
import type { AccountUser } from '../auth/auth-service';
import { formatMessage, getMessages, type Locale } from '../l10n';
import { Dialog, ListRow, Screen, Section, Text, useTheme } from '../ui';
import { KeptDataNotice } from './KeptDataNotice';

export interface AccountScreenProps {
  readonly user: AccountUser;
  readonly keptData: boolean;
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  readonly onBack: () => void;
  readonly onSignOut: () => void;
}

export function AccountScreen({
  user,
  keptData,
  version,
  locale,
  onBack,
  onSignOut,
}: AccountScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [asking, setAsking] = useState(false);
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
        {keptData ? <KeptDataNotice locale={locale} /> : null}
        <Section>
          {user.email ? (
            <ListRow
              title={user.email}
              leadingIcon="person-circle-outline"
              divider
            />
          ) : null}
          <ListRow
            testID="signOutItem"
            title={m.settingsSignOut}
            leadingIcon="log-out-outline"
            destructive
            onPress={() => setAsking(true)}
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
        visible={asking}
        title={m.connectedSignOutTitle}
        description={m.connectedSignOutBody}
        confirmLabel={m.settingsSignOut}
        cancelLabel={m.commonCancel}
        destructive
        confirmTestID="confirmSignOut"
        onCancel={() => setAsking(false)}
        onConfirm={() => {
          setAsking(false);
          onSignOut();
        }}
      />
    </Screen>
  );
}
