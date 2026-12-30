import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  countCodePoints,
  extractErrorStatusCode,
  FEEDBACK_DETAILS_MAX_RUNES,
  FEEDBACK_SUBJECT_MAX_RUNES,
  isDeterministicRejectionStatus,
  isValidFeedbackMedia,
  type ProductFeedbackDraft,
  type ProductFeedbackMedia,
  type ProductFeedbackReceipt,
} from './types';

export interface ProductFeedbackScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it clears draft, pending keys, and receipts. */
  scopeKey: string;
  canManage?: boolean;
  /** False renders the signed-out failure message only. */
  isSignedIn?: boolean;
  /** Pre-existing unresolved idempotency reference loaded from parent state. */
  initialPendingKey?: string | null;
  /** Creates a new idempotency reference for a fresh submission attempt. */
  createIdempotencyKey: () => string;
  /** Persists the idempotency reference before dispatching a submission. */
  onPersistPendingKey?: (key: string) => void | Promise<void>;
  onSubmit: (
    draft: ProductFeedbackDraft,
    idempotencyKey: string
  ) => Promise<ProductFeedbackReceipt>;
  onCheckReceipt: (
    idempotencyKey: string
  ) => Promise<ProductFeedbackReceipt | null>;
  onClearPendingKey?: () => void | Promise<void>;
  onPickMedia?: () => Promise<ProductFeedbackMedia | null>;
  onRetry?: () => void;
  onBack?: () => void;
}

