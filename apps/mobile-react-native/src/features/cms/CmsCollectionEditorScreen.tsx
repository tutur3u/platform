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
  Switch,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { CmsCollectionRecord, CmsCollectionSavePayload } from './types';

export interface CmsCollectionEditorScreenProps {
  /** Account + workspace key; changing it clears unsaved text and dialogs. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  collection: CmsCollectionRecord | null;
  canManage?: boolean;
  onSave?: (payload: CmsCollectionSavePayload) => void | Promise<void>;
  onDelete?: (collectionId: string) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

interface CollectionDraft {
  title: string;
  slug: string;
  collectionType: string;
  description: string;
  enabled: boolean;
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

export function CmsCollectionEditorScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  collection,
  canManage = true,
  onSave,
  onDelete,
  onBack,
  onRetry,
  errorDescription,
}: CmsCollectionEditorScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const isEditing = collection !== null;
  const identity = `${scopeKey}:cms-col:${collection?.id ?? 'new'}`;

  const sourceDraft = useMemo<CollectionDraft>(
    () => ({
      title: collection?.title ?? '',
      slug: collection?.slug ?? '',
      collectionType: collection?.collectionType ?? 'articles',
      description: collection?.description ?? '',
      enabled: collection?.enabled ?? true,
    }),
    [collection]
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
  const touchedFieldsRef = useRef<Set<keyof CollectionDraft>>(new Set());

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
      const next: CollectionDraft = { ...prev };
      const touched = touchedFieldsRef.current;
      if (!touched.has('title')) next.title = sourceDraft.title;
      if (!touched.has('slug') && (isEditing || !touched.has('title'))) {
        next.slug = sourceDraft.slug;
      }
      if (!touched.has('collectionType')) {
        next.collectionType = sourceDraft.collectionType;
      }
      if (!touched.has('description')) {
        next.description = sourceDraft.description;
      }
      if (!touched.has('enabled')) next.enabled = sourceDraft.enabled;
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

  const preservedLabels = useMemo(() => {
    const names: string[] = [];
    if (collection?.config && Object.keys(collection.config).length > 0) {
      names.push(m.cmsPreservedConfig);
    }
    if (
      collection?.extraFields &&
      Object.keys(collection.extraFields).length > 0
    ) {
      names.push(
        formatMessage(
          m.cmsPreservedExtraFields,
          { fields: Object.keys(collection.extraFields).join(', ') },
          locale
        )
      );
    }
    return names;
  }, [collection?.config, collection?.extraFields, locale, m]);

  const handleSave = () => {
    if (status === 'no-permission' || !canManage || !onSave) return;
    const submitted = latestRef.current;
    const title = submitted.title.trim();
    const slug = submitted.slug.trim();
    const collectionType = submitted.collectionType.trim();
    if (!title || !slug || !collectionType) {
      setValidationError(m.commonRequired);
      return;
    }
    setValidationError(null);
    setSaveError(null);
    const capturedIdentity = identity;
    const payload: CmsCollectionSavePayload = {
      id: collection?.id,
      title,
      slug,
      collectionType,
      description: submitted.description.trim() || null,
      enabled: submitted.enabled,
      ...(collection?.config !== undefined
        ? { config: collection.config }
        : {}),
      ...(collection?.extraFields !== undefined
        ? { extraFields: collection.extraFields }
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
    if (status === 'no-permission' || !canManage || !collection || !onDelete) {
      return;
    }
    setDeleteError(null);
    const capturedIdentity = identity;
    const targetId = collection.id;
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
        ? m.cmsEditCollection
        : m.cmsNewCollection;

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
        hasSavedContent={collection !== null || !isEditing}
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
              testID="cms-col-save-error"
              title={saveError}
              tone="error"
            />
          ) : null}
          {validationError ? (
            <Banner
              testID="cms-col-validation-error"
              title={validationError}
              tone="error"
            />
          ) : null}
          {preservedLabels.length > 0 ? (
            <Banner
              testID="cms-col-preserved-fields"
              tone="info"
              title={m.cmsPreservedFieldsTitle}
              description={preservedLabels.join(' · ')}
            />
          ) : null}

          <TextField
            testID="cms-col-title"
            label={m.cmsTitle}
            placeholder={m.inputPlaceholderCmsCollectionTitle}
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
            testID="cms-col-slug"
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
            testID="cms-col-type"
            label={m.cmsCollectionType}
            placeholder={m.inputPlaceholderCmsCollectionType}
            editable={canManage}
            value={draft.values.collectionType}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('collectionType');
              setValidationError(null);
              draft.updateField('collectionType', next);
            }}
          />

          <TextArea
            testID="cms-col-description"
            label={m.cmsDescription}
            placeholder={m.inputPlaceholderCmsCollectionDescription}
            editable={canManage}
            value={draft.values.description}
            onChangeText={(next) => {
              touchedFieldsRef.current.add('description');
              draft.updateField('description', next);
            }}
          />

          {isEditing ? (
            <Switch
              testID="cms-col-enabled"
              label={m.cmsCollectionEnabled}
              disabled={!canManage}
              value={draft.values.enabled}
              onValueChange={(next) => {
                touchedFieldsRef.current.add('enabled');
                draft.updateField('enabled', next);
              }}
            />
          ) : null}

          {canManage && onSave ? (
            <Button
              testID="cms-col-save"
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
              testID="cms-col-delete"
              label={m.cmsDeleteCollection}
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
        title={m.cmsDeleteCollection}
        description={m.cmsDeleteCollectionConfirm}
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
        testID="cms-col-delete-dialog"
      >
        {collection?.title ? (
          <Text variant="ui" testID="cms-col-delete-name">
            {collection.title}
          </Text>
        ) : null}
        {deleteError ? (
          <Banner
            testID="cms-col-delete-error"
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
        testID="cms-col-discard-dialog"
      />
    </Screen>
  );
}
