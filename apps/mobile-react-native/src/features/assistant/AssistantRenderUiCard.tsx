import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Card,
  Dialog,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { AssistantRenderUiDisplayElement } from './AssistantRenderUiDisplay';
import {
  AssistantRenderUiInteractiveElement,
  INTERACTIVE_RENDER_UI_TYPES,
  type RenderUiInteractiveContext,
} from './AssistantRenderUiInputs';
import {
  MAX_TIME_TRACKING_FILES,
  buildChangePreviewFields,
  buildFormSubmissionMessage,
  collectRenderUiFormMetadata,
  formatUnknownResultAsPlainText,
  parseRenderUiIsoDateTime,
  parseRenderUiAmount,
  resolveRenderUiSpec,
  shouldUseTimeTrackingRequestAction,
  type RenderUiSpec,
} from './assistantRenderUiParser';
import type {
  AssistantChangePreviewField,
  AssistantRenderUiAction,
  AssistantRenderUiTasksInsight,
  AssistantRenderUiTimeStats,
  SafeToolLink,
} from './chatTypes';

const MAX_RENDER_DEPTH = 12;

export interface AssistantRenderUiCardProps {
  /** Required account + workspace key; resets form state, quiz/tabs, and confirmation dialog on change. */
  scopeKey: string;
  conversationId?: string | null;
  output: unknown;
  /** Required host check; returns true only for URLs belonging to our own server or file storage. */
  isOwnMediaUrl: (url: string) => boolean;
  locale?: Locale;
  canManage?: boolean;
  offline?: boolean;
  tasksInsight?: AssistantRenderUiTasksInsight | null;
  timeStats?: AssistantRenderUiTimeStats | null;
  onAction?: (action: AssistantRenderUiAction) => void | Promise<void>;
  onPickFiles?: (
    fieldKey: string
  ) => Promise<readonly string[]> | readonly string[];
  /** Readable name for an id in the question before a change, such as a wallet or category. */
  resolveFieldName?: (fieldKey: string, value: string) => string | null;
  onRequestOpenLink?: (link: SafeToolLink) => void;
  testID?: string;
}

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

/**
 * Safe generative UI renderer matching Flutter `AssistantRenderUi` (`assistant_render_ui.dart`):
 * - Everything from Mira/tools is untrusted plain data (never HTML, never auto-executed).
 * - Malformed specs or unknown element types degrade cleanly to plain text and never crash.
 * - Data-changing actions (`log_transaction`, `create_time_tracking_request`) show every exact
 *   field that would change in a confirmation dialog before firing, and double taps never run twice.
 */
