import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  Sheet,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  extractErrorMessage,
  type AvatarImageSource,
  type WorkspaceAvatarAsset,
  type WorkspacePropertiesRecord,
  type WorkspacePropertiesSavePayload,
} from '../workspace/partsTypes';
import {
  AvatarSourceSheet,
  WorkspaceSheetState,
} from '../workspace/WorkspaceSheetState';

export interface WorkspacePropertiesSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it drops drafts, ignores late answers, and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  /** Mirrors Flutter `manage_workspace_settings` permission; form appears only when granted. */
  canManageWorkspaceSettings?: boolean;
  workspace: WorkspacePropertiesRecord | null;
  saving?: boolean;
  locale?: Locale;
  onPickAvatar?: (
    source: AvatarImageSource
  ) => WorkspaceAvatarAsset | null | Promise<WorkspaceAvatarAsset | null>;
  onSave: (payload: WorkspacePropertiesSavePayload) => void | Promise<void>;
  onSaved?: (noticeMessage: string) => void;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

interface PropertiesDraft {
  name: string;
  avatar: WorkspaceAvatarAsset | null;
  removeAvatar: boolean;
}

const EMPTY_DRAFT: PropertiesDraft = {
  name: '',
  avatar: null,
  removeAvatar: false,
};

export function WorkspacePropertiesSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  canManageWorkspaceSettings = false,
  workspace,
  saving = false,
  locale = 'en',
  onPickAvatar,
  onSave,
  onSaved,
  onSaveError,
  onRetry,
  onClose,
}: WorkspacePropertiesSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const workspaceId = workspace?.id ?? null;
  const [staleScope, setStaleScope] = useState(false);
  const [retainedWorkspace, setRetainedWorkspace] =
    useState<WorkspacePropertiesRecord | null>(
      canManageWorkspaceSettings && visible && status === 'ready'
        ? workspace
        : null
    );

  const effectiveWorkspace = staleScope
    ? null
    : status === 'ready' && workspace !== null
      ? workspace
      : retainedWorkspace;
  const effectiveWorkspaceId = effectiveWorkspace?.id ?? null;

  const sourceDraft = useMemo<PropertiesDraft>(
    () => ({
      name: effectiveWorkspace?.name ?? '',
      avatar: null,
      removeAvatar: false,
    }),
    [effectiveWorkspace?.name]
  );

  const effectiveSource = staleScope ? EMPTY_DRAFT : sourceDraft;
  const identity = `${scopeKey}::${visible ? (effectiveWorkspaceId ?? 'none') : 'closed'}`;

  const { values, setValues, reset } = useHydratedDraft<PropertiesDraft>({
    source: effectiveSource,
    ready: visible && effectiveWorkspace !== null && canManageWorkspaceSettings,
    identity,
  });

  const touchedFieldsRef = useRef<Set<'name' | 'avatar'>>(new Set());
  const requestTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const staleScopeRef = useRef(false);
  const retainedWorkspaceRef = useRef<WorkspacePropertiesRecord | null>(
    retainedWorkspace
  );
  const prevScopeRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const prevActiveId = retainedWorkspaceRef.current?.id ?? null;
    const switchedToDifferentWorkspace =
      !scopeChanged &&
      workspaceId !== null &&
      prevActiveId !== null &&
      workspaceId !== prevActiveId;
    const wasVisible = prevVisibleRef.current;

    prevScopeRef.current = scopeKey;
    prevVisibleRef.current = visible;

    if (scopeChanged || switchedToDifferentWorkspace) {
      requestTokenRef.current += 1;
      touchedFieldsRef.current.clear();
      setNameError(null);
      setSubmitError(null);
      setSourcePickerOpen(false);
      setConfirmDiscard(false);

      const isStaleSameRecord =
        scopeChanged && workspaceId !== null && workspaceId === prevActiveId;
      staleScopeRef.current = isStaleSameRecord;
      setStaleScope(isStaleSameRecord);
      const nextRetained =
        isStaleSameRecord ||
        !canManageWorkspaceSettings ||
        !visible ||
        status !== 'ready'
          ? null
          : workspace;
      retainedWorkspaceRef.current = nextRetained;
      setRetainedWorkspace(nextRetained);
      reset(
        nextRetained
          ? {
              name: nextRetained.name ?? '',
              avatar: null,
              removeAvatar: false,
            }
          : EMPTY_DRAFT
      );

      if (wasVisible && visible) {
        onCloseRef.current();
      }
      return;
    }

    if (!visible && wasVisible) {
      requestTokenRef.current += 1;
      touchedFieldsRef.current.clear();
      staleScopeRef.current = false;
      setStaleScope(false);
      retainedWorkspaceRef.current = null;
      setRetainedWorkspace(null);
      setNameError(null);
      setSubmitError(null);
      setSourcePickerOpen(false);
      setConfirmDiscard(false);
      reset(EMPTY_DRAFT);
      return;
    }

    if (!canManageWorkspaceSettings) {
      retainedWorkspaceRef.current = null;
      setRetainedWorkspace(null);
      return;
    }

    if (visible && !wasVisible) {
      staleScopeRef.current = false;
      setStaleScope(false);
      touchedFieldsRef.current.clear();
      setNameError(null);
      setSubmitError(null);
      setSourcePickerOpen(false);
      setConfirmDiscard(false);
      const nextRetained = status === 'ready' ? workspace : null;
      retainedWorkspaceRef.current = nextRetained;
      setRetainedWorkspace(nextRetained);
      reset(
        nextRetained
          ? {
              name: nextRetained.name ?? '',
              avatar: null,
              removeAvatar: false,
            }
          : EMPTY_DRAFT
      );
      return;
    }

    if (!visible || staleScopeRef.current) return;

    // Transient reload passing null keeps the open sheet and typed draft intact.
    if (workspace === null) return;

    if (status !== 'ready') return;

    const nextSource: PropertiesDraft = {
      name: workspace.name ?? '',
      avatar: null,
      removeAvatar: false,
    };
    const isHydratingFromEmpty = retainedWorkspaceRef.current === null;
    retainedWorkspaceRef.current = workspace;
    setRetainedWorkspace(workspace);

    if (isHydratingFromEmpty || touchedFieldsRef.current.size === 0) {
      reset(nextSource);
      return;
    }

    setValues((prev) => ({
      name: touchedFieldsRef.current.has('name') ? prev.name : nextSource.name,
      avatar: prev.avatar,
      removeAvatar: prev.removeAvatar,
    }));
  }, [
    scopeKey,
    workspace,
    workspaceId,
    visible,
    status,
    canManageWorkspaceSettings,
    reset,
    setValues,
  ]);

  const effectiveStatus: ScreenStatus = !canManageWorkspaceSettings
    ? 'no-permission'
    : effectiveWorkspace !== null && !staleScope
      ? 'ready'
      : status === 'ready'
        ? 'empty'
        : status;

  const canEdit =
    canManageWorkspaceSettings &&
    effectiveStatus === 'ready' &&
    effectiveWorkspace !== null;

  const hadInitialAvatar = Boolean(effectiveWorkspace?.avatarUrl?.trim());
  const initialTrimmedName = (effectiveWorkspace?.name ?? '').trim();
  const hasChanges =
    canEdit &&
    (values.name.trim() !== initialTrimmedName ||
      values.avatar !== null ||
      (values.removeAvatar && hadInitialAvatar));

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const handleRequestClose = useCallback(() => {
    if (isLocked) return;
    if (sourcePickerOpen) {
      setSourcePickerOpen(false);
      return;
    }
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (hasChanges) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [isLocked, sourcePickerOpen, confirmDiscard, hasChanges, onClose]);

  useEffect(() => {
    if (!visible) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleRequestClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [visible, handleRequestClose]);

  const handleSelectAvatarSource = (source: AvatarImageSource) => {
    setSourcePickerOpen(false);
    if (!onPickAvatar || !canEdit || isLocked) return;
    const token = requestTokenRef.current;
    void Promise.resolve()
      .then(() => onPickAvatar(source))
      .then(
        (picked) => {
          if (!mountedRef.current || requestTokenRef.current !== token) return;
          if (picked && picked.uri.trim().length > 0) {
            touchedFieldsRef.current.add('avatar');
            setValues((prev) => ({
              ...prev,
              avatar: picked,
              removeAvatar: false,
            }));
          }
        },
        (error: unknown) => {
          if (!mountedRef.current || requestTokenRef.current !== token) return;
          setSubmitError(
            extractErrorMessage(error, m.commonSomethingWentWrong)
          );
        }
      );
  };

  const handleSave = () => {
    if (!canEdit || !effectiveWorkspace || isLocked) return;
    setSubmitError(null);

    const trimmedName = values.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.settingsWorkspacePropertiesNameRequired);
      return;
    }

    setNameError(null);
    if (!hasChanges) {
      onClose();
      return;
    }

    const token = requestTokenRef.current;
    const payload: WorkspacePropertiesSavePayload = {
      workspaceId: effectiveWorkspace.id,
      name: trimmedName,
      nameChanged: trimmedName !== initialTrimmedName,
      avatar: values.avatar,
      removeAvatar: values.removeAvatar && hadInitialAvatar,
    };

    run(async () => {
      try {
        await onSave(payload);
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        onSaved?.(m.settingsWorkspacePropertiesUpdated);
        onClose();
      } catch (error: unknown) {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        setSubmitError(extractErrorMessage(error, m.commonSomethingWentWrong));
        throw error;
      }
    });
  };

  const previewUri = !values.removeAvatar
    ? (values.avatar?.uri ?? effectiveWorkspace?.avatarUrl ?? null)
    : null;
  const previewName =
    values.name.trim() || effectiveWorkspace?.name?.trim() || '?';
  const showRemoveButton =
    values.avatar !== null || (hadInitialAvatar && !values.removeAvatar);

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        title={m.settingsWorkspacePropertiesTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="workspace-properties-sheet"
        footer={
          canEdit ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                testID="workspace-properties-cancel"
                label={m.commonCancel}
                variant="outline"
                disabled={isLocked}
                onPress={handleRequestClose}
                style={styles.flex}
              />
              <Button
                testID="workspace-properties-save"
                label={m.profileSave}
                variant="primary"
                loading={isLocked}
                disabled={isLocked}
                onPress={handleSave}
                style={styles.flex}
              />
            </View>
          ) : undefined
        }
      >
        {effectiveStatus !== 'ready' ? (
          <WorkspaceSheetState
            status={effectiveStatus}
            offline={offline}
            locale={locale}
            emptyIcon="business-outline"
            emptyTitle={m.settingsNoWorkspaceSelected}
            errorTitle={m.commonSomethingWentWrong}
            errorDescription={errorDescription}
            skeletonCount={2}
            onRetry={onRetry}
            testIDPrefix="workspace-properties"
          />
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="body-sm" tone="muted">
              {m.settingsWorkspacePropertiesDescription}
            </Text>

            {offline ? (
              <Banner
                testID="workspace-properties-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
              />
            ) : null}

            {(submitError ?? errorBanner) ? (
              <Banner
                testID="workspace-properties-error-banner"
                tone="error"
                title={submitError ?? errorBanner ?? m.commonSomethingWentWrong}
              />
            ) : null}

            <View style={[styles.avatarSection, { gap: theme.space['3'] }]}>
              {onPickAvatar ? (
                <Pressable
                  testID="workspace-properties-avatar-preview"
                  disabled={isLocked}
                  accessibilityRole="button"
                  accessibilityLabel={m.profileUploadAvatar}
                  accessibilityState={{ disabled: isLocked }}
                  onPress={() => setSourcePickerOpen(true)}
                  style={[
                    styles.avatarButton,
                    {
                      minWidth: theme.mobile.touchTarget,
                      minHeight: theme.mobile.touchTarget,
                      opacity: isLocked ? 0.5 : 1,
                    },
                  ]}
                >
                  <Avatar name={previewName} uri={previewUri} size={56} />
                </Pressable>
              ) : (
                <Avatar
                  testID="workspace-properties-avatar-preview"
                  name={previewName}
                  uri={previewUri}
                  size={56}
                />
              )}

              {onPickAvatar || showRemoveButton ? (
                <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
                  {onPickAvatar ? (
                    <Button
                      testID="workspace-properties-upload-avatar"
                      label={m.profileUploadAvatar}
                      variant="outline"
                      disabled={isLocked}
                      onPress={() => setSourcePickerOpen(true)}
                      style={styles.flex}
                    />
                  ) : null}
                  {showRemoveButton ? (
                    <Button
                      testID="workspace-properties-remove-avatar"
                      label={m.profileRemoveAvatar}
                      variant="destructive"
                      disabled={isLocked}
                      onPress={() => {
                        touchedFieldsRef.current.add('avatar');
                        setValues((prev) => ({
                          ...prev,
                          avatar: null,
                          removeAvatar: hadInitialAvatar,
                        }));
                      }}
                      style={styles.flex}
                    />
                  ) : null}
                </View>
              ) : null}

              {values.removeAvatar ? (
                <Text
                  testID="workspace-properties-avatar-remove-pending"
                  variant="small"
                  tone="muted"
                >
                  {m.settingsWorkspaceAvatarRemovePending}
                </Text>
              ) : null}
            </View>

            <TextField
              testID="workspace-properties-name"
              label={m.settingsWorkspaceNameHint}
              placeholder={m.settingsWorkspaceNameHint}
              value={values.name}
              errorText={nameError ?? undefined}
              editable={!isLocked}
              returnKeyType="done"
              onSubmitEditing={handleSave}
              onChangeText={(next) => {
                touchedFieldsRef.current.add('name');
                setValues((prev) => ({ ...prev, name: next }));
                if (nameError) setNameError(null);
                if (submitError) setSubmitError(null);
              }}
            />
          </View>
        )}
      </Sheet>

      <AvatarSourceSheet
        testID="workspace-properties-avatar-source"
        visible={visible && canEdit && sourcePickerOpen}
        description={m.workspaceAvatarPickerDescription}
        locale={locale}
        onSelect={handleSelectAvatarSource}
        onClose={() => setSourcePickerOpen(false)}
      />

      <Dialog
        testID="workspace-properties-discard-dialog"
        visible={visible && canEdit && confirmDiscard}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  footerRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  avatarSection: {
    alignItems: 'center',
  },
  avatarButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
