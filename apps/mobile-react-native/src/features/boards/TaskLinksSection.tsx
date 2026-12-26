import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { TaskHistorySectionCard } from './TaskHistorySectionCard';
import { TaskLinkGroupList } from './TaskLinkGroupList';
import {
  formatTaskLinkLabel,
  groupTaskLinksByKind,
  MAX_TASK_LINK_URL_LENGTH,
  normalizeHttpsTaskLinkUrl,
  resolveActionFailureMessage,
} from './taskHistoryLogic';
import type {
  TaskHistoryActionReturn,
  TaskHistoryFailureKind,
  TaskLink,
} from './taskHistoryTypes';

export interface TaskLinksSectionProps {
  /** Account + workspace identity; changing it resets drafts, dialogs, and ignores late answers. */
  scopeKey: string;
  taskId: string;
  status: ScreenStatus;
  links: readonly TaskLink[];
  canAddLink: boolean;
  canRemoveLink: boolean;
  locale?: Locale;
  offline?: boolean;
  loadFailure?: TaskHistoryFailureKind | null;
  errorBanner?: string | null;
  enabled?: boolean;
  onRetry?: () => void;
  onAddLink?: (url: string) => TaskHistoryActionReturn;
  onRemoveLink?: (link: TaskLink) => TaskHistoryActionReturn;
  onOpenLink?: (url: string) => void;
  onUnsavedChange?: (hasUnsaved: boolean) => void;
}

/**
 * Linked resources grouped by kind matching Flutter's `TaskLinksSection`.
 * Displays every link's host, opens only checked http/https addresses via
 * `onOpenLink`, keeps typed text on failed add, and confirms before removal.
 */
export function TaskLinksSection(props: TaskLinksSectionProps) {
  const contextKey = `${props.scopeKey}\u0000${props.taskId}`;
  return <TaskLinksSectionInner key={contextKey} {...props} />;
}

