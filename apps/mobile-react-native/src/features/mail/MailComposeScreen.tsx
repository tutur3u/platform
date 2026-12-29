import React, { useMemo, useState } from 'react';
import { ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { MailComposeDraft } from './types';

export interface MailComposeScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  fromAddress: string;
  draftId?: string;
  initialTo?: string;
  initialCc?: string;
  initialBcc?: string;
  initialSubject?: string;
  initialBody?: string;
  sending?: boolean;
  onSend: (draft: MailComposeDraft) => void | Promise<void>;
  onSaveDraft?: (draft: MailComposeDraft) => void | Promise<void>;
  onDeleteDraft?: () => void | Promise<void>;
  onSubmitError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const RECIPIENT_SPLIT = /[,;\n]/;
const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function parseAddresses(raw: string): string[] {
  return raw
    .split(RECIPIENT_SPLIT)
    .map((part) => part.trim())
    .filter((part) => part.length > 0);
}

interface MailDraftFields {
  to: string;
  cc: string;
  bcc: string;
  subject: string;
  body: string;
}

export function MailComposeScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  fromAddress,
  draftId,
  initialTo = '',
  initialCc = '',
  initialBcc = '',
  initialSubject = '',
  initialBody = '',
  sending = false,
  onSend,
  onSaveDraft,
  onDeleteDraft,
  onSubmitError,
  onRetry,
  onBack,
}: MailComposeScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const sourceDraft = useMemo<MailDraftFields>(
    () => ({
      to: initialTo,
      cc: initialCc,
      bcc: initialBcc,
      subject: initialSubject,
      body: initialBody,
    }),
    [initialTo, initialCc, initialBcc, initialSubject, initialBody]
  );

  const { values, isDirty, updateField } = useHydratedDraft<MailDraftFields>({
    source: sourceDraft,
    ready: status === 'ready',
    identity: draftId ?? 'new',
  });

  const [toError, setToError] = useState<string | undefined>();
  const [ccError, setCcError] = useState<string | undefined>();
  const [bccError, setBccError] = useState<string | undefined>();
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const submitLock = useSubmitLock({
    locked: sending,
    onError: onSubmitError,
  });
  const deleteLock = useSubmitLock({ onError: onSubmitError });
  const anyLocked = submitLock.isLocked || deleteLock.isLocked;

  const buildDraft = (): MailComposeDraft => ({
    to: parseAddresses(values.to),
    cc: parseAddresses(values.cc),
    bcc: parseAddresses(values.bcc),
    subject: values.subject.trim(),
    bodyPlainText: values.body,
  });

  const handleBack = () => {
    if (!onBack || anyLocked) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
    } else {
      onBack();
    }
  };

  const handleSend = () => {
    if (anyLocked) return;
    const draft = buildDraft();
    const totalRecipients =
      draft.to.length + draft.cc.length + draft.bcc.length;
    const nextToError =
      totalRecipients === 0 ||
      draft.to.some((addr) => !EMAIL_PATTERN.test(addr))
        ? m.mailInvalidRecipient
        : undefined;
    const nextCcError = draft.cc.some((addr) => !EMAIL_PATTERN.test(addr))
      ? m.mailInvalidRecipient
      : undefined;
    const nextBccError = draft.bcc.some((addr) => !EMAIL_PATTERN.test(addr))
      ? m.mailInvalidRecipient
      : undefined;

    setToError(nextToError);
    setCcError(nextCcError);
    setBccError(nextBccError);

    if (nextToError || nextCcError || nextBccError) {
      return;
    }
    submitLock.run(() => onSend(draft));
  };

  const handleSaveDraft = () => {
    if (!onSaveDraft || anyLocked) return;
    submitLock.run(() => onSaveDraft(buildDraft()));
  };

  return (
    <Screen
      title={m.mailCompose}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      headerRight={
        <View style={styles.headerActions}>
          {draftId && onDeleteDraft ? (
            <IconButton
              icon="trash-outline"
              accessibilityLabel={m.mailDeleteDraft}
              disabled={anyLocked}
              onPress={() => setConfirmDeleteOpen(true)}
              testID="mail-delete-draft"
            />
          ) : null}
          {onSaveDraft ? (
            <IconButton
              icon="save-outline"
              accessibilityLabel={m.mailSaveDraft}
              disabled={anyLocked}
              onPress={handleSaveDraft}
              testID="mail-save-draft"
            />
          ) : null}
        </View>
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          fromAddress.length > 0 ||
          values.to.length > 0 ||
          values.subject.length > 0 ||
          values.body.length > 0
        }
        errorBanner={errorBanner}
        emptyIcon="mail-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.mailNoMailboxes,
          errorTitle: m.mailActionFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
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
          <Card>
            <Text variant="label" tone="muted">
              {m.mailFrom}
            </Text>
            <Text variant="ui">{fromAddress}</Text>
          </Card>

          <TextField
            label={m.mailTo}
            value={values.to}
            onChangeText={(next) => {
              updateField('to', next);
              if (toError) setToError(undefined);
            }}
            placeholder={m.profileEmailHint}
            errorText={toError}
            keyboardType="email-address"
            autoCapitalize="none"
            editable={!anyLocked}
            testID="mail-to-input"
          />

          <TextField
            label={m.mailCc}
            value={values.cc}
            onChangeText={(next) => {
              updateField('cc', next);
              if (ccError) setCcError(undefined);
              if (toError && next.trim().length > 0) setToError(undefined);
            }}
            placeholder={m.profileEmailHint}
            errorText={ccError}
            keyboardType="email-address"
            autoCapitalize="none"
            editable={!anyLocked}
            testID="mail-cc-input"
          />

          <TextField
            label={m.mailBcc}
            value={values.bcc}
            onChangeText={(next) => {
              updateField('bcc', next);
              if (bccError) setBccError(undefined);
              if (toError && next.trim().length > 0) setToError(undefined);
            }}
            placeholder={m.profileEmailHint}
            errorText={bccError}
            keyboardType="email-address"
            autoCapitalize="none"
            editable={!anyLocked}
            testID="mail-bcc-input"
          />

          <TextField
            label={m.mailSubject}
            value={values.subject}
            onChangeText={(next) => updateField('subject', next)}
            placeholder={m.inputPlaceholderMailSubject}
            editable={!anyLocked}
            testID="mail-subject-input"
          />

          <TextArea
            label={m.mailBody}
            value={values.body}
            onChangeText={(next) => updateField('body', next)}
            placeholder={m.mailBody}
            editable={!anyLocked}
            minHeight={160}
            testID="mail-body-input"
          />

          <Button
            label={m.mailSend}
            loading={submitLock.isLocked}
            disabled={anyLocked}
            onPress={handleSend}
            fullWidth
            testID="mail-send-button"
          />
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        testID="mail-delete-draft-dialog"
        visible={confirmDeleteOpen}
        title={m.mailDeleteDraft}
        description={m.mailDeleteDraftConfirmation}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onCancel={() => setConfirmDeleteOpen(false)}
        onConfirm={() => {
          if (!onDeleteDraft) return;
          deleteLock.run(async () => {
            await onDeleteDraft();
            setConfirmDeleteOpen(false);
          });
        }}
      />

      <Dialog
        testID="mail-discard-dialog"
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  headerActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
