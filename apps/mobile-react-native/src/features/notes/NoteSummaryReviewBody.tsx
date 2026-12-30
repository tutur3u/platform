import React from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  ScreenStateGate,
  Select,
  Skeleton,
  Text,
  TextArea,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import type { AssistantLocalModelSpec } from '../assistant/partsTypes';
import {
  NOTES_SUMMARY_MAX_OUTPUT_CHARS,
  type NoteSummaryFailure,
  type NoteSummaryRunPhase,
} from './summaryTypes';

export interface NoteSummaryReviewBodyProps {
  locked: boolean;
  status: ScreenStatus;
  isNoPermission: boolean;
  offline: boolean;
  errorBanner: string | null;
  locale: Locale;
  deviceSupported: boolean;
  discoveringModels: boolean;
  verifiedModels: readonly AssistantLocalModelSpec[];
  selectedModelId: string | null;
  phase: NoteSummaryRunPhase;
  failure: NoteSummaryFailure | null;
  saveFailed: boolean;
  noteChangedSinceRun: boolean;
  streamingText: string;
  draftSummary: string;
  isBusy: boolean;
  isAppending: boolean;
  appendAttempted: boolean;
  appendCompleted: boolean;
  canEditNote: boolean;
  onSelectModel: (modelId: string) => void;
  onChangeDraftSummary: (next: string) => void;
  onRetry?: () => void;
}

function resolveFailureMessage(
  failure: NoteSummaryFailure,
  m: ReturnType<typeof getMessages>
): string {
  switch (failure) {
    case 'missingModel':
      return m.notesLocalAiMissingModel;
    case 'unsupported':
      return m.notesLocalAiUnsupported;
    case 'input':
      return m.notesLocalAiInput;
    case 'save':
      return m.notesLocalAiSaveError;
    case 'engine':
    default:
      return m.notesLocalAiEngine;
  }
}

