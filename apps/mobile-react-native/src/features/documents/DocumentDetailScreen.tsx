import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  Text,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  extractReaderPreview,
  parseDocumentContent,
  serializeDocumentContent,
  syncBadgeFor,
} from './documentContent';
import { DocumentLeaveConfirmDialog } from './DocumentEditChrome';
import { DocumentEditorBody, DocumentShareSheet } from './DocumentEditorBody';
import type {
  DocumentDetailData,
  DocumentSavePayload,
  DocumentSaveStatus,
} from './types';

export interface DocumentDetailScreenProps {
  scopeKey?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  document: DocumentDetailData | null;
  saveStatus?: DocumentSaveStatus;
  canManage?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onSave?: (payload: DocumentSavePayload) => void | Promise<void>;
  onTogglePublic?: (nextPublic: boolean) => boolean | Promise<boolean>;
  onDelete?: (documentId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

function resolveDocError(
  error: unknown,
  describeError: ((error: unknown) => string | null | undefined) | undefined,
  fallback: string
): string {
  const described = describeError?.(error)?.trim();
  return described && described.length > 0 ? described : fallback;
}

export function DocumentDetailScreen({
  scopeKey = 'default',
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  document,
  saveStatus = 'idle',
  canManage = true,
  describeError,
  onSave,
  onTogglePublic,
  onDelete,
  onBack,
  onRetry,
  errorDescription,
}: DocumentDetailScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const snapshot = useMemo(
    () => parseDocumentContent(document?.content ?? ''),
    [document?.content]
  );

  const identity = `${scopeKey}:${document?.id ?? 'none'}`;
  const [nameValue, setNameValue] = useState(document?.name ?? '');
  const [plainContent, setPlainContent] = useState(snapshot.plainText);
  const [blockEdits, setBlockEdits] = useState<Record<number, string>>({});
  const [nameTouched, setNameTouched] = useState(false);
  const [contentTouched, setContentTouched] = useState(false);
  const [baselineName, setBaselineName] = useState(document?.name ?? '');
  const [baselineContent, setBaselineContent] = useState(
    document?.content ?? ''
  );

  const [isEditing, setIsEditing] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [optimisticPublic, setOptimisticPublic] = useState(
    document?.isPublic ?? false
  );
  const [localError, setLocalError] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);

  const hydratedIdentityRef = useRef<string | null>(null);
  const epochRef = useRef(0);

  useEffect(() => {
    if (hydratedIdentityRef.current !== identity) {
      epochRef.current += 1;
      hydratedIdentityRef.current = document ? identity : null;
      const nextName = document?.name ?? '';
      setNameValue(nextName);
      setPlainContent(snapshot.plainText);
      setBlockEdits({});
      setNameTouched(false);
      setContentTouched(false);
      setBaselineName(nextName);
      setBaselineContent(document?.content ?? '');
      setIsEditing(false);
      setShareOpen(false);
      setConfirmDeleteOpen(false);
      setConfirmDiscardOpen(false);
      setOptimisticPublic(document?.isPublic ?? false);
      setLocalError(null);
      setShareError(null);
      return;
    }
    if (!document) return;
    if (!nameTouched) {
      setNameValue(document.name);
      setBaselineName(document.name);
    }
    if (!contentTouched) {
      setPlainContent(snapshot.plainText);
      setBlockEdits({});
      setBaselineContent(document.content);
    }
  }, [identity, document, snapshot, nameTouched, contentTouched]);

  const currentSerialized = useMemo(
    () => serializeDocumentContent(snapshot, blockEdits, plainContent),
    [snapshot, blockEdits, plainContent]
  );
  const isDirty =
    document !== null &&
    canManage &&
    !isNoPermission &&
    (nameValue !== baselineName || currentSerialized !== baselineContent);
  const latestRef = useRef({ name: nameValue, content: currentSerialized });
  latestRef.current = { name: nameValue, content: currentSerialized };

  const saveLock = useSubmitLock({
    onError: (err) =>
      setLocalError(resolveDocError(err, describeError, m.documentsSaveError)),
  });
  const deleteLock = useSubmitLock({
    onError: (err) => {
      setConfirmDeleteOpen(false);
      setLocalError(
        resolveDocError(err, describeError, m.commonSomethingWentWrong)
      );
    },
  });
  const shareLock = useSubmitLock({
    onError: (err) => {
      setOptimisticPublic(document?.isPublic ?? false);
      setShareError(
        resolveDocError(err, describeError, m.commonSomethingWentWrong)
      );
    },
  });

  useEffect(() => {
    if (!document || shareLock.isLocked) return;
    setOptimisticPublic(document.isPublic);
  }, [document?.id, document?.isPublic, shareLock.isLocked]);

  useEffect(() => {
    if ((!canManage || isNoPermission) && isEditing) setIsEditing(false);
    if ((!canManage || isNoPermission) && shareOpen) setShareOpen(false);
    if ((!canManage || isNoPermission) && confirmDeleteOpen)
      setConfirmDeleteOpen(false);
    if ((!canManage || isNoPermission) && confirmDiscardOpen)
      setConfirmDiscardOpen(false);
  }, [
    canManage,
    isNoPermission,
    isEditing,
    shareOpen,
    confirmDeleteOpen,
    confirmDiscardOpen,
  ]);

  // Intercept Android hardware back only when dirty and no modal already owns back.
  useEffect(() => {
    if (
      !isDirty ||
      !onBack ||
      shareOpen ||
      confirmDeleteOpen ||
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
  }, [confirmDeleteOpen, confirmDiscardOpen, isDirty, onBack, shareOpen]);

  const handleSave = () => {
    if (!document || !canManage || isNoPermission || !onSave) return;
    const submitted = latestRef.current;
    const epoch = epochRef.current;
    setLocalError(null);
    saveLock.run(async () => {
      await onSave({
        id: document.id,
        name: submitted.name,
        content: submitted.content,
      });
      if (
        epochRef.current === epoch &&
        latestRef.current.name === submitted.name &&
        latestRef.current.content === submitted.content
      ) {
        setBaselineName(submitted.name);
        setBaselineContent(submitted.content);
        setNameTouched(false);
        setContentTouched(false);
      }
    });
  };

  const handleTogglePublic = (next: boolean) => {
    if (!canManage || isNoPermission || !onTogglePublic) return;
    const previous = optimisticPublic;
    const epoch = epochRef.current;
    setOptimisticPublic(next);
    setShareError(null);
    shareLock.run(async () => {
      const ok = await onTogglePublic(next);
      if (epochRef.current !== epoch) return;
      if (!ok) {
        setOptimisticPublic(previous);
        setShareError(
          resolveDocError(
            new Error('TOGGLE_PUBLIC_FAILED'),
            describeError,
            m.commonSomethingWentWrong
          )
        );
      }
    });
  };

  const handleConfirmDelete = () => {
    if (!document || !canManage || isNoPermission || !onDelete) return;
    const id = document.id;
    const epoch = epochRef.current;
    deleteLock.run(async () => {
      await onDelete(id);
      if (epochRef.current === epoch) {
        setConfirmDeleteOpen(false);
        setShareOpen(false);
      }
    });
  };

  const handleBack = () => {
    if (!onBack) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  const effectiveSaveStatus: DocumentSaveStatus = saveLock.isLocked
    ? 'saving'
    : localError
      ? 'error'
      : saveStatus;
  const saveStatusText =
    effectiveSaveStatus === 'saving'
      ? m.documentsSaving
      : effectiveSaveStatus === 'saved'
        ? m.documentsSaved
        : effectiveSaveStatus === 'error'
          ? m.documentsSaveError
          : null;
  const headerTitle = isNoPermission
    ? m.documentsTitle
    : nameValue.trim().length > 0
      ? nameValue.trim()
      : (document?.displayTitle ?? m.documentsTitle);
  const syncBadge = syncBadgeFor(document?.syncState, m);
  const readerPreview = useMemo(() => {
    if (!snapshot.isTipTap) return plainContent;
    return extractReaderPreview(parseDocumentContent(currentSerialized));
  }, [snapshot.isTipTap, plainContent, currentSerialized]);

  return (
    <Screen
      title={headerTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
      headerRight={
        !isNoPermission && canManage && document ? (
          <View style={[styles.headerActions, { gap: theme.space['1'] }]}>
            <Button
              testID="document-mode-toggle"
              label={isEditing ? m.commonDone : m.commonEdit}
              size="sm"
              variant={isEditing ? 'primary' : 'outline'}
              onPress={() => setIsEditing((prev) => !prev)}
            />
            <IconButton
              testID="document-share-button"
              icon="share-outline"
              variant="surface"
              accessibilityLabel={m.documentsShare}
              onPress={() => {
                setShareError(null);
                setShareOpen(true);
              }}
            />
          </View>
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={document !== null}
        errorBanner={errorBanner}
        emptyIcon="document-text-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.documentsTitle,
          emptyDescription: m.documentsEmptyDescription,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        {document ? (
          <ScrollView
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={{
              paddingHorizontal: theme.mobile.gutter,
              paddingVertical: theme.space['4'],
              gap: theme.space['4'],
            }}
          >
            <View style={[styles.metaRow, { gap: theme.space['2'] }]}>
              <Text variant="small" tone="muted" style={styles.flex}>
                {`${document.ownerLabel} · ${document.editedAtLabel}`}
              </Text>
              <Badge
                label={
                  optimisticPublic
                    ? m.documentsFilterPublic
                    : m.documentsFilterPrivate
                }
                tone={optimisticPublic ? 'teal' : 'neutral'}
              />
              {syncBadge ? (
                <Badge label={syncBadge.label} tone={syncBadge.tone} />
              ) : null}
            </View>

            {saveStatusText ? (
              <Text
                testID="document-save-status"
                variant="small"
                tone={effectiveSaveStatus === 'error' ? 'destructive' : 'muted'}
              >
                {saveStatusText}
              </Text>
            ) : null}

            {localError ? (
              <Banner
                testID="document-detail-error"
                title={localError}
                tone="error"
              />
            ) : null}

            {isEditing && canManage && !isNoPermission ? (
              <DocumentEditorBody
                locale={locale}
                nameValue={nameValue}
                snapshot={snapshot}
                plainContent={plainContent}
                blockEdits={blockEdits}
                saving={saveLock.isLocked}
                hasSaveHandler={Boolean(onSave)}
                onNameChange={(next) => {
                  setLocalError(null);
                  setNameTouched(true);
                  setNameValue(next);
                }}
                onPlainContentChange={(next) => {
                  setLocalError(null);
                  setContentTouched(true);
                  setPlainContent(next);
                }}
                onBlockEditChange={(index, next) => {
                  setLocalError(null);
                  setContentTouched(true);
                  setBlockEdits((prev) => ({ ...prev, [index]: next }));
                }}
                onSave={handleSave}
              />
            ) : (
              <Card testID="document-reader-body">
                <View style={{ gap: theme.space['2'] }}>
                  <Text variant="ui">{headerTitle}</Text>
                  <Text
                    variant="body"
                    tone={readerPreview.trim().length > 0 ? 'default' : 'muted'}
                  >
                    {readerPreview.trim().length > 0
                      ? readerPreview
                      : m.documentsContentHint}
                  </Text>
                </View>
              </Card>
            )}
          </ScrollView>
        ) : null}
      </ScreenStateGate>

      <DocumentShareSheet
        visible={shareOpen}
        locale={locale}
        isPublic={optimisticPublic}
        canManage={canManage && !isNoPermission}
        shareLocked={shareLock.isLocked}
        deleteLocked={deleteLock.isLocked}
        shareError={shareError}
        hasTogglePublic={Boolean(onTogglePublic)}
        hasDelete={Boolean(onDelete)}
        onClose={() => {
          if (!shareLock.isLocked) setShareOpen(false);
        }}
        onTogglePublic={handleTogglePublic}
        onPressDelete={() => {
          setShareOpen(false);
          setConfirmDeleteOpen(true);
        }}
      />

      <Dialog
        visible={confirmDeleteOpen}
        title={m.documentsDelete}
        description={m.documentsDeleteConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleteLock.isLocked) setConfirmDeleteOpen(false);
        }}
        testID="document-delete-dialog"
      />

      <DocumentLeaveConfirmDialog
        visible={confirmDiscardOpen}
        locale={locale}
        onDiscard={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="document-discard-dialog"
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  headerActions: { flexDirection: 'row', alignItems: 'center' },
  metaRow: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap' },
});