export function AssistantRenderUiCard({
  scopeKey,
  conversationId = null,
  output,
  isOwnMediaUrl,
  locale = 'en',
  canManage = false,
  offline = false,
  tasksInsight = null,
  timeStats = null,
  onAction,
  onPickFiles,
  resolveFieldName,
  onRequestOpenLink,
  testID = 'assistant-render-ui',
}: AssistantRenderUiCardProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const submitLock = useSubmitLock();
  const epochRef = useRef(0);

  const [formState, setFormState] = useState<Record<string, unknown>>({});
  // Files come only from the person's own picker, never from the answer or a form value.
  const [pickedFiles, setPickedFiles] = useState<
    Readonly<Record<string, readonly string[]>>
  >({});
  const [selectedTabs, setSelectedTabs] = useState<Record<string, string>>({});
  const [flippedCards, setFlippedCards] = useState<Record<string, boolean>>({});
  const [quizAnswers, setQuizAnswers] = useState<Record<string, string>>({});
  const [actionError, setActionError] = useState<string | null>(null);
  const [actionSuccess, setActionSuccess] = useState<string | null>(null);
  const [pendingMutation, setPendingMutation] =
    useState<AssistantRenderUiAction | null>(null);

  useEffect(() => {
    epochRef.current += 1;
    setFormState({});
    setPickedFiles({});
    setSelectedTabs({});
    setFlippedCards({});
    setQuizAnswers({});
    setActionError(null);
    setActionSuccess(null);
    setPendingMutation(null);
  }, [scopeKey, conversationId]);

  const spec = useMemo(() => resolveRenderUiSpec(output), [output]);

  if (!spec) {
    const fallbackText = formatUnknownResultAsPlainText(output);
    return (
      <Card
        testID={`${testID}-plain-fallback`}
        style={{ gap: theme.space['1'] }}
      >
        <Badge label={m.assistantUnknownResultLabel} tone="neutral" />
        <Text variant="body-sm">{fallbackText || m.assistantToolStepDone}</Text>
      </Card>
    );
  }

  const executeAction = (action: AssistantRenderUiAction) => {
    if (!onAction || !canManage || offline) return;
    const captured = epochRef.current;
    setActionError(null);
    setActionSuccess(null);
    submitLock.run(async () => {
      try {
        await onAction(action);
        if (epochRef.current !== captured) return;
        setPendingMutation(null);
        setActionSuccess(m.assistantSubmitSuccess);
      } catch {
        if (epochRef.current !== captured) return;
        setPendingMutation(null);
        setActionError(m.commonSomethingWentWrong);
      }
    });
  };

  const handleUiActionTap = (label: string) => {
    const visible = label.trim();
    if (!canManage || offline || !onAction || visible.length === 0) return;
    executeAction({
      kind: 'ui_action',
      label: visible,
      formattedText: `### UI Action\n\n**Action**: ${visible}\n**Source**: ui`,
    });
  };

  const handleFormSubmitTap = (
    formElementId: string,
    title: string | null,
    explicitSubmitAction: string | null,
    submitParams: Record<string, unknown>,
    onSubmitPath: string | null,
    submitLabel: string
  ) => {
    if (!canManage || offline || !onAction) return;
    setActionError(null);
    setActionSuccess(null);

    const formMeta = collectRenderUiFormMetadata(spec, formElementId);
    const fileFieldSet = new Set(formMeta.fileFieldKeys);

    // Collect deduplicated file paths exclusively from the user's file picker
    // across every FileAttachmentInput field belonging to this form.
    const pickedPathSet = new Set<string>();
    for (const fileKey of formMeta.fileFieldKeys) {
      for (const rawPath of pickedFiles[fileKey] ?? []) {
        const trimmed = rawPath.trim();
        if (trimmed.length > 0) pickedPathSet.add(trimmed);
      }
    }
    const formPickedFiles = Array.from(pickedPathSet);

    const visibleValues: Record<string, unknown> = {
      ...formMeta.initialValues,
      ...formState,
    };
    for (const fileKey of fileFieldSet) {
      delete visibleValues[fileKey];
    }

    const sanitizedSubmitParams: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(submitParams)) {
      if (!fileFieldSet.has(k)) {
        sanitizedSubmitParams[k] = v;
      }
    }

    // Visible form fields override hidden submitParams when names collide.
    const merged = { ...sanitizedSubmitParams, ...visibleValues };

    const actionName = shouldUseTimeTrackingRequestAction(
      explicitSubmitAction,
      visibleValues,
      sanitizedSubmitParams,
      formPickedFiles.length
    )
      ? 'create_time_tracking_request'
      : (explicitSubmitAction ?? 'submit_form');

    if (actionName === 'log_transaction') {
      const amount = parseRenderUiAmount(merged.amount, locale);
      const walletId = asString(merged.walletId).trim();
      if (amount === null || walletId.length === 0) {
        setActionError(m.financeInvalidAmount);
        return;
      }
      const description = asString(merged.description).trim() || null;
      const categoryId = asString(merged.categoryId).trim() || null;
      const previewFields = buildChangePreviewFields([
        ['amount', amount],
        ['walletId', walletId],
        ['description', description],
        ['categoryId', categoryId],
      ]);
      setPendingMutation({
        kind: 'log_transaction',
        amount,
        walletId,
        description,
        categoryId,
        previewFields,
      });
      return;
    }

    if (actionName === 'create_time_tracking_request') {
      const reqTitle = asString(merged.title).trim();
      const rawStart = asString(merged.startTime).trim();
      const rawEnd = asString(merged.endTime).trim();
      const description = asString(merged.description).trim() || null;
      const categoryId = asString(merged.categoryId).trim() || null;
      if (!reqTitle || !rawStart || !rawEnd) {
        setActionError(m.commonRequired);
        return;
      }
      const startTime = parseRenderUiIsoDateTime(rawStart);
      const endTime = parseRenderUiIsoDateTime(rawEnd);
      if (
        !startTime ||
        !endTime ||
        Date.parse(endTime) <= Date.parse(startTime)
      ) {
        setActionError(m.timerInvalidDuration);
        return;
      }
      if (formPickedFiles.length > MAX_TIME_TRACKING_FILES) {
        setActionError(
          formatMessage(
            m.timerRequestProofImagesCount,
            { current: formPickedFiles.length, max: MAX_TIME_TRACKING_FILES },
            locale
          )
        );
        return;
      }
      const previewFields = buildChangePreviewFields([
        ['title', reqTitle],
        ['startTime', startTime],
        ['endTime', endTime],
        ['description', description],
        ['categoryId', categoryId],
        ['attachments', formPickedFiles],
      ]);
      setPendingMutation({
        kind: 'create_time_tracking_request',
        title: reqTitle,
        startTime,
        endTime,
        description,
        categoryId,
        imageLocalPaths: formPickedFiles,
        previewFields,
      });
      return;
    }

    if (actionName === '__ui_action__') {
      handleUiActionTap(submitLabel);
      return;
    }

    if (
      actionName === 'submit_form' ||
      (onSubmitPath && onSubmitPath.length > 0)
    ) {
      const submitValues: Record<string, unknown> = { ...visibleValues };
      for (const fileKey of formMeta.fileFieldKeys) {
        const pickedForKey = pickedFiles[fileKey];
        if (pickedForKey && pickedForKey.length > 0) {
          submitValues[fileKey] = [...pickedForKey];
        }
      }
      setPendingMutation({
        kind: 'submit_form',
        title,
        values: submitValues,
        formattedText: buildFormSubmissionMessage(
          title,
          submitValues,
          resolveFieldName
        ),
      });
    }
  };

  const interactiveCtx: RenderUiInteractiveContext = {
    testID,
    locale,
    canManage,
    offline,
    locked: submitLock.isLocked,
    hasActionHandler: Boolean(onAction),
    formState,
    pickedFiles,
    flippedCards,
    quizAnswers,
    onUpdateField: (key, value) =>
      setFormState((prev) => ({ ...prev, [key]: value })),
    onFlipCard: (cardKey, next) =>
      setFlippedCards((prev) => ({ ...prev, [cardKey]: next })),
    onSelectQuizAnswer: (quizKey, option) =>
      setQuizAnswers((prev) => ({ ...prev, [quizKey]: option })),
    onUiAction: handleUiActionTap,
    onFormSubmit: handleFormSubmitTap,
    onPickFiles: onPickFiles
      ? (fieldKey) => {
          const captured = epochRef.current;
          void Promise.resolve(onPickFiles(fieldKey)).then((paths) => {
            if (epochRef.current !== captured) return;
            setPickedFiles((prev) => ({ ...prev, [fieldKey]: [...paths] }));
          });
        }
      : undefined,
  };

  const renderElement = (
    elementId: string,
    tree: RenderUiSpec,
    depth: number,
    path: ReadonlySet<string>
  ): React.ReactNode => {
    if (depth > MAX_RENDER_DEPTH || path.has(elementId)) return null;
    const node = tree.elements[elementId];
    if (!node) {
      return (
        <Text key={elementId} variant="small" tone="muted">
          {elementId}
        </Text>
      );
    }

    const nextPath = new Set(path);
    nextPath.add(elementId);
    const renderedChildren = node.children.map((cid) => (
      <React.Fragment key={cid}>
        {renderElement(cid, tree, depth + 1, nextPath)}
      </React.Fragment>
    ));

    if (INTERACTIVE_RENDER_UI_TYPES.has(node.type)) {
      return (
        <AssistantRenderUiInteractiveElement
          key={elementId}
          elementId={elementId}
          node={node}
          renderedChildren={renderedChildren}
          ctx={interactiveCtx}
        />
      );
    }

    return (
      <AssistantRenderUiDisplayElement
        key={elementId}
        scopeKey={scopeKey}
        conversationId={conversationId}
        elementId={elementId}
        node={node}
        renderedChildren={renderedChildren}
        renderChildById={(cid) => renderElement(cid, tree, depth + 1, nextPath)}
        locale={locale}
        testID={testID}
        canManage={canManage}
        offline={offline}
        locked={submitLock.isLocked}
        hasActionHandler={Boolean(onAction)}
        selectedTabId={selectedTabs[elementId]}
        onSelectTab={(tabId) =>
          setSelectedTabs((prev) => ({ ...prev, [elementId]: tabId }))
        }
        onUiAction={handleUiActionTap}
        onRequestOpenLink={onRequestOpenLink}
        isOwnMediaUrl={isOwnMediaUrl}
        tasksInsight={tasksInsight}
        timeStats={timeStats}
      />
    );
  };

  const pendingFields: readonly AssistantChangePreviewField[] =
    pendingMutation &&
    (pendingMutation.kind === 'log_transaction' ||
      pendingMutation.kind === 'create_time_tracking_request')
      ? pendingMutation.previewFields
      : [];

  return (
    <View testID={testID} style={{ gap: theme.space['2'] }}>
      {actionError ? <Banner title={actionError} tone="error" /> : null}
      {actionSuccess ? <Banner title={actionSuccess} tone="success" /> : null}
      {renderElement(spec.root, spec, 0, new Set())}

      <Dialog
        visible={pendingMutation !== null}
        title={
          pendingMutation?.kind === 'submit_form'
            ? m.assistantFormSendTitle
            : m.assistantToolChangeConfirmTitle
        }
        description={
          pendingMutation?.kind === 'submit_form'
            ? m.assistantFormSendDescription
            : m.assistantToolChangeConfirmDescription
        }
        confirmLabel={
          pendingMutation?.kind === 'submit_form'
            ? m.assistantFormSendAction
            : m.assistantToolChangeConfirmAction
        }
        cancelLabel={m.commonCancel}
        confirmLoading={submitLock.isLocked}
        onConfirm={() => {
          if (pendingMutation) executeAction(pendingMutation);
        }}
        onCancel={() => setPendingMutation(null)}
        testID="assistant-tool-change-confirm-dialog"
      >
        <View style={{ gap: theme.space['1'] }}>
          {pendingMutation?.kind === 'submit_form' ? (
            <Text variant="body-sm">{pendingMutation.formattedText}</Text>
          ) : null}
          {pendingFields.map((field) => (
            <View key={field.key} style={styles.rowBetween}>
              <Text variant="label" tone="muted">
                {field.label}
              </Text>
              <Text variant="body-sm">
                {resolveFieldName?.(field.key, field.value) ?? field.value}
              </Text>
            </View>
          ))}
        </View>
      </Dialog>
    </View>
  );
}

const styles = StyleSheet.create({
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
