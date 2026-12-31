import React, { useState } from 'react';
import { ScrollView } from 'react-native';
import type { Profile, ProfileNames } from '../../data/account-settings-api';
import { getMessages, type Locale } from '../../l10n';
import type {
  Loaded,
  SaveProblem,
} from '../../state/account-settings-controller';
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  Text,
  TextField,
  useTheme,
} from '../../ui';
import { useHoldSignIn } from '../shell/signInHold';
import { useBack } from '../shell/useBack';
import { accountChangeProblem, accountGate } from './accountMessages';

/** The server takes no longer name. */
const NAME_LENGTH = 100;
const names = ['displayName', 'fullName'] as const;

/** The person's picture and names. */
export function ProfilePage({
  profile,
  email,
  saving,
  locale,
  onSave,
  onRetry,
  onClose,
}: {
  readonly profile: Loaded<Profile>;
  readonly email: string | null | undefined;
  readonly saving: boolean;
  readonly locale: Locale;
  readonly onSave: (
    names: Partial<ProfileNames>
  ) => Promise<SaveProblem | null>;
  readonly onRetry: () => void;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const { value } = profile;
  /** Only what was typed, so that a name changed elsewhere is not undone. */
  const [typed, setTyped] = useState<Partial<ProfileNames>>({});
  const [problem, setProblem] = useState<string | null>(null);
  const [leaving, setLeaving] = useState(false);

  const changes: Partial<Record<keyof ProfileNames, string>> = {};
  for (const name of names) {
    const text = typed[name]?.trim();
    if (value && text !== undefined && text !== value[name]) {
      changes[name] = text;
    }
  }
  const changed = Object.values(changes);
  useHoldSignIn(changed.length > 0);

  const back = () => {
    // Leaving would hide what came of it.
    if (saving) return;
    if (changed.length > 0) setLeaving(true);
    else onClose();
  };
  useBack(back);

  const save = async () => {
    setProblem(null);
    const failed = await onSave(changes);
    if (!failed) {
      onClose();
      return;
    }
    const text = accountChangeProblem(failed, locale);
    setProblem(failed.name ? `${texts[failed.name].label}: ${text}` : text);
  };

  const texts = {
    displayName: {
      label: m.profileDisplayName,
      placeholder: m.profileDisplayNameHint,
      missing: m.profileDisplayNameRequired,
    },
    fullName: {
      label: m.profileFullName,
      placeholder: m.profileFullNameHint,
      missing: m.profileFullNameRequired,
    },
  };
  return (
    <Screen
      testID="profilePage"
      title={m.profileTitle}
      onBack={back}
      backLabel={m.navBack}
    >
      <ScreenStateGate {...accountGate(profile, onRetry, locale)}>
        {value ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              gap: theme.space['4'],
            }}
          >
            <Avatar
              name={
                value.displayName || value.fullName || email || m.profileTitle
              }
              uri={value.avatarUrl}
              size={72}
            />
            {email ? <Text tone="muted">{email}</Text> : null}
            {names.map((name) => (
              <TextField
                key={name}
                testID={`profile-${name}`}
                label={texts[name].label}
                placeholder={texts[name].placeholder}
                value={typed[name] ?? value[name]}
                errorText={
                  changes[name] === '' ? texts[name].missing : undefined
                }
                maxLength={NAME_LENGTH}
                autoCapitalize="words"
                autoCorrect={false}
                editable={!saving}
                onChangeText={(text) =>
                  setTyped((old) => ({ ...old, [name]: text }))
                }
              />
            ))}
            {problem ? <Banner tone="error" title={problem} /> : null}
            <Button
              testID="profile-save"
              label={m.commonSave}
              loading={saving}
              disabled={changed.length === 0 || changed.includes('')}
              onPress={() => void save()}
            />
          </ScrollView>
        ) : null}
      </ScreenStateGate>
      <Dialog
        visible={leaving}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        confirmTestID="profile-discard"
        onCancel={() => setLeaving(false)}
        onConfirm={onClose}
      />
    </Screen>
  );
}