function TaskLinksSectionInner({
  status,
  links,
  canAddLink,
  canRemoveLink,
  locale = 'en',
  offline = false,
  loadFailure = null,
  errorBanner = null,
  enabled = true,
  onRetry,
  onAddLink,
  onRemoveLink,
  onOpenLink,
  onUnsavedChange,
}: TaskLinksSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [addingOpen, setAddingOpen] = useState(false);
  const [urlDraft, setUrlDraft] = useState('');
  const [addError, setAddError] = useState<string | null>(null);

  const [pendingRemove, setPendingRemove] = useState<TaskLink | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [confirmDiscardAdd, setConfirmDiscardAdd] = useState(false);

  const mountedRef = useRef(true);
  const addLock = useSubmitLock();
  const removeLock = useSubmitLock();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const canShowAdd = canAddLink && Boolean(onAddLink);
  const canShowRemove = canRemoveLink && Boolean(onRemoveLink);

  useEffect(() => {
    if (!canShowAdd && addingOpen) {
      setAddingOpen(false);
      setUrlDraft('');
      setAddError(null);
      setConfirmDiscardAdd(false);
    }
  }, [canShowAdd, addingOpen]);

  useEffect(() => {
    if (!canShowRemove && pendingRemove !== null) {
      setPendingRemove(null);
      setRemoveError(null);
    }
  }, [canShowRemove, pendingRemove]);

  const hasUnsaved = addingOpen && urlDraft.trim().length > 0;
  useEffect(() => {
    onUnsavedChange?.(hasUnsaved);
  }, [hasUnsaved, onUnsavedChange]);

  useEffect(() => {
    if (!hasUnsaved || typeof BackHandler?.addEventListener !== 'function') {
      return;
    }
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (addLock.isLocked) return true;
        setConfirmDiscardAdd(true);
        return true;
      }
    );
    return () => subscription.remove();
  }, [hasUnsaved, addLock.isLocked]);

  const groups = useMemo(() => groupTaskLinksByKind(links), [links]);

  const trimmedUrl = urlDraft.trim();
  const normalizedUrl = normalizeHttpsTaskLinkUrl(trimmedUrl);
  const validHttps = normalizedUrl !== null;
  const inlineInvalid = trimmedUrl.length > 0 && !validHttps;

  const handleSubmitAdd = () => {
    if (
      !onAddLink ||
      !canShowAdd ||
      !enabled ||
      offline ||
      normalizedUrl === null
    ) {
      return;
    }
    const targetUrl = normalizedUrl;
    setAddError(null);
    addLock.run(async () => {
      try {
        const result = await onAddLink(targetUrl);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabLinkFailed,
          locale,
          m.taskCollabLinkUrlInvalid
        );
        if (failure !== null) {
          setAddError(failure);
          return;
        }
        setUrlDraft('');
        setAddError(null);
        setAddingOpen(false);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setAddError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabLinkFailed,
            locale,
            m.taskCollabLinkUrlInvalid
          )
        );
      }
    });
  };

  const handleCancelAdd = () => {
    if (addLock.isLocked) return;
    if (urlDraft.trim().length > 0) {
      setConfirmDiscardAdd(true);
      return;
    }
    setAddingOpen(false);
    setAddError(null);
  };

  const handleConfirmRemove = () => {
    if (!pendingRemove || !onRemoveLink || !canShowRemove || offline) {
      return;
    }
    const target = pendingRemove;
    setRemoveError(null);
    removeLock.run(async () => {
      try {
        const result = await onRemoveLink(target);
        if (!mountedRef.current) return;
        const failure = resolveActionFailureMessage(
          result,
          false,
          m.taskCollabLinkFailed,
          locale
        );
        if (failure !== null) {
          setRemoveError(failure);
          return;
        }
        setPendingRemove(null);
        setRemoveError(null);
      } catch (error: unknown) {
        if (!mountedRef.current) return;
        setRemoveError(
          resolveActionFailureMessage(
            error,
            true,
            m.taskCollabLinkFailed,
            locale
          )
        );
      }
    });
  };

  const effectiveStatus: ScreenStatus =
    status === 'ready' && links.length === 0 ? 'empty' : status;

  const canOpenAddBar =
    (effectiveStatus === 'ready' || effectiveStatus === 'empty') &&
    !(offline && links.length === 0) &&
    canShowAdd;

  const removeTargetLabel = pendingRemove
    ? (() => {
        const label = formatTaskLinkLabel(pendingRemove);
        return label === pendingRemove.url
          ? pendingRemove.url
          : `${label} (${pendingRemove.url})`;
      })()
    : '';

  return (
    <TaskHistorySectionCard
      title={m.taskCollabLinkedResources}
      status={effectiveStatus}
      locale={locale}
      offline={offline}
      hasSavedContent={links.length > 0}
      loadFailure={loadFailure}
      errorBanner={errorBanner}
      emptyMessage={m.taskCollabNoLinks}
      loadErrorMessage={m.taskCollabLinksLoadFailed}
      onRetry={onRetry}
      testIDPrefix="task-links"
      trailing={
        canOpenAddBar && !addingOpen ? (
          <Button
            testID="task-link-add"
            label={m.taskCollabAddLink}
            icon="add"
            variant="ghost"
            size="sm"
            disabled={!enabled || offline}
            onPress={() => {
              setAddError(null);
              setAddingOpen(true);
            }}
          />
        ) : undefined
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        {addingOpen && canOpenAddBar ? (
          <Card testID="task-link-add-form">
            <View style={{ gap: theme.space['2'] }}>
              {addError ? (
                <Banner
                  testID="task-link-add-error"
                  tone="error"
                  title={addError}
                />
              ) : null}
              <TextField
                testID="task-link-url"
                value={urlDraft}
                onChangeText={(text) => {
                  setUrlDraft(text);
                  if (addError) setAddError(null);
                }}
                placeholder={m.taskCollabLinkUrlPlaceholder}
                errorText={
                  inlineInvalid ? m.taskCollabLinkUrlInvalid : undefined
                }
                maxLength={MAX_TASK_LINK_URL_LENGTH}
                keyboardType="url"
                autoCapitalize="none"
                autoCorrect={false}
                returnKeyType="done"
                editable={enabled && !offline && !addLock.isLocked}
                onSubmitEditing={handleSubmitAdd}
              />
              <View style={[styles.formActions, { gap: theme.space['2'] }]}>
                <IconButton
                  testID="task-link-add-cancel"
                  icon="close"
                  accessibilityLabel={m.commonCancel}
                  disabled={addLock.isLocked}
                  onPress={handleCancelAdd}
                />
                <Button
                  testID="task-link-add-submit"
                  label={m.taskCollabAdd}
                  size="sm"
                  loading={addLock.isLocked}
                  disabled={
                    !enabled || offline || !validHttps || addLock.isLocked
                  }
                  onPress={handleSubmitAdd}
                />
              </View>
            </View>
          </Card>
        ) : null}

        <TaskLinkGroupList
          groups={groups}
          locale={locale}
          canShowRemove={canShowRemove}
          enabled={enabled}
          offline={offline}
          removeLocked={removeLock.isLocked}
          onOpenLink={onOpenLink}
          onRequestRemove={(link) => {
            setRemoveError(null);
            setPendingRemove(link);
          }}
        />
      </View>

      <Dialog
        testID="task-link-remove-dialog"
        visible={canShowRemove && pendingRemove !== null}
        title={m.taskCollabRemoveLinkTitle}
        description={formatMessage(
          m.taskCollabRemoveLinkDescription,
          { target: removeTargetLabel },
          locale
        )}
        confirmLabel={m.taskCollabRemoveLink}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={removeLock.isLocked}
        onCancel={() => {
          if (!removeLock.isLocked) {
            setPendingRemove(null);
            setRemoveError(null);
          }
        }}
        onConfirm={handleConfirmRemove}
      >
        {removeError ? (
          <Banner
            testID="task-link-remove-error"
            tone="error"
            title={removeError}
          />
        ) : null}
      </Dialog>

      <Dialog
        testID="task-link-discard-dialog"
        visible={confirmDiscardAdd}
        title={m.taskDetailDiscardTitle}
        description={m.taskDetailDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
        destructive
        onCancel={() => setConfirmDiscardAdd(false)}
        onConfirm={() => {
          setConfirmDiscardAdd(false);
          setAddingOpen(false);
          setUrlDraft('');
          setAddError(null);
        }}
      />
    </TaskHistorySectionCard>
  );
}

const styles = StyleSheet.create({
  formActions: {
    flexDirection: 'row',
    justifyContent: 'flex-end',
    alignItems: 'center',
  },
});
