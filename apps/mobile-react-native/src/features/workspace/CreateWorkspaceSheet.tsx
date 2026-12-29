import React, { useCallback, useEffect, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Banner,
  Button,
  Dialog,
  Sheet,
  Text,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import {
  extractErrorMessage,
  type AvatarImageSource,
  type CreateWorkspaceOutcome,
  type CreateWorkspacePayload,
  type WorkspaceAvatarAsset,
  type WorkspaceLimits,
} from './partsTypes';
import { AvatarSourceSheet, WorkspaceSheetState } from './WorkspaceSheetState';

export interface CreateWorkspaceSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it clears drafts, ignores late answers, and closes the sheet. */
  scopeKey: string;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  /** Right to create a workspace; the creation form appears only when granted. */
  canCreate?: boolean;
  limits?: WorkspaceLimits | null;
  creating?: boolean;
  locale?: Locale;
  onPickAvatar?: (
    source: AvatarImageSource
  ) => WorkspaceAvatarAsset | null | Promise<WorkspaceAvatarAsset | null>;
  onCreate: (
    payload: CreateWorkspacePayload
  ) => CreateWorkspaceOutcome | void | Promise<CreateWorkspaceOutcome | void>;
  onCreated?: (outcome: CreateWorkspaceOutcome, noticeMessage: string) => void;
  onCreateError?: (error: unknown) => void;
  onRetry?: () => void;
  onClose: () => void;
}

