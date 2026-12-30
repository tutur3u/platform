import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  ScreenStateGate,
  Sheet,
  Text,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  categoryTokenLabel,
  categoryTokenToSorbetHue,
  extractSafeErrorMessage,
  normalizeCategoryColorToken,
} from './partsHelpers';
import {
  TIME_CATEGORY_COLOR_TOKENS,
  type TimeCategoryColorToken,
  type TimeCategoryRecord,
  type TimeCategorySavePayload,
} from './partsTypes';

export interface TimeCategoryEditorSheetProps {
  /** Account and workspace scope key; changing it resets drafts, closes dialogs, and ignores late results. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** Omit or pass null to create a category (matching Flutter CreateCategorySheet). */
  category?: TimeCategoryRecord | null;
  canManage?: boolean;
  /** Delete appears only in edit mode when both `canManage` and `canDelete` are true and `onDelete` is provided. */
  canDelete?: boolean;
  onSave: (
    payload: TimeCategorySavePayload,
    categoryId?: string
  ) => void | Promise<void>;
  onDelete?: (categoryId: string) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
}

const DEFAULT_CATEGORY_COLOR: TimeCategoryColorToken = 'BLUE';

interface CategoryDraft {
  readonly name: string;
  readonly color: TimeCategoryColorToken;
  readonly description: string;
}

