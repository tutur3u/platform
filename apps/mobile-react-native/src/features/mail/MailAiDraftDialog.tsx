import React, { useCallback, useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  TextArea,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  buildAiDraftRequest,
  getMaxAiDraftInstructionsLength,
  resolveActionErrorMessage,
} from './organizeHelpers';
import type {
  MailAiDraftApplyPayload,
  MailAiDraftRequest,
  MailAiDraftResult,
} from './organizeTypes';

export interface MailAiDraftDialogProps {
  /** Account + workspace scope key; changing it resets state and ignores late drafts. */
  scopeKey: string;
  /** Mailbox identifier; changing it resets state and ignores late drafts. */
  mailboxId: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  /** Mailbox compose/send permission (`_canSend` in Flutter). */
  canSend: boolean;
  /** Optional feature-level permission for AI drafting. */
  canUseAiDraft?: boolean;
  currentSubject: string;
  currentBody: string;
  /** When non-empty, rewrites only the selected passage without changing the subject. */
  selectedPassage?: string;
  recipients?: readonly string[];
  threadId?: string;
  onGenerate: (request: MailAiDraftRequest) => Promise<MailAiDraftResult>;
  /** Called ONLY when the person explicitly chooses Apply after reviewing the generated text. */
  onApply: (payload: MailAiDraftApplyPayload) => void;
  onRetry?: () => void;
  onClose: () => void;
}

interface PreviewState {
  subject: string;
  content: string;
  selectionOnly: boolean;
  bodySnapshot: string;
}

