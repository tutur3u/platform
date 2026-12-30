import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import type {
  CmsCollectionRecord,
  CmsEntryRecord,
  CmsEntrySavePayload,
  CmsEntryStatus,
} from './types';

export interface CmsEntryEditorScreenProps {
  /** Account + workspace key; changing it clears draft, choices, and dialogs. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  entry: CmsEntryRecord | null;
  collections: readonly CmsCollectionRecord[];
  defaultCollectionId?: string | null;
  canManage?: boolean;
  onSave?: (payload: CmsEntrySavePayload) => void | Promise<void>;
  onDelete?: (entryId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface EntryDraft {
  collectionId: string;
  title: string;
  slug: string;
  subtitle: string;
  summary: string;
  status: CmsEntryStatus;
}

function slugify(raw: string): string {
  return raw
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function resolveErrorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message.trim().length > 0
    ? error.message
    : fallback;
}

export function CmsEntryEditorScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  entry,
  collections,
  defaultCollectionId = null,
  canManage = true,
  onSave,
  onDelete,
  onBack,
  onRetry,
  errorDescription,
}: CmsEntryEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isEditing = entry !== null;
  const identity = `${scopeKey}:cms-entry:${entry?.id ?? 'new'}`;
  const fallbackCollectionId =
    entry?.collectionId ?? defaultCollectionId ?? collections[0]?.id ?? '';

  const sourceDraft = useMemo<EntryDraft>(
    () => ({
      collectionId: fallbackCollectionId,
      title: entry?.title ?? '',
      slug: entry?.slug ?? '',
      subtitle: entry?.subtitle ?? '',
      summary: entry?.summary ?? '',
      status: entry?.status ?? 'draft',
    }),
    [entry, fallbackCollectionId]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: status === 'ready',
    identity,
  });

  const latestRef = useRef(draft.values);
  latestRef.current = draft.values;
  const activeIdentityRef = useRef(identity);
  activeIdentityRef.current = identity;
  const prevIdentityRef = useRef(identity);
  const slugEditedRef = useRef(isEditing);
  const touchedFieldsRef = useRef<Set<keyof EntryDraft>>(new Set());

  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [confirmDeleteOpen, setConfirmDeleteOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const saveLock = useSubmitLock();

  useEffect(() => {
    if (prevIdentityRef.current !== identity) {
      prevIdentityRef.current = identity;
      touchedFieldsRef.current.clear();
      slugEditedRef.current = isEditing;
      draft.reset(sourceDraft);
      setValidationError(null);
      setSaveError(null);
      setDeleteError(null);
      setConfirmDeleteOpen(false);
      setConfirmDiscardOpen(false);
      return;
    }

    if (status !== 'ready') return;
    if (touchedFieldsRef.current.size === 0) {
      draft.reset(sourceDraft);
      return;
    }
    draft.setValues((prev) => {
      const next: EntryDraft = { ...prev };
      const touched = touchedFieldsRef.current;
      if (!touched.has('collectionId')) {
        next.collectionId = sourceDraft.collectionId;
      }
      if (!touched.has('title')) next.title = sourceDraft.title;
      if (!touched.has('slug') && (isEditing || !touched.has('title'))) {
        next.slug = sourceDraft.slug;
      }
      if (!touched.has('subtitle')) next.subtitle = sourceDraft.subtitle;
      if (!touched.has('summary')) next.summary = sourceDraft.summary;
      if (!touched.has('status')) next.status = sourceDraft.status;
      return next;
    });
  }, [identity, isEditing, sourceDraft, status, draft.reset, draft.setValues]);

  useEffect(() => {
    if (status === 'no-permission' || !canManage) {
      setConfirmDeleteOpen(false);
      setDeleteError(null);
    }
    if (status === 'no-permission') {
      setConfirmDiscardOpen(false);
    }
  }, [status, canManage]);

  const collectionOptions = useMemo<readonly SelectOption<string>[]>(
    () => collections.map((col) => ({ value: col.id, label: col.title })),
    [collections]
  );

  const statusOptions = useMemo<readonly SelectOption<CmsEntryStatus>[]>(
    () => [
      { value: 'draft', label: m.cmsStatusDraft },
      { value: 'scheduled', label: m.cmsStatusScheduled },
      { value: 'published', label: m.cmsStatusPublished },
      { value: 'archived', label: m.cmsStatusArchived },
    ],
    [m]
  );

  const preservedLabels = useMemo(() => {
    const names: string[] = [];
    if (entry?.metadata && Object.keys(entry.metadata).length > 0) {
      names.push(m.cmsPreservedMetadata);
    }
    if (entry?.profileData && Object.keys(entry.profileData).length > 0) {
      names.push(m.cmsPreservedProfileData);
    }
    if (entry?.scheduledFor || entry?.publishedAt) {
      names.push(m.cmsPreservedSchedule);
    }
    if (entry?.extraFields && Object.keys(entry.extraFields).length > 0) {
      names.push(
        formatMessage(
          m.cmsPreservedExtraFields,
          { fields: Object.keys(entry.extraFields).join(', ') },
          locale
        )
      );
    }
    return names;
  }, [
    entry?.extraFields,
    entry?.metadata,
    entry?.profileData,
    entry?.publishedAt,
    entry?.scheduledFor,
    locale,
    m,
  ]);

  const handleSave = () => {
    if (status === 'no-permission' || !canManage || !onSave) return;
    const submitted = latestRef.current;
    const title = submitted.title.trim();
    const slug = submitted.slug.trim();
    const colId = submitted.collectionId || fallbackCollectionId;
    if (!title || !slug || !colId) {
      setValidationError(m.commonRequired);
      return;
    }
    setValidationError(null);
    setSaveError(null);
    const capturedIdentity = identity;
    const payload: CmsEntrySavePayload = {
      id: entry?.id,
      collectionId: colId,
      title,
      slug,
      subtitle: submitted.subtitle.trim() || null,
      summary: submitted.summary.trim() || null,
      status: submitted.status,
      ...(entry?.scheduledFor !== undefined
        ? { scheduledFor: entry.scheduledFor }
        : {}),
      ...(entry?.publishedAt !== undefined
        ? { publishedAt: entry.publishedAt }
        : {}),
      ...(entry?.metadata !== undefined ? { metadata: entry.metadata } : {}),
      ...(entry?.profileData !== undefined
        ? { profileData: entry.profileData }
        : {}),
      ...(entry?.extraFields !== undefined
        ? { extraFields: entry.extraFields }
        : {}),
    };
    saveLock.run(async () => {
      try {
        await onSave(payload);
        if (
          activeIdentityRef.current === capturedIdentity &&
          latestRef.current === submitted
        ) {
          touchedFieldsRef.current.clear();
          draft.reset(submitted);
        }
      } catch (error: unknown) {
        if (activeIdentityRef.current === capturedIdentity) {
          setSaveError(resolveErrorMessage(error, m.commonSomethingWentWrong));
        }
      }
    });
  };

  const handleConfirmDelete = () => {
    if (status === 'no-permission' || !canManage || !entry || !onDelete) return;
    setDeleteError(null);
    const capturedIdentity = identity;
    const targetId = entry.id;
    saveLock.run(async () => {
      try {
        await onDelete(targetId);
        if (activeIdentityRef.current === capturedIdentity) {
          setConfirmDeleteOpen(false);
        }
      } catch (error: unknown) {
        if (activeIdentityRef.current === capturedIdentity) {
          setDeleteError(
            resolveErrorMessage(error, m.commonSomethingWentWrong)
          );
        }
      }
    });
  };

  const handleBack = useCallback(() => {
    if (!onBack || saveLock.isLocked) return;
    if (confirmDeleteOpen) {
      setConfirmDeleteOpen(false);
      setDeleteError(null);
      return;
    }
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (status !== 'no-permission' && draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  }, [
    confirmDeleteOpen,
    confirmDiscardOpen,
    draft.isDirty,
    onBack,
    saveLock.isLocked,
    status,
  ]);

  useEffect(() => {
    if (!onBack) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleBack();
      return true;
    });
    return () => sub.remove();
  }, [handleBack, onBack]);

  const screenTitle =
    status === 'no-permission'
      ? m.cmsTitleApp
      : isEditing
        ? m.cmsEditEntry
        : m.cmsNewEntry;

  return (
    <Screen
      title={screenTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={entry !== null || collections.length > 0}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.cmsNoCollections,
          errorTitle: m.cmsLoadFailed,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.cmsNoAccess,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['3'],
          }}
        >
          {saveError ? (
            <Banner
              testID="cms-entry-save-error"
              title={saveError}
              tone="error"
            />
          ) : null}
          {validationError ? (
            <Banner
              testID="cms-entry-validation-error"
              title={validationError}
              tone="error"
            />
          ) : null}
          {preservedLabels.length > 0 ? (
            <Banner
              testID="cms-entry-preserved-fields"
              tone="info"
              title={m.cmsPreservedFieldsTitle}
              description={preservedLabels.join(' · ')}
            />
          ) : null}

          <TextField
            testID="cms-entry-title"
            label={m.cmsTitle}
            placeholder={m.inputPlaceholderCmsEntryTitle}
            editable={canManage}
            value={draft.values.title}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('title');
              setValidationError(null);
              draft.setValues((prev) => ({
                ...prev,
                title: next,
                slug:
                  !isEditing && !slugEditedRef.current
                    ? slugify(next)
                    : prev.slug,
              }));
            }}
          />

          <TextField
            testID="cms-entry-slug"
            label={m.cmsSlug}
            placeholder={m.inputPlaceholderCmsSlug}
            editable={canManage}
            value={draft.values.slug}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('slug');
              slugEditedRef.current = true;
              setValidationError(null);
              draft.updateField('slug', next);
            }}
          />

          <TextField
            testID="cms-entry-subtitle"
            label={m.cmsSubtitle}
            placeholder={m.inputPlaceholderCmsSubtitle}
            editable={canManage}
            value={draft.values.subtitle}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('subtitle');
              draft.updateField('subtitle', next);
            }}
          />

          <TextArea
            testID="cms-entry-summary"
            label={m.cmsSummary}
            placeholder={m.inputPlaceholderCmsSummary}
            editable={canManage}
            value={draft.values.summary}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('summary');
              draft.updateField('summary', next);
            }}
          />

          <Select<string>
            testID="cms-entry-collection"
            label={m.cmsCollection}
            placeholder={m.cmsCollection}
            closeLabel={m.commonClose}
            disabled={!canManage || isEditing}
            value={draft.values.collectionId || null}
            options={collectionOptions}
            onChange={(next) => {
              touchedFieldsRef.current.add('collectionId');
              draft.updateField('collectionId', next);
            }}
          />

          <Select<CmsEntryStatus>
            testID="cms-entry-status"
            label={m.cmsStatus}
            placeholder={m.cmsStatus}
            closeLabel={m.commonClose}
            disabled={!canManage}
            value={draft.values.status}
            options={statusOptions}
            onChange={(next) => {
              touchedFieldsRef.current.add('status');
              draft.updateField('status', next);
            }}
          />

          {canManage && onSave ? (
            <Button
              testID="cms-entry-save"
              label={m.commonSave}
              variant="primary"
              loading={saveLock.isLocked}
              disabled={saveLock.isLocked}
              onPress={handleSave}
              fullWidth
            />
          ) : null}

          {isEditing && canManage && onDelete ? (
            <Button
              testID="cms-entry-delete"
              label={m.cmsDeleteEntry}
              variant="destructive"
              disabled={saveLock.isLocked}
              onPress={() => {
                setDeleteError(null);
                setConfirmDeleteOpen(true);
              }}
              fullWidth
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDeleteOpen}
        title={m.cmsDeleteEntry}
        description={m.cmsDeleteEntryConfirm}
        confirmLabel={m.commonDelete}
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={saveLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!saveLock.isLocked) {
            setConfirmDeleteOpen(false);
            setDeleteError(null);
          }
        }}
        testID="cms-entry-delete-dialog"
      >
        {entry?.title ? (
          <Text variant="ui" testID="cms-entry-delete-name">
            {entry.title}
          </Text>
        ) : null}
        {deleteError ? (
          <Banner
            testID="cms-entry-delete-error"
            title={deleteError}
            tone="error"
          />
        ) : null}
      </Dialog>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          touchedFieldsRef.current.clear();
          draft.reset(sourceDraft);
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="cms-entry-discard-dialog"
      />
    </Screen>
  );
}
