import React, { useEffect, useState } from 'react';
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
import { KeptDataNotice } from './KeptDataNotice';

export interface AccountScreenProps {
  readonly user: AccountUser;
  readonly keptData: boolean;
  readonly version: { readonly name: string; readonly build: string };
  readonly locale: Locale;
  /** Null until it was read. */
  readonly profile: Profile | null;
  readonly onOpenProfile: () => void;
  readonly onOpenSettings: () => void;
  /** What the person has of desktop Canary. Null shows nothing about it. */
  readonly canary: string | null;
  readonly onOpenCanary: () => void;
  readonly onBack: () => void;
  /** What signing out deletes although no server has it for certain. */
  readonly unsaved: (userId: string) => Promise<readonly MessageKey[]>;
  readonly onSignOut: () => void;
}

export function AccountScreen({
  user,
  keptData,
  version,
  locale,
  profile,
  onOpenProfile,
  onOpenSettings,
  canary,
  onOpenCanary,
  onBack,
  unsaved,
  onSignOut,
}: AccountScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const name = profile?.displayName || profile?.fullName;
  const [asking, setAsking] = useState(false);
  const [lost, setLost] = useState<readonly MessageKey[]>([]);
  useEffect(() => {
    let open = true;
    unsaved(user.id).then(
      (items) => {
        if (open) setLost(items);
      },
      // The phone cannot say what it keeps; signing out still works.
      () => {}
    );
    return () => {
      open = false;
    };
  }, [unsaved, user.id]);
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
          {canary ? (
            <ListRow
              testID="openCanary"
              title={m.canaryTitle}
              subtitle={canary}
              leadingIcon="desktop-outline"
              showChevron
              divider
              onPress={onOpenCanary}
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
        description={
          lost.length > 0
            ? `${formatMessage(m.connectedSignOutLoses, {
                items: lost.map((key) => m[key]).join(', '),
              })} ${m.connectedSignOutBody}`
            : m.connectedSignOutBody
        }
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