export function CreateWorkspaceSheet({
  visible,
  scopeKey,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  canCreate = false,
  limits = null,
  creating = false,
  locale = 'en',
  onPickAvatar,
  onCreate,
  onCreated,
  onCreateError,
  onRetry,
  onClose,
}: CreateWorkspaceSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [name, setName] = useState('');
  const [avatar, setAvatar] = useState<WorkspaceAvatarAsset | null>(null);
  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [sourcePickerOpen, setSourcePickerOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  const requestTokenRef = useRef(0);
  const mountedRef = useRef(true);
  const prevScopeRef = useRef(scopeKey);
  const prevVisibleRef = useRef(visible);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const resetLocalState = useCallback(() => {
    setName('');
    setAvatar(null);
    setNameError(null);
    setSubmitError(null);
    setSourcePickerOpen(false);
    setConfirmDiscard(false);
  }, []);

  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const wasVisible = prevVisibleRef.current;
    prevScopeRef.current = scopeKey;
    prevVisibleRef.current = visible;

    if (scopeChanged) {
      requestTokenRef.current += 1;
      resetLocalState();
      if (wasVisible && visible) {
        onClose();
      }
      return;
    }

    if (visible !== wasVisible) {
      requestTokenRef.current += 1;
      resetLocalState();
    }
  }, [scopeKey, visible, resetLocalState, onClose]);

  const effectiveStatus: ScreenStatus = !canCreate ? 'no-permission' : status;
  const limitAllowsCreate = limits ? limits.canCreate : true;
  const canInteract = effectiveStatus === 'ready' && limitAllowsCreate;

  const { isLocked, run } = useSubmitLock({
    locked: creating,
    onError: onCreateError,
  });

  const isDirty = name.trim().length > 0 || avatar !== null;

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
    if (effectiveStatus === 'ready' && isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [
    isLocked,
    sourcePickerOpen,
    confirmDiscard,
    effectiveStatus,
    isDirty,
    onClose,
  ]);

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
    if (!onPickAvatar || !canInteract || isLocked) return;
    const token = requestTokenRef.current;
    void Promise.resolve()
      .then(() => onPickAvatar(source))
      .then(
        (picked) => {
          if (!mountedRef.current || requestTokenRef.current !== token) return;
          if (picked && picked.uri.trim().length > 0) {
            setAvatar(picked);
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

  const handleSubmit = () => {
    if (!canInteract || isLocked) return;
    setSubmitError(null);

    const trimmed = name.trim();
    if (trimmed.length === 0) {
      setNameError(m.workspaceCreateNameRequired);
      return;
    }

    setNameError(null);
    const token = requestTokenRef.current;
    const payload: CreateWorkspacePayload = {
      name: trimmed,
      avatar,
    };

    run(async () => {
      try {
        const rawOutcome = await onCreate(payload);
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        const outcome: CreateWorkspaceOutcome = rawOutcome ?? {};
        const notice = outcome.avatarUploadFailed
          ? m.workspaceCreateSuccessAvatarWarning
          : m.workspaceCreateSuccess;
        onCreated?.(outcome, notice);
        onClose();
      } catch (error: unknown) {
        if (!mountedRef.current || requestTokenRef.current !== token) return;
        setSubmitError(extractErrorMessage(error, m.workspaceCreateError));
        throw error;
      }
    });
  };

  const limitRatio =
    limits && limits.limit > 0
      ? Math.min(1, Math.max(0, limits.currentCount / limits.limit))
      : 0;
  const nearOrAtLimit =
    limits !== null &&
    limits.limit > 0 &&
    limits.currentCount >= limits.limit - 1;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        title={m.workspaceCreateTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="create-workspace-sheet"
        footer={
          effectiveStatus === 'ready' ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                testID="create-workspace-cancel"
                label={m.workspaceCreateCancel}
                variant="outline"
                disabled={isLocked}
                onPress={handleRequestClose}
                style={styles.flex}
              />
              <Button
                testID="create-workspace-submit"
                label={m.workspaceCreateSubmit}
                variant="primary"
                loading={isLocked}
                disabled={!canInteract || isLocked}
                onPress={handleSubmit}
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
            emptyTitle={m.workspaceSelectEmpty}
            emptyDescription={m.workspaceCreatePrompt}
            errorTitle={m.workspaceCreateError}
            errorDescription={errorDescription}
            skeletonCount={2}
            onRetry={onRetry}
            testIDPrefix="create-workspace"
          />
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="body-sm" tone="muted">
              {m.workspaceCreateDescription}
            </Text>

            {offline ? (
              <Banner
                testID="create-workspace-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
              />
            ) : null}

            {(submitError ?? errorBanner) ? (
              <Banner
                testID="create-workspace-error-banner"
                tone="error"
                title={submitError ?? errorBanner ?? m.workspaceCreateError}
              />
            ) : null}

            {limits && limits.limit > 0 ? (
              <View
                testID="create-workspace-limits"
                style={{ gap: theme.space['1.5'] }}
              >
                <View style={styles.limitHeader}>
                  <Text variant="small" tone="muted" style={styles.flex}>
                    {formatMessage(
                      m.workspaceCreateLimitInfo,
                      { current: limits.currentCount, limit: limits.limit },
                      locale
                    )}
                  </Text>
                  <Text
                    variant="small"
                    tone={nearOrAtLimit ? 'destructive' : 'muted'}
                  >
                    {`${limits.currentCount} / ${limits.limit}`}
                  </Text>
                </View>
                <View
                  style={[
                    styles.progressTrack,
                    {
                      backgroundColor: theme.colors.surfaceSunken,
                      borderRadius: theme.radius.full,
                    },
                  ]}
                  accessible={false}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${Math.round(limitRatio * 100)}%`,
                        backgroundColor: nearOrAtLimit
                          ? theme.colors.destructive
                          : theme.colors.primary,
                        borderRadius: theme.radius.full,
                      },
                    ]}
                  />
                </View>
              </View>
            ) : null}

            <TextField
              testID="create-workspace-name"
              label={m.workspaceCreateNameHint}
              placeholder={m.workspaceCreateNameHint}
              value={name}
              errorText={nameError ?? undefined}
              editable={canInteract && !isLocked}
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
              onChangeText={(next) => {
                setName(next);
                if (nameError) setNameError(null);
                if (submitError) setSubmitError(null);
              }}
            />

            {onPickAvatar ? (
              <View style={[styles.avatarSection, { gap: theme.space['3'] }]}>
                <Pressable
                  testID="create-workspace-avatar-preview"
                  disabled={!canInteract || isLocked}
                  accessibilityRole="button"
                  accessibilityLabel={m.profileUploadAvatar}
                  accessibilityState={{ disabled: !canInteract || isLocked }}
                  onPress={() => setSourcePickerOpen(true)}
                  style={[
                    styles.avatarButton,
                    {
                      minWidth: theme.mobile.touchTarget,
                      minHeight: theme.mobile.touchTarget,
                      opacity: !canInteract || isLocked ? 0.5 : 1,
                    },
                  ]}
                >
                  <Avatar
                    name={name.trim() || m.workspaceCreateTitle}
                    uri={avatar?.uri}
                    size={56}
                  />
                </Pressable>

                <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
                  <Button
                    testID="create-workspace-upload-avatar"
                    label={m.profileUploadAvatar}
                    variant="outline"
                    disabled={!canInteract || isLocked}
                    onPress={() => setSourcePickerOpen(true)}
                    style={styles.flex}
                  />
                  {avatar ? (
                    <Button
                      testID="create-workspace-remove-avatar"
                      label={m.profileRemoveAvatar}
                      variant="destructive"
                      disabled={isLocked}
                      onPress={() => setAvatar(null)}
                      style={styles.flex}
                    />
                  ) : null}
                </View>
              </View>
            ) : null}

            {!limitAllowsCreate ? (
              <Banner
                testID="create-workspace-limit-reached"
                tone="error"
                title={m.workspaceCreateLimitReached}
              />
            ) : null}
          </View>
        )}
      </Sheet>

      <AvatarSourceSheet
        testID="create-workspace-avatar-source"
        visible={visible && canInteract && sourcePickerOpen}
        description={m.profileAvatarPickerDescription}
        locale={locale}
        onSelect={handleSelectAvatarSource}
        onClose={() => setSourcePickerOpen(false)}
      />

      <Dialog
        testID="create-workspace-discard-dialog"
        visible={visible && effectiveStatus === 'ready' && confirmDiscard}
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
  limitHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 8,
  },
  progressTrack: {
    height: 6,
    width: '100%',
    overflow: 'hidden',
  },
  progressFill: {
    height: '100%',
  },
  avatarSection: {
    alignItems: 'center',
  },
  avatarButton: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