export function MailAiDraftDialog({
  scopeKey,
  mailboxId,
  visible,
  status = 'ready',
  offline = false,
  locale = 'en',
  canSend,
  canUseAiDraft = false,
  currentSubject,
  currentBody,
  selectedPassage,
  recipients = [],
  threadId,
  onGenerate,
  onApply,
  onRetry,
  onClose,
}: MailAiDraftDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const scopeIdentity = `${scopeKey}:${mailboxId}`;
  const prevScopeRef = useRef(scopeIdentity);
  const requestGenRef = useRef(0);

  const [instructions, setInstructions] = useState('');
  const [validationError, setValidationError] = useState<string | undefined>();
  const [generateError, setGenerateError] = useState<string | null>(null);
  const [preview, setPreview] = useState<PreviewState | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const resetLocalState = useCallback(() => {
    requestGenRef.current += 1;
    setInstructions('');
    setValidationError(undefined);
    setGenerateError(null);
    setPreview(null);
    setConfirmDiscardOpen(false);
  }, []);

  useEffect(() => {
    if (prevScopeRef.current !== scopeIdentity) {
      prevScopeRef.current = scopeIdentity;
      resetLocalState();
      if (visible) {
        onClose();
      }
    }
  }, [onClose, resetLocalState, scopeIdentity, visible]);

  useEffect(() => {
    if (!visible) {
      resetLocalState();
    }
  }, [resetLocalState, visible]);

  const effectiveStatus: ScreenStatus =
    !canSend || !canUseAiDraft || status === 'no-permission'
      ? 'no-permission'
      : status;

  const generateLock = useSubmitLock();

  const handleRequestClose = useCallback(() => {
    if (generateLock.isLocked) return;
    if (
      effectiveStatus === 'ready' &&
      preview === null &&
      instructions.trim().length > 0
    ) {
      setConfirmDiscardOpen(true);
      return;
    }
    resetLocalState();
    onClose();
  }, [
    effectiveStatus,
    generateLock.isLocked,
    instructions,
    onClose,
    preview,
    resetLocalState,
  ]);

  const handleConfirmDiscard = useCallback(() => {
    resetLocalState();
    onClose();
  }, [onClose, resetLocalState]);

  const handleGenerate = useCallback(() => {
    if (effectiveStatus !== 'ready' || offline || generateLock.isLocked) return;
    const trimmed = instructions.trim();
    if (trimmed.length === 0) {
      setValidationError(m.commonRequired);
      return;
    }
    const maxPromptLength = getMaxAiDraftInstructionsLength(selectedPassage);
    if (trimmed.length > maxPromptLength) {
      setValidationError(
        formatMessage(m.mailFieldMaxLength, { max: maxPromptLength }, locale)
      );
      return;
    }

    setValidationError(undefined);
    setGenerateError(null);
    setConfirmDiscardOpen(false);

    const generation = ++requestGenRef.current;
    const bodySnapshot = currentBody;
    const selectionOnly = Boolean(
      selectedPassage && selectedPassage.length > 0
    );
    const request = buildAiDraftRequest({
      instructions: trimmed,
      currentSubject,
      currentBody,
      selectedPassage,
      recipients,
      threadId,
    });

    generateLock.run(async () => {
      try {
        const result = await onGenerate(request);
        if (requestGenRef.current !== generation) return;
        if (!result || result.content.trim().length === 0) {
          setGenerateError(m.mailActionFailed);
          return;
        }
        setPreview({
          subject: result.subject,
          content: result.content,
          selectionOnly,
          bodySnapshot,
        });
      } catch (error: unknown) {
        if (requestGenRef.current !== generation) return;
        setGenerateError(resolveActionErrorMessage(error, m.mailActionFailed));
      }
    });
  }, [
    currentBody,
    currentSubject,
    effectiveStatus,
    generateLock,
    instructions,
    locale,
    m.commonRequired,
    m.mailActionFailed,
    m.mailFieldMaxLength,
    offline,
    onGenerate,
    recipients,
    selectedPassage,
    threadId,
  ]);

  const handleApply = useCallback(() => {
    if (!preview || effectiveStatus !== 'ready' || generateLock.isLocked)
      return;
    if (preview.selectionOnly && currentBody !== preview.bodySnapshot) {
      setGenerateError(m.mailAiDraftSelectionChanged);
      return;
    }
    const payload: MailAiDraftApplyPayload = preview.selectionOnly
      ? {
          content: preview.content,
          selectionOnly: true,
        }
      : {
          subject: preview.subject,
          content: preview.content,
          selectionOnly: false,
        };
    resetLocalState();
    onApply(payload);
    onClose();
  }, [
    currentBody,
    effectiveStatus,
    generateLock.isLocked,
    m.mailAiDraftSelectionChanged,
    onApply,
    onClose,
    preview,
    resetLocalState,
  ]);

  const handleCancelPreview = useCallback(() => {
    resetLocalState();
    onClose();
  }, [onClose, resetLocalState]);

  const handleBackToPrompt = useCallback(() => {
    setPreview(null);
    setGenerateError(null);
  }, []);

  const sheetTitle =
    effectiveStatus === 'no-permission'
      ? m.mailTitle
      : preview
        ? m.mailAiDraftPreviewHeading
        : m.mailAiDraft;

  const renderFooter = () => {
    if (effectiveStatus !== 'ready') return undefined;

    if (confirmDiscardOpen) {
      return (
        <Card testID="mail-ai-discard-confirm">
          <View style={{ gap: theme.space['2'] }}>
            <Text variant="ui">{m.officeDiscardTitle}</Text>
            <Text variant="body-sm" tone="muted">
              {m.officeDiscardMessage}
            </Text>
            <View style={[styles.actions, { gap: theme.space['2'] }]}>
              <Button
                testID="mail-ai-discard-cancel"
                label={m.commonCancel}
                variant="outline"
                onPress={() => setConfirmDiscardOpen(false)}
                style={styles.actionButton}
              />
              <Button
                testID="mail-ai-discard-confirm-button"
                label={m.officeDiscard}
                variant="destructive"
                onPress={handleConfirmDiscard}
                style={styles.actionButton}
              />
            </View>
          </View>
        </Card>
      );
    }

    if (preview) {
      return (
        <View style={{ gap: theme.space['2'] }}>
          <View style={[styles.actions, { gap: theme.space['2'] }]}>
            <Button
              testID="mail-ai-preview-cancel"
              label={m.commonCancel}
              variant="outline"
              onPress={handleCancelPreview}
              style={styles.actionButton}
            />
            <Button
              testID="mail-ai-preview-apply"
              label={m.commonApply}
              variant="primary"
              onPress={handleApply}
              style={styles.actionButton}
            />
          </View>
          <Button
            testID="mail-ai-preview-edit-prompt"
            label={m.mailAiDraftEditPrompt}
            variant="ghost"
            onPress={handleBackToPrompt}
            fullWidth
          />
        </View>
      );
    }

    return (
      <View style={[styles.actions, { gap: theme.space['2'] }]}>
        <Button
          testID="mail-ai-cancel"
          label={m.commonCancel}
          variant="outline"
          disabled={generateLock.isLocked}
          onPress={handleRequestClose}
          style={styles.actionButton}
        />
        <Button
          testID="mail-ai-generate"
          label={m.mailGenerate}
          variant="primary"
          loading={generateLock.isLocked}
          disabled={offline || generateLock.isLocked}
          onPress={handleGenerate}
          style={styles.actionButton}
        />
      </View>
    );
  };

  const renderBody = () => {
    if (effectiveStatus === 'no-permission') {
      return (
        <EmptyState
          testID="mail-ai-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.mailTitle}
          description={m.mailAccessRequired}
        />
      );
    }

    if (effectiveStatus === 'loading') {
      return <SkeletonRows count={3} loadingLabel={m.commonLoading} />;
    }

    if (effectiveStatus === 'error') {
      return (
        <ErrorState
          testID="mail-ai-error-state"
          title={m.mailActionFailed}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (effectiveStatus === 'empty') {
      return (
        <EmptyState
          testID="mail-ai-empty-state"
          icon="mail-outline"
          tone="blue"
          title={m.mailNoMailboxes}
        />
      );
    }

    if (preview) {
      return (
        <View testID="mail-ai-preview" style={{ gap: theme.space['3'] }}>
          <Banner
            testID="mail-ai-review-notice"
            tone="info"
            title={m.mailAiDraftRewriteNotice}
          />
          {generateError ? (
            <Banner testID="mail-ai-error" tone="error" title={generateError} />
          ) : null}
          {!preview.selectionOnly ? (
            <Card>
              <View style={{ gap: theme.space['1'] }}>
                <Text variant="label" tone="muted">
                  {m.mailSubject}
                </Text>
                <Text testID="mail-ai-preview-subject" variant="ui" selectable>
                  {preview.subject || m.mailNoSubject}
                </Text>
              </View>
            </Card>
          ) : null}
          <Card>
            <View style={{ gap: theme.space['1'] }}>
              <Text variant="label" tone="muted">
                {m.mailBody}
              </Text>
              <Text testID="mail-ai-preview-content" variant="body" selectable>
                {preview.content}
              </Text>
            </View>
          </Card>
        </View>
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="mail-ai-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.mailAiDraftOfflineNotice}
          />
        ) : null}

        {generateError ? (
          <Banner testID="mail-ai-error" tone="error" title={generateError} />
        ) : null}

        <TextArea
          testID="mail-ai-instructions-input"
          label={m.mailAiInstructions}
          placeholder={m.inputPlaceholderMailDraftInstructions}
          value={instructions}
          onChangeText={(next) => {
            setInstructions(next);
            if (validationError) setValidationError(undefined);
            if (generateError) setGenerateError(null);
            if (confirmDiscardOpen) setConfirmDiscardOpen(false);
          }}
          errorText={validationError}
          editable={!offline && !generateLock.isLocked}
          minHeight={112}
        />
      </View>
    );
  };

  return (
    <Sheet
      visible={visible}
      onClose={handleRequestClose}
      title={sheetTitle}
      closeLabel={m.commonClose}
      dismissDisabled={generateLock.isLocked}
      testID="mail-ai-draft-dialog"
      footer={renderFooter()}
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  actionButton: {
    flex: 1,
  },
});