export function ProductFeedbackScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  canManage = true,
  isSignedIn = true,
  initialPendingKey = null,
  createIdempotencyKey,
  onPersistPendingKey,
  onSubmit,
  onCheckReceipt,
  onClearPendingKey,
  onPickMedia,
  onRetry,
  onBack,
}: ProductFeedbackScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [subject, setSubject] = useState('');
  const [details, setDetails] = useState('');
  const [media, setMedia] = useState<ProductFeedbackMedia | null>(null);
  const [subjectError, setSubjectError] = useState<string | null>(null);
  const [detailsError, setDetailsError] = useState<string | null>(null);
  const [pendingKey, setPendingKey] = useState<string | null>(
    initialPendingKey
  );
  const [frozenDraft, setFrozenDraft] = useState<ProductFeedbackDraft | null>(
    null
  );
  const [receipt, setReceipt] = useState<ProductFeedbackReceipt | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [editableFailure, setEditableFailure] = useState(false);
  const [hasUnresolvedOutcome, setHasUnresolvedOutcome] = useState(
    initialPendingKey !== null
  );
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const scopeEpochRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const localSubmissionStartedRef = useRef(false);

  useEffect(() => {
    if (prevScopeKeyRef.current === scopeKey) return;
    prevScopeKeyRef.current = scopeKey;
    scopeEpochRef.current += 1;
    localSubmissionStartedRef.current = false;
    setSubject('');
    setDetails('');
    setMedia(null);
    setSubjectError(null);
    setDetailsError(null);
    setPendingKey(initialPendingKey);
    setFrozenDraft(null);
    setReceipt(null);
    setStatusMessage(null);
    setEditableFailure(false);
    setHasUnresolvedOutcome(initialPendingKey !== null);
    setConfirmDiscardOpen(false);
  }, [initialPendingKey, scopeKey]);

  // Hydrate late-arriving initialPendingKey when no local submission has started.
  useEffect(() => {
    if (
      initialPendingKey &&
      !localSubmissionStartedRef.current &&
      pendingKey === null &&
      receipt === null
    ) {
      setPendingKey(initialPendingKey);
      setHasUnresolvedOutcome(true);
    }
  }, [initialPendingKey, pendingKey, receipt]);

  const hasUnsavedChanges =
    isSignedIn &&
    canManage &&
    !isNoPermission &&
    receipt === null &&
    (subject.trim().length > 0 ||
      details.trim().length > 0 ||
      media !== null ||
      frozenDraft !== null);

  useEffect(() => {
    if (!hasUnsavedChanges) {
      setConfirmDiscardOpen(false);
    }
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (
      !hasUnsavedChanges ||
      !onBack ||
      confirmDiscardOpen ||
      typeof BackHandler?.addEventListener !== 'function'
    ) {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setConfirmDiscardOpen(true);
        return true;
      }
    );
    return () => subscription.remove();
  }, [confirmDiscardOpen, hasUnsavedChanges, onBack]);

  const { isLocked, run } = useSubmitLock({
    onError: () => {
      setStatusMessage(m.feedbackFailure);
    },
  });

  const formLocked = !canManage || isLocked || pendingKey !== null;
  const canSubmit =
    canManage && !isLocked && !(pendingKey !== null && frozenDraft === null);

  const handleBack = () => {
    if (!onBack) return;
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const handlePickMedia = () => {
    if (formLocked || !onPickMedia) return;
    const epoch = scopeEpochRef.current;
    run(async () => {
      try {
        const picked = await onPickMedia();
        if (scopeEpochRef.current !== epoch || !picked) return;
        if (!isValidFeedbackMedia(picked)) {
          setStatusMessage(m.feedbackMediaLimit);
          return;
        }
        setMedia(picked);
        setStatusMessage(null);
      } catch {
        if (scopeEpochRef.current === epoch) {
          setStatusMessage(m.feedbackMediaLimit);
        }
      }
    });
  };

  const handleSubmit = () => {
    if (!canSubmit) return;

    if (!frozenDraft) {
      const subjectLen = countCodePoints(subject.trim());
      const detailsLen = countCodePoints(details.trim());
      const nextSubjectError =
        subjectLen < 1 || subjectLen > FEEDBACK_SUBJECT_MAX_RUNES
          ? m.feedbackSubjectRequired
          : null;
      const nextDetailsError =
        detailsLen < 1 || detailsLen > FEEDBACK_DETAILS_MAX_RUNES
          ? m.feedbackDetailsRequired
          : null;
      setSubjectError(nextSubjectError);
      setDetailsError(nextDetailsError);
      if (nextSubjectError || nextDetailsError) return;
    }

    const draft: ProductFeedbackDraft = frozenDraft ?? {
      title: subject.trim(),
      body: details.trim(),
      media,
    };
    const key = pendingKey ?? createIdempotencyKey();
    const epoch = scopeEpochRef.current;
    localSubmissionStartedRef.current = true;
    setFrozenDraft(draft);
    setStatusMessage(null);
    setEditableFailure(false);

    run(async () => {
      let dispatched = false;
      try {
        await onPersistPendingKey?.(key);
        if (scopeEpochRef.current !== epoch) return;
        setPendingKey(key);
        dispatched = true;
        const confirmed = await onSubmit(draft, key);
        if (scopeEpochRef.current !== epoch) return;
        await onClearPendingKey?.();
        if (scopeEpochRef.current !== epoch) return;
        setReceipt(confirmed);
        setHasUnresolvedOutcome(false);
        setPendingKey(null);
        setFrozenDraft(null);
        setMedia(null);
        setStatusMessage(null);
      } catch (error: unknown) {
        if (scopeEpochRef.current !== epoch) return;
        const statusCode = extractErrorStatusCode(error);
        const rejected = isDeterministicRejectionStatus(statusCode);
        const nextUnresolved =
          hasUnresolvedOutcome || (dispatched && !rejected);
        setHasUnresolvedOutcome(nextUnresolved);
        setEditableFailure(dispatched && rejected && !nextUnresolved);
        setStatusMessage(
          statusCode === 429 ? m.feedbackLimited : m.feedbackFailure
        );
      }
    });
  };

  const handleCheckReceipt = () => {
    if (isLocked || !pendingKey) return;
    const key = pendingKey;
    const epoch = scopeEpochRef.current;
    run(async () => {
      try {
        const found = await onCheckReceipt(key);
        if (scopeEpochRef.current !== epoch) return;
        if (!found) {
          setStatusMessage(m.feedbackPending);
          return;
        }
        await onClearPendingKey?.();
        if (scopeEpochRef.current !== epoch) return;
        setReceipt(found);
        setHasUnresolvedOutcome(false);
        setPendingKey(null);
        setFrozenDraft(null);
        setMedia(null);
        setStatusMessage(null);
      } catch {
        if (scopeEpochRef.current === epoch) {
          setStatusMessage(m.feedbackFailure);
        }
      }
    });
  };

  const handleEditRejected = () => {
    if (!editableFailure || hasUnresolvedOutcome || isLocked) return;
    const epoch = scopeEpochRef.current;
    run(async () => {
      try {
        await onClearPendingKey?.();
        if (scopeEpochRef.current !== epoch) return;
        setPendingKey(null);
        setFrozenDraft(null);
        setEditableFailure(false);
        setStatusMessage(null);
      } catch {
        if (scopeEpochRef.current === epoch) {
          setStatusMessage(m.feedbackFailure);
        }
      }
    });
  };

  if (!isSignedIn) {
    return (
      <Screen
        title={m.feedbackYourFeedback}
        onBack={onBack}
        backLabel={m.navBack}
      >
        <View style={[styles.center, { padding: theme.mobile.gutter }]}>
          <Text variant="body" align="center" testID="feedback-signed-out">
            {m.feedbackFailure}
          </Text>
        </View>
      </Screen>
    );
  }

  return (
    <Screen
      title={m.feedbackYourFeedback}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={receipt !== null || pendingKey !== null}
        errorBanner={errorBanner}
        emptyIcon="chatbubble-ellipses-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.feedbackYourFeedback,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.feedbackFailure,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          <Text variant="body-sm" tone="muted">
            {m.feedbackIntro}
          </Text>

          {receipt ? (
            <View style={{ gap: theme.space['2'] }}>
              <Banner
                tone="success"
                title={m.feedbackSent}
                testID="feedback-receipt-banner"
              />
              <Card>
                <Text selectable variant="body-sm" testID="feedback-receipt-id">
                  {receipt.id}
                </Text>
              </Card>
            </View>
          ) : (
            <>
              <Section title={m.feedbackYourFeedback} grouped={false}>
                <View style={{ gap: theme.space['3'] }}>
                  <TextField
                    label={m.feedbackSubject}
                    value={subject}
                    onChangeText={(next) => {
                      setSubject(next);
                      if (subjectError) setSubjectError(null);
                    }}
                    placeholder={m.feedbackSubjectPlaceholder}
                    errorText={subjectError ?? undefined}
                    editable={!formLocked}
                    maxLength={FEEDBACK_SUBJECT_MAX_RUNES}
                    testID="feedback-subject"
                  />
                  <TextArea
                    label={m.feedbackDetails}
                    value={details}
                    onChangeText={(next) => {
                      setDetails(next);
                      if (detailsError) setDetailsError(null);
                    }}
                    placeholder={m.feedbackDetailsPlaceholder}
                    helperText={m.feedbackDetailsHelper}
                    errorText={detailsError ?? undefined}
                    editable={!formLocked}
                    maxLength={FEEDBACK_DETAILS_MAX_RUNES}
                    minHeight={132}
                    testID="feedback-details"
                  />
                </View>
              </Section>

              <Section title={m.feedbackScreenshotGroup}>
                {media ? (
                  <ListRow
                    title={m.feedbackMediaSelected}
                    subtitle={m.feedbackRemoveMedia}
                    leadingIcon="image-outline"
                    leadingTone="blue"
                    disabled={formLocked}
                    onPress={
                      formLocked
                        ? undefined
                        : () => {
                            setMedia(null);
                            setStatusMessage(null);
                          }
                    }
                    testID="feedback-remove-media"
                  />
                ) : (
                  <ListRow
                    title={m.feedbackAttach}
                    subtitle={m.feedbackAttachDescription}
                    leadingIcon="image-outline"
                    leadingTone="default"
                    showChevron
                    disabled={formLocked || !onPickMedia}
                    onPress={
                      formLocked || !onPickMedia ? undefined : handlePickMedia
                    }
                    testID="feedback-attach-media"
                  />
                )}
              </Section>

              {pendingKey ? (
                <View style={{ gap: theme.space['2'] }}>
                  <Banner
                    tone="info"
                    title={m.feedbackPending}
                    actionLabel={m.feedbackCheckReceipt}
                    onAction={handleCheckReceipt}
                    testID="feedback-pending-banner"
                  />
                  <Card>
                    <Text
                      selectable
                      variant="body-sm"
                      testID="feedback-pending-key"
                    >
                      {pendingKey}
                    </Text>
                  </Card>
                </View>
              ) : null}

              {statusMessage ? (
                <Banner
                  tone="warning"
                  title={statusMessage}
                  testID="feedback-status-banner"
                />
              ) : null}

              {canManage ? (
                <Button
                  label={
                    isLocked
                      ? m.feedbackSending
                      : pendingKey === null
                        ? m.feedbackSend
                        : m.feedbackRetry
                  }
                  size="lg"
                  icon="send-outline"
                  loading={isLocked}
                  disabled={!canSubmit}
                  onPress={handleSubmit}
                  fullWidth
                  testID="feedback-submit"
                />
              ) : null}

              {editableFailure && canManage ? (
                <Button
                  label={m.feedbackEditRejected}
                  variant="ghost"
                  disabled={isLocked}
                  onPress={handleEditRejected}
                  fullWidth
                  testID="feedback-edit-rejected"
                />
              ) : null}
            </>
          )}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="feedback-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, justifyContent: 'center' },
});
