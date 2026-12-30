import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Select,
  Sheet,
  Switch,
  TextArea,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import type { ContactFeedbackItem, ContactFeedbackSavePayload } from './types';

export interface ContactFeedbackSheetProps {
  visible: boolean;
  scopeKey: string;
  contactId: string | null;
  sessionId: number;
  editingFeedback: ContactFeedbackItem | null;
  availableGroups: readonly { id: string; name: string }[];
  canManageFeedback: boolean;
  locale: Locale;
  onClose: () => void;
  onAddFeedback?: (payload: ContactFeedbackSavePayload) => void | Promise<void>;
  onEditFeedback?: (
    feedbackId: string,
    payload: ContactFeedbackSavePayload
  ) => void | Promise<void>;
}

interface FeedbackDraft {
  groupId: string;
  content: string;
  requireAttention: boolean;
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  if (error instanceof Error && error.message.trim().length > 0) {
    return error.message.trim();
  }
  return fallback;
}

export function ContactFeedbackSheet({
  visible,
  scopeKey,
  contactId,
  sessionId,
  editingFeedback,
  availableGroups,
  canManageFeedback,
  locale,
  onClose,
  onAddFeedback,
  onEditFeedback,
}: ContactFeedbackSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [groupError, setGroupError] = useState<string | null>(null);
  const [contentError, setContentError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);

  const generationRef = useRef(0);
  const activeSubmitGenRef = useRef(0);
  const touchedFieldsRef = useRef<Set<keyof FeedbackDraft>>(new Set());

  const firstGroupId = availableGroups[0]?.id ?? '';
  const editingId = editingFeedback?.id ?? null;
  const editingGroupId = editingFeedback?.groupId ?? '';
  const editingContent = editingFeedback?.content ?? '';
  const editingRequireAttention = editingFeedback?.requireAttention ?? false;

  const sourceDraft = useMemo<FeedbackDraft>(
    () =>
      editingId !== null
        ? {
            groupId: editingGroupId,
            content: editingContent,
            requireAttention: editingRequireAttention,
          }
        : {
            groupId: firstGroupId,
            content: '',
            requireAttention: false,
          },
    [
      editingId,
      editingGroupId,
      editingContent,
      editingRequireAttention,
      firstGroupId,
    ]
  );

  const identity = visible
    ? `${scopeKey}:${contactId ?? 'none'}:${editingFeedback?.id ?? 'new'}:${sessionId}`
    : `closed:${scopeKey}:${contactId ?? 'none'}`;

  const feedbackDraft = useHydratedDraft<FeedbackDraft>({
    source: sourceDraft,
    ready: visible,
    identity,
  });

  const latestDraftRef = useRef(feedbackDraft.values);
  latestDraftRef.current = feedbackDraft.values;

  useEffect(() => {
    generationRef.current += 1;
    touchedFieldsRef.current.clear();
    setConfirmDiscardOpen(false);
    setGroupError(null);
    setContentError(null);
    setSubmitError(null);
  }, [scopeKey, contactId]);

  useEffect(() => {
    touchedFieldsRef.current.clear();
    setConfirmDiscardOpen(false);
    setGroupError(null);
    setContentError(null);
    setSubmitError(null);
  }, [visible, sessionId, editingFeedback?.id]);

  // Keep touched fields intact while refreshing untouched fields if fresh data arrives.
  useEffect(() => {
    if (!visible) return;
    if (touchedFieldsRef.current.size === 0) {
      feedbackDraft.reset(sourceDraft);
      return;
    }
    feedbackDraft.setValues((prev) => {
      const next: FeedbackDraft = { ...prev };
      let changed = false;
      if (
        !touchedFieldsRef.current.has('groupId') &&
        prev.groupId !== sourceDraft.groupId
      ) {
        next.groupId = sourceDraft.groupId;
        changed = true;
      }
      if (
        !touchedFieldsRef.current.has('content') &&
        prev.content !== sourceDraft.content
      ) {
        next.content = sourceDraft.content;
        changed = true;
      }
      if (
        !touchedFieldsRef.current.has('requireAttention') &&
        prev.requireAttention !== sourceDraft.requireAttention
      ) {
        next.requireAttention = sourceDraft.requireAttention;
        changed = true;
      }
      return changed ? next : prev;
    });
  }, [visible, sourceDraft, feedbackDraft.reset, feedbackDraft.setValues]);

  const submitLock = useSubmitLock({
    onError: (error) => {
      if (generationRef.current !== activeSubmitGenRef.current) return;
      setSubmitError(resolveErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const groupOptions = useMemo<readonly SelectOption<string>[]>(() => {
    const options: SelectOption<string>[] = availableGroups.map((g) => ({
      value: g.id,
      label: g.name,
    }));
    if (
      editingFeedback &&
      !options.some((opt) => opt.value === editingFeedback.groupId)
    ) {
      options.unshift({
        value: editingFeedback.groupId,
        label: editingFeedback.groupName,
      });
    }
    return options;
  }, [availableGroups, editingFeedback]);

  const updateDraftField = <K extends keyof FeedbackDraft>(
    key: K,
    value: FeedbackDraft[K]
  ) => {
    touchedFieldsRef.current.add(key);
    setSubmitError(null);
    if (key === 'groupId') setGroupError(null);
    if (key === 'content') setContentError(null);
    feedbackDraft.updateField(key, value);
  };

  const handleRequestClose = () => {
    if (submitLock.isLocked) return;
    if (feedbackDraft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setSubmitError(null);
    setGroupError(null);
    setContentError(null);
    onClose();
  };

  const isEditing = editingFeedback !== null;
  const canSubmit =
    canManageFeedback &&
    (isEditing ? Boolean(onEditFeedback) : Boolean(onAddFeedback));

  const handleSave = () => {
    if (!canSubmit || submitLock.isLocked) return;
    const submitted = latestDraftRef.current;
    const missingGroup = !submitted.groupId;
    const missingContent = submitted.content.trim().length === 0;
    setGroupError(missingGroup ? m.commonRequired : null);
    setContentError(missingContent ? m.commonRequired : null);
    if (missingGroup || missingContent) return;

    setSubmitError(null);
    const requestGen = generationRef.current;
    activeSubmitGenRef.current = requestGen;
    const payload: ContactFeedbackSavePayload = {
      groupId: submitted.groupId,
      content: submitted.content.trim(),
      requireAttention: submitted.requireAttention,
    };

    submitLock.run(async () => {
      if (editingFeedback && onEditFeedback) {
        await onEditFeedback(editingFeedback.id, payload);
      } else if (onAddFeedback) {
        await onAddFeedback(payload);
      }
      if (generationRef.current !== requestGen) return;
      touchedFieldsRef.current.clear();
      feedbackDraft.reset(sourceDraft);
      setSubmitError(null);
      onClose();
    });
  };

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={submitLock.isLocked}
        title={isEditing ? m.commonEdit : m.crmAddFeedback}
        closeLabel={m.commonClose}
        testID="contact-feedback-sheet"
      >
        <View style={{ gap: theme.space['3'] }}>
          {submitError ? (
            <Banner
              testID="contact-feedback-error"
              title={submitError}
              tone="error"
            />
          ) : null}

          <Select<string>
            testID="contact-feedback-group-select"
            label={m.crmGroup}
            placeholder={m.crmGroup}
            closeLabel={m.commonClose}
            value={feedbackDraft.values.groupId || null}
            options={groupOptions}
            errorText={groupError ?? undefined}
            disabled={submitLock.isLocked || !canSubmit || isEditing}
            onChange={(next) => updateDraftField('groupId', next)}
          />

          <TextArea
            testID="contact-feedback-input"
            label={m.crmFeedback}
            placeholder={m.inputPlaceholderFeedback}
            value={feedbackDraft.values.content}
            errorText={contentError ?? undefined}
            editable={!submitLock.isLocked && canSubmit}
            onChangeText={(next) => updateDraftField('content', next)}
          />

          <Switch
            testID="contact-feedback-attention-switch"
            label={m.crmRequireAttention}
            value={feedbackDraft.values.requireAttention}
            disabled={submitLock.isLocked || !canSubmit}
            onValueChange={(next) => updateDraftField('requireAttention', next)}
          />

          <Button
            testID="contact-feedback-save"
            label={m.commonSave}
            variant="primary"
            loading={submitLock.isLocked}
            disabled={submitLock.isLocked || !canSubmit}
            onPress={handleSave}
            fullWidth
          />
        </View>
      </Sheet>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedFieldsRef.current.clear();
          feedbackDraft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          setSubmitError(null);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="contact-feedback-discard-dialog"
      />
    </>
  );
}
