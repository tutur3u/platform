import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Card,
  Dialog,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';

export interface UserProfileData {
  id: string;
  displayName: string;
  fullName: string;
  email: string;
  pendingEmail?: string | null;
  hasAvatar: boolean;
  avatarUrl?: string | null;
}

export interface ProfileDraft {
  displayName: string;
  fullName: string;
  email: string;
}

export interface ProfileScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  profile: UserProfileData | null;
  saving?: boolean;
  onSaveProfile: (draft: ProfileDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onPickAvatar?: () => void;
  onRemoveAvatar?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function ProfileScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  profile,
  saving = false,
  onSaveProfile,
  onSaveError,
  onPickAvatar,
  onRemoveAvatar,
  onRetry,
  onBack,
}: ProfileScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo<ProfileDraft>(
    () => ({
      displayName: profile?.displayName ?? '',
      fullName: profile?.fullName ?? '',
      email: profile?.email ?? '',
    }),
    [profile?.displayName, profile?.fullName, profile?.email]
  );

  const { values, isDirty, updateField } = useHydratedDraft<ProfileDraft>({
    source: sourceDraft,
    ready: status === 'ready' && profile !== null,
    identity: profile?.id ?? 'none',
  });

  const [submitted, setSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const displayNameError =
    submitted && values.displayName.trim().length === 0
      ? m.profileDisplayNameRequired
      : undefined;
  const fullNameError =
    submitted && values.fullName.trim().length === 0
      ? m.profileFullNameRequired
      : undefined;
  const emailError =
    submitted && !EMAIL_PATTERN.test(values.email.trim())
      ? m.profileInvalidEmail
      : undefined;

  const handleBack = () => {
    if (!onBack || isLocked) return;
    if (isDirty) {
      setConfirmDiscard(true);
    } else {
      onBack();
    }
  };

  const handleSave = () => {
    setSubmitted(true);
    const trimmedDisplay = values.displayName.trim();
    const trimmedFull = values.fullName.trim();
    const trimmedEmail = values.email.trim();
    if (
      isLocked ||
      trimmedDisplay.length === 0 ||
      trimmedFull.length === 0 ||
      !EMAIL_PATTERN.test(trimmedEmail)
    ) {
      return;
    }
    run(() =>
      onSaveProfile({
        displayName: trimmedDisplay,
        fullName: trimmedFull,
        email: trimmedEmail,
      })
    );
  };

  const heroName =
    profile?.displayName.trim() ||
    profile?.fullName.trim() ||
    profile?.email ||
    m.profileTitle;

  const effectiveStatus: ScreenStatus =
    status === 'ready' && profile === null ? 'empty' : status;

  const showRemoveAvatar = Boolean(profile?.hasAvatar && onRemoveAvatar);

  return (
    <Screen
      title={m.profileTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={profile !== null}
        errorBanner={errorBanner}
        emptyIcon="person-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.profileMissingValue,
          errorTitle: m.profileUpdateError,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {profile ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['4'],
            }}
          >
            <Card>
              <View style={[styles.heroRow, { gap: theme.space['3'] }]}>
                <Avatar
                  testID="profile-hero-avatar"
                  name={heroName}
                  uri={profile.avatarUrl}
                  size={56}
                />
                <View style={styles.flex}>
                  <Text variant="heading" numberOfLines={2}>
                    {heroName}
                  </Text>
                  <Text variant="body" tone="muted" numberOfLines={2}>
                    {profile.email || m.profileMissingValue}
                  </Text>
                </View>
              </View>
            </Card>

            {profile.pendingEmail ? (
              <Banner
                tone="info"
                title={formatMessage(m.profileEmailPendingChange, {
                  email: profile.pendingEmail,
                })}
              />
            ) : null}

            <Section title={m.profileAvatarSectionTitle}>
              <Card padded={false}>
                {onPickAvatar ? (
                  <ListRow
                    testID="profile-photo-row"
                    title={m.profilePhoto}
                    value={
                      profile.hasAvatar
                        ? m.profileMediaSet
                        : m.profileMissingValue
                    }
                    divider={showRemoveAvatar}
                    onPress={onPickAvatar}
                  />
                ) : null}
                {showRemoveAvatar && onRemoveAvatar ? (
                  <ListRow
                    testID="profile-remove-avatar-row"
                    title={m.profileRemoveAvatar}
                    destructive
                    disabled={isLocked}
                    onPress={() => run(() => onRemoveAvatar())}
                  />
                ) : null}
              </Card>
            </Section>

            <Section title={m.profileIdentitySectionTitle}>
              <Card>
                <View style={{ gap: theme.space['3'] }}>
                  <TextField
                    label={m.profileDisplayName}
                    value={values.displayName}
                    onChangeText={(next) => updateField('displayName', next)}
                    placeholder={m.profileDisplayNameHint}
                    helperText={m.profileDisplayNameDescription}
                    errorText={displayNameError}
                    editable={!isLocked}
                    testID="profile-display-name"
                  />
                  <TextField
                    label={m.profileFullName}
                    value={values.fullName}
                    onChangeText={(next) => updateField('fullName', next)}
                    placeholder={m.profileFullNameHint}
                    helperText={m.profileFullNameDescription}
                    errorText={fullNameError}
                    editable={!isLocked}
                    testID="profile-full-name"
                  />
                  <TextField
                    label={m.profileEmail}
                    value={values.email}
                    onChangeText={(next) => updateField('email', next)}
                    placeholder={m.profileEmailHint}
                    helperText={m.profileEmailDescription}
                    errorText={emailError}
                    keyboardType="email-address"
                    autoCapitalize="none"
                    editable={!isLocked}
                    testID="profile-email"
                  />
                  <Button
                    label={m.commonSave}
                    loading={isLocked}
                    disabled={isLocked}
                    onPress={handleSave}
                    fullWidth
                    testID="profile-save"
                  />
                </View>
              </Card>
            </Section>
          </ScrollView>
        ) : null}

        <Dialog
          testID="profile-discard-dialog"
          visible={confirmDiscard}
          title={m.officeDiscardTitle}
          description={m.officeDiscardMessage}
          confirmLabel={m.officeDiscard}
          cancelLabel={m.commonCancel}
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            onBack?.();
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  heroRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