export function NoteSummaryReviewBody({
  locked,
  status,
  isNoPermission,
  offline,
  errorBanner,
  locale,
  deviceSupported,
  discoveringModels,
  verifiedModels,
  selectedModelId,
  phase,
  failure,
  saveFailed,
  noteChangedSinceRun,
  streamingText,
  draftSummary,
  isBusy,
  isAppending,
  appendAttempted,
  appendCompleted,
  canEditNote,
  onSelectModel,
  onChangeDraftSummary,
  onRetry,
}: NoteSummaryReviewBodyProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (locked) {
    return null;
  }

  const hasDraftOrStream =
    draftSummary.trim().length > 0 || streamingText.length > 0;

  const effectiveStatus: ScreenStatus = isNoPermission
    ? 'no-permission'
    : (status === 'loading' || status === 'error') && hasDraftOrStream
      ? 'ready'
      : status;

  const hasVisibleContent =
    !isNoPermission && (status === 'ready' || hasDraftOrStream);

  const modelOptions: readonly SelectOption<string>[] = verifiedModels.map(
    (model) => ({
      value: model.id,
      label: model.name,
    })
  );

  const showEditor = phase === 'ready' || draftSummary.trim().length > 0;
  const showStreamingPreview =
    phase === 'working' && streamingText.length > 0 && !showEditor;

  return (
    <ScreenStateGate
      status={effectiveStatus}
      offline={offline}
      hasSavedContent={hasVisibleContent}
      errorBanner={isNoPermission ? null : errorBanner}
      emptyIcon="document-text-outline"
      onRetry={onRetry}
      labels={{
        loading: m.commonLoading,
        emptyTitle: m.notesLocalAiMissingModel,
        errorTitle: m.notesLocalAiEngine,
        retryLabel: m.commonRetry,
        offlineTitle: m.screenOfflineTitle,
        offlineDescription: m.screenOfflineDescription,
        noPermissionTitle: m.screenNoPermissionTitle,
        noPermissionDescription: m.screenNoPermissionDescription,
      }}
    >
      <View style={[styles.container, { gap: theme.space['3'] }]}>
        <Text variant="body-sm" tone="muted" testID="note-summary-description">
          {m.notesLocalAiDescription}
        </Text>

        {hasDraftOrStream && status === 'loading' ? (
          <Banner
            testID="note-summary-reloading-banner"
            tone="info"
            title={m.commonLoading}
          />
        ) : null}

        {hasDraftOrStream && status === 'error' && !errorBanner ? (
          <Banner
            testID="note-summary-status-error-banner"
            tone="error"
            title={m.notesLocalAiEngine}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {discoveringModels ? (
          <View
            testID="note-summary-discovering"
            style={{ gap: theme.space['2'] }}
          >
            <Skeleton width="100%" height={12} radius={theme.radius.full} />
            <Text variant="small" tone="muted">
              {m.commonLoading}
            </Text>
          </View>
        ) : null}

        {!deviceSupported ? (
          <Banner
            testID="note-summary-unsupported-banner"
            tone="error"
            title={m.notesLocalAiUnsupported}
          />
        ) : null}

        {!discoveringModels &&
        deviceSupported &&
        verifiedModels.length === 0 ? (
          <Banner
            testID="note-summary-missing-model-banner"
            tone="warning"
            title={m.notesLocalAiMissingModel}
          />
        ) : null}

        {!discoveringModels && verifiedModels.length > 0 ? (
          <Select
            testID="note-summary-model-select"
            label={m.notesLocalAiModel}
            placeholder={m.notesLocalAiModelPlaceholder}
            closeLabel={m.commonClose}
            value={selectedModelId}
            options={modelOptions}
            disabled={isBusy || isAppending || appendAttempted}
            onChange={onSelectModel}
          />
        ) : null}

        {phase === 'preparing' ? (
          <View
            testID="note-summary-preparing"
            style={{ gap: theme.space['2'] }}
          >
            <Banner tone="info" title={m.assistantLocalLoading} />
            <Skeleton width="100%" height={10} radius={theme.radius.full} />
          </View>
        ) : null}

        {phase === 'working' ? (
          <View testID="note-summary-working">
            <Badge tone="blue" label={m.notesLocalAiWorking} />
          </View>
        ) : null}

        {phase === 'stopped' ? (
          <Banner
            testID="note-summary-stopped-banner"
            tone="warning"
            title={m.notesLocalAiStopped}
          />
        ) : null}

        {noteChangedSinceRun && (phase === 'working' || phase === 'ready') ? (
          <Banner
            testID="note-summary-note-changed-banner"
            tone="warning"
            title={m.notesLocalAiNoteChangedNotice}
          />
        ) : null}

        {failure &&
        failure !== 'save' &&
        !(failure === 'unsupported' && !deviceSupported) ? (
          <Banner
            testID="note-summary-error-banner"
            tone="error"
            title={resolveFailureMessage(failure, m)}
          />
        ) : null}

        {saveFailed ? (
          <Banner
            testID="note-summary-save-error-banner"
            tone="error"
            title={m.notesLocalAiSaveError}
          />
        ) : null}

        {showStreamingPreview ? (
          <Card testID="note-summary-stream-preview">
            <Text variant="ui-sm" tone="muted" style={styles.previewHeading}>
              {m.notesLocalAiPreviewLabel}
            </Text>
            <Text variant="body" selectable testID="note-summary-stream-text">
              {streamingText}
            </Text>
          </Card>
        ) : null}

        {showEditor ? (
          <TextArea
            testID="note-summary-editor"
            label={m.notesLocalAiPreviewLabel}
            placeholder={m.notesLocalAiPreviewPlaceholder}
            accessibilityLabel={m.notesLocalAiPreviewLabel}
            value={draftSummary}
            onChangeText={onChangeDraftSummary}
            editable={
              !isBusy && !isAppending && !appendCompleted && canEditNote
            }
            minHeight={120}
            maxLength={NOTES_SUMMARY_MAX_OUTPUT_CHARS}
          />
        ) : null}
      </View>
    </ScreenStateGate>
  );
}

const styles = StyleSheet.create({
  container: {
    width: '100%',
  },
  previewHeading: {
    marginBottom: 6,
  },
});