export function TimeCategoryEditorSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  category = null,
  canManage = true,
  canDelete = false,
  onSave,
  onDelete,
  onClose,
  onRetry,
}: TimeCategoryEditorSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [retainedSnapshot, setRetainedSnapshot] = useState<{
    readonly scopeKey: string;
    readonly category: TimeCategoryRecord;
  } | null>(() => (visible && category ? { scopeKey, category } : null));

  useEffect(() => {
    if (!visible) {
      setRetainedSnapshot(null);
      return;
    }
    if (category) {
      setRetainedSnapshot((prev) =>
        prev && prev.scopeKey === scopeKey && prev.category === category
          ? prev
          : { scopeKey, category }
      );
      return;
    }
    setRetainedSnapshot((prev) =>
      prev && prev.scopeKey !== scopeKey ? null : prev
    );
  }, [visible, scopeKey, category]);

  const activeCategory = visible
    ? (category ??
      (retainedSnapshot && retainedSnapshot.scopeKey === scopeKey
        ? retainedSnapshot.category
        : null))
    : null;

  const isEdit = activeCategory !== null;
  const recordId = activeCategory?.id ?? 'new';
  const effectiveStatus: ScreenStatus = !canManage ? 'no-permission' : status;

  const sourceDraft = useMemo<CategoryDraft>(
    () => ({
      name: activeCategory?.name ?? '',
      color:
        normalizeCategoryColorToken(activeCategory?.color) ??
        DEFAULT_CATEGORY_COLOR,
      description: activeCategory?.description ?? '',
    }),
    [activeCategory?.name, activeCategory?.color, activeCategory?.description]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: visible && effectiveStatus === 'ready',
    identity: visible
      ? `${scopeKey}::category::${recordId}`
      : `${scopeKey}::category::closed`,
  });

  const [nameError, setNameError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [deleteDialogOpen, setDeleteDialogOpen] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const [discardDialogOpen, setDiscardDialogOpen] = useState(false);

  const scopeRecordKey = `${scopeKey}::${recordId}`;
  const scopeRecordRef = useRef(scopeRecordKey);
  scopeRecordRef.current = scopeRecordKey;
  const activeSaveKeyRef = useRef<string | null>(null);
  const activeDeleteKeyRef = useRef<string | null>(null);
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    activeSaveKeyRef.current = null;
    activeDeleteKeyRef.current = null;
    setNameError(null);
    setSaveError(null);
    setDeleteDialogOpen(false);
    setDeleteError(null);
    setDiscardDialogOpen(false);
  }, [scopeKey, recordId, visible]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    setRetainedSnapshot(null);
    if (visible) {
      onCloseRef.current();
    }
    // Clear state and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (activeSaveKeyRef.current !== scopeRecordRef.current) return;
      setSaveError(extractSafeErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const deleteLock = useSubmitLock({
    onError: (error) => {
      if (activeDeleteKeyRef.current !== scopeRecordRef.current) return;
      setDeleteError(
        extractSafeErrorMessage(error, m.commonSomethingWentWrong)
      );
    },
  });

  const isBusy = saveLock.isLocked || deleteLock.isLocked;
  const allowDelete =
    isEdit &&
    effectiveStatus === 'ready' &&
    canManage &&
    canDelete &&
    Boolean(onDelete);

  const handleRequestClose = () => {
    if (isBusy) return;
    if (effectiveStatus !== 'no-permission' && draft.isDirty) {
      setDiscardDialogOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (!canManage || effectiveStatus !== 'ready' || isBusy) return;
    const current = latestDraftRef.current;
    const trimmedName = current.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.commonRequired);
      return;
    }

    const submittedKey = scopeRecordRef.current;
    activeSaveKeyRef.current = submittedKey;
    setNameError(null);
    setSaveError(null);

    const trimmedDesc = current.description.trim();
    const payload: TimeCategorySavePayload = {
      name: trimmedName,
      color: current.color,
      description: trimmedDesc.length > 0 ? trimmedDesc : null,
    };

    const targetCategoryId = activeCategory?.id;
    saveLock.run(async () => {
      await onSave(payload, targetCategoryId);
      if (scopeRecordRef.current !== submittedKey) return;
      draft.reset(current);
      onClose();
    });
  };

  const handleConfirmDelete = () => {
    if (!activeCategory || !onDelete || !allowDelete || isBusy) return;
    const submittedKey = scopeRecordRef.current;
    activeDeleteKeyRef.current = submittedKey;
    setDeleteError(null);

    const targetCategoryId = activeCategory.id;
    deleteLock.run(async () => {
      await onDelete(targetCategoryId);
      if (scopeRecordRef.current !== submittedKey) return;
      setDeleteDialogOpen(false);
      onClose();
    });
  };

  const sheetTitle =
    effectiveStatus === 'no-permission'
      ? m.timerCategory
      : isEdit
        ? m.timerEditCategory
        : m.timerCreateCategory;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={isBusy}
        title={sheetTitle}
        closeLabel={m.commonClose}
        testID="time-category-editor-sheet"
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={effectiveStatus === 'ready'}
          errorBanner={errorBanner}
          emptyIcon="pricetag-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.timerNoCategory,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View style={{ gap: theme.space['4'] }}>
            {saveError ? (
              <Banner
                testID="time-category-save-error"
                tone="error"
                title={saveError}
              />
            ) : null}

            <TextField
              testID="time-category-name-input"
              label={m.timerCategoryName}
              placeholder={m.timerCategoryName}
              value={draft.values.name}
              editable={!isBusy}
              errorText={nameError ?? undefined}
              onChangeText={(next) => {
                setNameError(null);
                setSaveError(null);
                draft.updateField('name', next);
              }}
              onSubmitEditing={handleSave}
            />

            <View style={{ gap: theme.space['2'] }}>
              <Text variant="ui-sm">{m.timerCategoryColor}</Text>
              <View
                testID="time-category-color-grid"
                accessibilityRole="radiogroup"
                accessibilityLabel={m.timerCategoryColor}
                style={[styles.colorGrid, { gap: theme.space['1.5'] }]}
              >
                {TIME_CATEGORY_COLOR_TOKENS.map((token) => {
                  const isSelected = draft.values.color === token;
                  const hue = theme.hues[categoryTokenToSorbetHue(token)];
                  const label = categoryTokenLabel(token, locale);
                  return (
                    <Pressable
                      key={token}
                      testID={`time-category-color-${token}`}
                      disabled={isBusy}
                      accessibilityRole="radio"
                      accessibilityLabel={label}
                      accessibilityState={{
                        selected: isSelected,
                        disabled: isBusy,
                      }}
                      onPress={() => {
                        setSaveError(null);
                        draft.updateField('color', token);
                      }}
                      style={({ pressed }) => [
                        styles.swatchTouch,
                        {
                          opacity: isBusy ? 0.45 : pressed ? 0.8 : 1,
                        },
                      ]}
                    >
                      <View
                        style={[
                          styles.swatchDot,
                          {
                            backgroundColor: hue.ink,
                            borderWidth: isSelected ? 2.5 : 1,
                            borderColor: isSelected
                              ? theme.colors.foreground
                              : hue.fill,
                          },
                        ]}
                      >
                        {isSelected ? (
                          <Ionicons
                            name="checkmark"
                            size={16}
                            color={theme.colors.surface}
                            accessible={false}
                            importantForAccessibility="no"
                          />
                        ) : null}
                      </View>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <TextArea
              testID="time-category-description-input"
              label={m.timerCategoryDescription}
              placeholder={m.timerCategoryDescription}
              value={draft.values.description}
              editable={!isBusy}
              minHeight={88}
              onChangeText={(next) => {
                setSaveError(null);
                draft.updateField('description', next);
              }}
            />

            <View style={{ gap: theme.space['2'] }}>
              <Button
                testID="time-category-save-button"
                label={
                  saveLock.isLocked
                    ? m.timerCategoryCreateInProgress
                    : m.timerSave
                }
                variant="primary"
                loading={saveLock.isLocked}
                disabled={isBusy}
                onPress={handleSave}
                fullWidth
              />

              {allowDelete ? (
                <Button
                  testID="time-category-delete-button"
                  label={m.timerDeleteCategory}
                  variant="destructive"
                  disabled={isBusy}
                  onPress={() => {
                    setDeleteError(null);
                    setDeleteDialogOpen(true);
                  }}
                  fullWidth
                />
              ) : null}
            </View>
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="time-category-delete-dialog"
        visible={deleteDialogOpen && activeCategory !== null}
        title={formatMessage(
          m.timerDeleteCategoryTitle,
          { name: activeCategory?.name ?? '' },
          locale
        )}
        description={m.timerDeleteCategoryDescription}
        confirmLabel={
          deleteLock.isLocked ? m.timerCategoryDeleteInProgress : m.commonDelete
        }
        cancelLabel={m.commonCancel}
        destructive
        confirmLoading={deleteLock.isLocked}
        onConfirm={handleConfirmDelete}
        onCancel={() => {
          if (!deleteLock.isLocked) {
            setDeleteError(null);
            setDeleteDialogOpen(false);
          }
        }}
      >
        {deleteError ? (
          <Banner
            testID="time-category-delete-error"
            tone="error"
            title={deleteError}
          />
        ) : null}
      </Dialog>

      <Dialog
        testID="time-category-discard-dialog"
        visible={discardDialogOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardDialogOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardDialogOpen(false)}
      />
    </>
  );
}

const styles = StyleSheet.create({
  colorGrid: {
    flexDirection: 'row',
    flexWrap: 'wrap',
  },
  swatchTouch: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  swatchDot: {
    width: 32,
    height: 32,
    borderRadius: 16,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
