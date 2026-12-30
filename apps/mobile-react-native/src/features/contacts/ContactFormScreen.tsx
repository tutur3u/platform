import React, { useMemo, useState } from 'react';
import { ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  Switch,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import type { ContactFormDraft, ContactGender } from './types';

export interface ContactFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  initialContact?: Partial<ContactFormDraft>;
  canEditPrivateProfile?: boolean;
  saving?: boolean;
  onSave: (draft: ContactFormDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

interface ContactDraftFields {
  fullName: string;
  displayName: string;
  email: string;
  phone: string;
  address: string;
  gender: ContactGender;
  note: string;
  isGuest: boolean;
  archived: boolean;
}

export function ContactFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  initialContact,
  canEditPrivateProfile = true,
  saving = false,
  onSave,
  onSaveError,
  onRetry,
  onBack,
}: ContactFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo<ContactDraftFields>(
    () => ({
      fullName: initialContact?.fullName ?? '',
      displayName: initialContact?.displayName ?? '',
      email: initialContact?.email ?? '',
      phone: initialContact?.phone ?? '',
      address: initialContact?.address ?? '',
      gender: initialContact?.gender ?? '',
      note: initialContact?.note ?? '',
      isGuest: initialContact?.isGuest ?? false,
      archived: initialContact?.archived ?? false,
    }),
    [
      initialContact?.fullName,
      initialContact?.displayName,
      initialContact?.email,
      initialContact?.phone,
      initialContact?.address,
      initialContact?.gender,
      initialContact?.note,
      initialContact?.isGuest,
      initialContact?.archived,
    ]
  );

  const { values, isDirty, updateField } = useHydratedDraft<ContactDraftFields>(
    {
      source: sourceDraft,
      ready: status === 'ready',
      identity: initialContact?.id ?? 'new',
    }
  );

  const [submitted, setSubmitted] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const genderOptions = useMemo<readonly SelectOption<ContactGender>[]>(
    () => [
      { value: '', label: m.crmGenderUnset },
      { value: 'MALE', label: m.crmGenderMale },
      { value: 'FEMALE', label: m.crmGenderFemale },
      { value: 'OTHER', label: m.crmGenderOther },
    ],
    [m.crmGenderFemale, m.crmGenderMale, m.crmGenderOther, m.crmGenderUnset]
  );

  const nameMissing =
    values.fullName.trim().length === 0 &&
    values.displayName.trim().length === 0;
  const trimmedEmail = values.email.trim();
  const emailInvalid =
    trimmedEmail.length > 0 && !EMAIL_PATTERN.test(trimmedEmail);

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
    if (isLocked || nameMissing || emailInvalid) return;
    run(() =>
      onSave({
        id: initialContact?.id,
        fullName: values.fullName.trim(),
        displayName: values.displayName.trim(),
        email: trimmedEmail,
        phone: values.phone.trim(),
        address: values.address.trim(),
        gender: values.gender,
        note: values.note.trim(),
        isGuest: values.isGuest,
        archived: values.archived,
      })
    );
  };

  return (
    <Screen
      title={initialContact?.id ? m.crmEditUser : m.crmCreateUser}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          initialContact !== undefined ||
          values.fullName.length > 0 ||
          values.displayName.length > 0
        }
        errorBanner={errorBanner}
        emptyIcon="person-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.contactsEmpty,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.contactsTitle,
          noPermissionDescription: m.contactsPermissionDenied,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          <TextField
            label={m.crmFullName}
            value={values.fullName}
            onChangeText={(next) => updateField('fullName', next)}
            placeholder={m.inputPlaceholderFullName}
            errorText={
              submitted && nameMissing ? m.crmContactNameRequired : undefined
            }
            editable={!isLocked}
            testID="contact-full-name"
          />

          <TextField
            label={m.crmDisplayName}
            value={values.displayName}
            onChangeText={(next) => updateField('displayName', next)}
            placeholder={m.inputPlaceholderDisplayName}
            editable={!isLocked}
            testID="contact-display-name"
          />

          <TextField
            label={m.profileEmail}
            value={values.email}
            onChangeText={(next) => updateField('email', next)}
            placeholder={m.profileEmailHint}
            errorText={
              submitted && emailInvalid ? m.profileInvalidEmail : undefined
            }
            keyboardType="email-address"
            autoCapitalize="none"
            editable={!isLocked}
            testID="contact-email"
          />

          <TextField
            label={m.crmPhone}
            value={values.phone}
            onChangeText={(next) => updateField('phone', next)}
            placeholder={m.inputPlaceholderPhone}
            keyboardType="phone-pad"
            editable={!isLocked}
            testID="contact-phone"
          />

          <TextField
            label={m.crmAddress}
            value={values.address}
            onChangeText={(next) => updateField('address', next)}
            placeholder={m.inputPlaceholderAddress}
            editable={!isLocked}
            testID="contact-address"
          />

          {canEditPrivateProfile ? (
            <Select<ContactGender>
              label={m.crmGender}
              value={values.gender}
              options={genderOptions}
              placeholder={m.crmGenderUnset}
              closeLabel={m.commonClose}
              disabled={isLocked}
              onChange={(next) => updateField('gender', next)}
              testID="contact-gender"
            />
          ) : null}

          <TextArea
            label={m.crmNote}
            value={values.note}
            onChangeText={(next) => updateField('note', next)}
            placeholder={m.inputPlaceholderNote}
            editable={!isLocked}
            minHeight={112}
            testID="contact-note"
          />

          <Card>
            <View style={{ gap: theme.space['3'] }}>
              <Switch
                label={m.crmGuestUser}
                value={values.isGuest}
                disabled={isLocked}
                onValueChange={(next) => updateField('isGuest', next)}
                testID="contact-guest-switch"
              />
              <Switch
                label={m.crmArchived}
                value={values.archived}
                disabled={isLocked}
                onValueChange={(next) => updateField('archived', next)}
                testID="contact-archived-switch"
              />
            </View>
          </Card>

          <Button
            label={m.commonSave}
            loading={isLocked}
            disabled={isLocked}
            onPress={handleSave}
            fullWidth
            testID="contact-save"
          />
        </ScrollView>

        <Dialog
          testID="contact-discard-dialog"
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
