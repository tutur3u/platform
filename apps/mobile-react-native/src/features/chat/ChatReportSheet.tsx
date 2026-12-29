import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Checkbox,
  Dialog,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  Text,
  TextArea,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  buildReportDraft,
  formatPersonName,
  isRateLimitedError,
} from './peopleSafety';
import {
  CHAT_REPORT_MAX_DETAILS_LENGTH,
  CHAT_REPORT_REASONS,
  type ChatReportDraft,
  type ChatReportMessageRef,
  type ChatReportReason,
  type ChatReportReceipt,
  type ChatUserProfile,
} from './peopleTypes';

export interface ChatReportSheetProps {
  visible: boolean;
  /** Account and workspace scope key; changing it resets all form state. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  subject: ChatUserProfile | null;
  message?: ChatReportMessageRef | null;
  /** Offers "Also block {name}", checked by default when true. */
  offerBlock?: boolean;
  onSubmitReport: (
    draft: ChatReportDraft,
    subject: ChatUserProfile
  ) => Promise<ChatReportReceipt | void> | ChatReportReceipt | void;
  onReported?: (result: {
    draft: ChatReportDraft;
    subject: ChatUserProfile;
    receipt?: ChatReportReceipt;
  }) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function ChatReportSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  locale = 'en',
  subject,
  message = null,
  offerBlock = true,
  onSubmitReport,
  onReported,
  onRetry,
  onClose,
}: ChatReportSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [reason, setReason] = useState<ChatReportReason | null>(null);
  const [details, setDetails] = useState('');
  const [alsoBlock, setAlsoBlock] = useState(offerBlock);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const generationRef = useRef(0);
  const prevScopeKeyRef = useRef(scopeKey);
  const prevSubjectIdRef = useRef<string | null>(subject?.id ?? null);
  const prevMessageIdRef = useRef<string | null>(message?.id ?? null);
  const prevOfferBlockRef = useRef(offerBlock);
  const prevVisibleRef = useRef(visible);

  const resetReportState = useCallback((nextOfferBlock: boolean) => {
    generationRef.current += 1;
    setReason(null);
    setDetails('');
    setAlsoBlock(nextOfferBlock);
    setSubmitError(null);
    setDiscardOpen(false);
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeKeyRef.current !== scopeKey;
    const nextSubjectId = subject?.id ?? null;
    const nextMessageId = message?.id ?? null;
    const targetChanged =
      !scopeChanged &&
      ((nextSubjectId !== null &&
        prevSubjectIdRef.current !== null &&
        nextSubjectId !== prevSubjectIdRef.current) ||
        (prevSubjectIdRef.current !== null &&
          nextMessageId !== prevMessageIdRef.current));

    if (scopeChanged || targetChanged) {
      prevScopeKeyRef.current = scopeKey;
      prevSubjectIdRef.current = nextSubjectId;
      prevMessageIdRef.current = nextMessageId;
      prevOfferBlockRef.current = offerBlock;
      resetReportState(offerBlock);
      if (visible) onClose();
      return;
    }

    if (nextSubjectId !== null) {
      prevSubjectIdRef.current = nextSubjectId;
      prevMessageIdRef.current = nextMessageId;
    }
    if (prevOfferBlockRef.current !== offerBlock) {
      prevOfferBlockRef.current = offerBlock;
      setAlsoBlock(offerBlock);
    }
  }, [
    message?.id,
    offerBlock,
    onClose,
    resetReportState,
    scopeKey,
    subject?.id,
    visible,
  ]);

  useEffect(() => {
    if (prevVisibleRef.current && !visible) {
      prevSubjectIdRef.current = null;
      prevMessageIdRef.current = null;
      resetReportState(offerBlock);
    }
    prevVisibleRef.current = visible;
  }, [offerBlock, resetReportState, visible]);

  const isNoPermission = status === 'no-permission';

  useEffect(() => {
    if (isNoPermission) {
      setDiscardOpen(false);
    }
  }, [isNoPermission]);

  const { isLocked, run } = useSubmitLock();
  const isDirty = reason !== null || details.trim().length > 0;

  const requestClose = useCallback(() => {
    if (isLocked) return;
    if (!isNoPermission && isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  }, [isDirty, isLocked, isNoPermission, onClose]);

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      requestClose();
      return true;
    });
    return () => sub.remove();
  }, [visible, requestClose]);

  const personName = formatPersonName(subject, m.chatUnknownSender);

  const sheetTitle =
    isNoPermission || subject === null
      ? m.chatSafetyReportTitle
      : message !== null
        ? m.chatSafetyReportMessage
        : formatMessage(m.chatSafetyReportUser, { name: personName });

  const reasonLabel = (item: ChatReportReason): string => {
    switch (item) {
      case 'spam':
        return m.chatSafetyReasonSpam;
      case 'harassment':
        return m.chatSafetyReasonHarassment;
      case 'hate':
        return m.chatSafetyReasonHate;
      case 'sexual':
        return m.chatSafetyReasonSexual;
      case 'violence':
        return m.chatSafetyReasonViolence;
      case 'impersonation':
        return m.chatSafetyReasonImpersonation;
      case 'other':
        return m.chatSafetyReasonOther;
    }
  };

  const handleSend = () => {
    if (
      isNoPermission ||
      subject === null ||
      reason === null ||
      offline ||
      isLocked
    ) {
      return;
    }
    setSubmitError(null);
    const generation = generationRef.current;
    const targetSubject = subject;
    const draft = buildReportDraft({
      subject: targetSubject,
      message,
      reason,
      details,
      offerBlock,
      alsoBlock,
    });

    run(async () => {
      try {
        const receipt = await onSubmitReport(draft, targetSubject);
        if (generationRef.current !== generation) return;
        onReported?.({
          draft,
          subject: targetSubject,
          receipt: receipt ?? undefined,
        });
        onClose();
      } catch (error: unknown) {
        if (generationRef.current !== generation) return;
        setSubmitError(
          isRateLimitedError(error)
            ? m.chatSafetyReportRateLimited
            : m.chatSafetyReportFailed
        );
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && subject === null ? 'empty' : status;

  const canShowFooter =
    !isNoPermission && effectiveStatus === 'ready' && subject !== null;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={requestClose}
        title={sheetTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="chat-report-sheet"
        footer={
          canShowFooter ? (
            <Button
              label={m.chatSafetySendReport}
              variant="primary"
              loading={isLocked}
              disabled={isLocked || offline || reason === null}
              onPress={handleSend}
              fullWidth
              testID="chat-report-send"
            />
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={effectiveStatus !== 'ready' && offline}
          hasSavedContent={!isNoPermission && subject !== null}
          emptyIcon="flag-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.chatNoDirectoryResults,
            errorTitle: m.commonSomethingWentWrong,
            retryLabel: m.chatRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.chatSafetyOfflineNotice,
            noPermissionTitle: m.chatNoAccessTitle,
            noPermissionDescription: m.chatNoAccessDescription,
          }}
        >
          {subject ? (
            <View style={{ gap: theme.space['3'] }}>
              <Text variant="body-sm" tone="muted" testID="chat-report-desc">
                {formatMessage(m.chatSafetyReportDescription, {
                  name: personName,
                })}
              </Text>

              {offline ? (
                <Banner
                  tone="offline"
                  title={m.screenOfflineTitle}
                  description={m.chatSafetyOfflineNotice}
                  testID="chat-report-offline"
                />
              ) : null}

              <Section title={m.chatSafetyReasonLabel}>
                {CHAT_REPORT_REASONS.map((item, index) => {
                  const selected = reason === item;
                  return (
                    <ListRow
                      key={item}
                      title={reasonLabel(item)}
                      selected={selected}
                      disabled={isLocked}
                      divider={index < CHAT_REPORT_REASONS.length - 1}
                      onPress={() => {
                        setReason(item);
                        setSubmitError(null);
                      }}
                      trailing={
                        selected ? (
                          <Ionicons
                            name="checkmark"
                            size={18}
                            color={theme.colors.primary}
                            accessible={false}
                            importantForAccessibility="no"
                          />
                        ) : undefined
                      }
                      testID={`chat-report-reason-${item}`}
                    />
                  );
                })}
              </Section>

              <TextArea
                label={m.chatSafetyDetailsLabel}
                placeholder={m.chatSafetyDetailsPlaceholder}
                value={details}
                editable={!isLocked}
                maxLength={CHAT_REPORT_MAX_DETAILS_LENGTH}
                minHeight={96}
                onChangeText={(next) => {
                  setDetails(next.slice(0, CHAT_REPORT_MAX_DETAILS_LENGTH));
                  setSubmitError(null);
                }}
                testID="chat-report-details"
              />

              {offerBlock ? (
                <Checkbox
                  checked={alsoBlock}
                  disabled={isLocked}
                  onChange={setAlsoBlock}
                  label={formatMessage(m.chatSafetyAlsoBlock, {
                    name: personName,
                  })}
                  testID="chat-report-also-block"
                />
              ) : null}

              {submitError ? (
                <Banner
                  tone="error"
                  title={submitError}
                  testID="chat-report-error"
                />
              ) : null}
            </View>
          ) : null}
        </ScreenStateGate>
      </Sheet>

      <Dialog
        visible={visible && !isNoPermission && discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setDiscardOpen(false)}
        onConfirm={() => {
          setDiscardOpen(false);
          setReason(null);
          setDetails('');
          setSubmitError(null);
          onClose();
        }}
        testID="chat-report-discard-dialog"
      />
    </>
  );
}
