import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { validateBoardForm } from '../../logic/tasks/validate';
import {
  Banner,
  Button,
  Dialog,
  IconButton,
  Sheet,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { BoardIconPickerSheet } from './BoardIconPickerSheet';
import { BoardSheetStateBody } from './BoardSheetStateBody';
import {
  BOARD_NAME_MAX_LENGTH,
  buildSupportedIconKeySet,
  DEFAULT_BOARD_ICON_OPTIONS,
  resolveBoardIconOption,
  type BoardFormDraft,
  type BoardFormRecord,
  type BoardIconOption,
} from './boardFormTypes';

export interface BoardFormSheetProps {
  visible: boolean;
  /** Required account + workspace key; changing it drops drafts and closes sheets. */
  scopeKey: string;
  /** Permission to create a board (set by host from server rights). */
  canCreate: boolean;
  /** Permission to edit an existing board (set by host from server rights). */
  canEdit: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** When provided, edits this board; when null/undefined, creates a new board. */
  initialBoard?: BoardFormRecord | null;
  iconOptions?: readonly BoardIconOption[];
  saving?: boolean;
  onClose: () => void;
  onSave: (draft: BoardFormDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
}

interface BoardDraftState {
  name: string;
  icon: string | null;
}

const EMPTY_DRAFT: BoardDraftState = { name: '', icon: null };

function draftsEqual(a: BoardDraftState, b: BoardDraftState): boolean {
  return a.name === b.name && a.icon === b.icon;
}

export function BoardFormSheet({
  visible,
  scopeKey,
  canCreate,
  canEdit,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  initialBoard = null,
  iconOptions = DEFAULT_BOARD_ICON_OPTIONS,
  saving = false,
  onClose,
  onSave,
  onSaveError,
  onRetry,
}: BoardFormSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const incomingBoardId = initialBoard?.id ?? null;

  const sourceDraft = useMemo<BoardDraftState>(
    () => ({
      name: initialBoard?.name ?? '',
      icon: initialBoard?.icon ?? null,
    }),
    [initialBoard?.name, initialBoard?.icon]
  );

  const [staleScope, setStaleScope] = useState(false);
  const [activeBoardId, setActiveBoardId] = useState<string | null>(
    incomingBoardId
  );
  const [retainedSavedIcon, setRetainedSavedIcon] = useState<string | null>(
    initialBoard?.icon ?? null
  );
  const [baselineDraft, setBaselineDraft] =
    useState<BoardDraftState>(sourceDraft);

  const effectiveSource = staleScope ? EMPTY_DRAFT : sourceDraft;
  const isEditMode = activeBoardId !== null && !staleScope;

  // The web and older apps offer more icons. The board's own one stays valid,
  // so saving another change never removes it.
  const savedIcon = staleScope
    ? null
    : (initialBoard?.icon ?? retainedSavedIcon);
  const supportedIconKeys = useMemo(() => {
    const keys = new Set(buildSupportedIconKeySet(iconOptions));
    if (savedIcon !== null) keys.add(savedIcon);
    return keys;
  }, [iconOptions, savedIcon]);

  const identity = `${scopeKey}::${visible ? (activeBoardId ?? 'new') : 'closed'}`;

  const { values, setValues, reset } = useHydratedDraft<BoardDraftState>({
    source: effectiveSource,
    ready: visible && status !== 'loading',
    identity,
  });

  const touchedFieldsRef = useRef<Set<keyof BoardDraftState>>(new Set());
  const lastAppliedSourceRef = useRef<BoardDraftState>(sourceDraft);
  const requestTokenRef = useRef(0);
  const staleScopeRef = useRef(false);
  const prevScopeRef = useRef(scopeKey);
  const prevBoardIdRef = useRef<string | null>(incomingBoardId);
  const prevVisibleRef = useRef(visible);
  const prevStatusRef = useRef(status);

  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Sync scope/board changes, open/close transitions, and live refreshes in one pass.
  useEffect(() => {
    const scopeChanged = prevScopeRef.current !== scopeKey;
    const prevBoardId = prevBoardIdRef.current;
    const wasVisible = prevVisibleRef.current;
    const wasLoading = prevStatusRef.current === 'loading';

    // Keep typed edits and edit identity during a transient empty reload.
    const isTransientEmptyReload =
      !scopeChanged &&
      wasVisible &&
      visible &&
      status === 'loading' &&
      incomingBoardId === null &&
      prevBoardId !== null;

    const nextBoardId = isTransientEmptyReload ? prevBoardId : incomingBoardId;
    const boardChanged = prevBoardId !== nextBoardId;

    prevScopeRef.current = scopeKey;
    prevBoardIdRef.current = nextBoardId;
    prevVisibleRef.current = visible;
    prevStatusRef.current = status;

    if (scopeChanged || boardChanged) {
      const isInitialLoadArrival =
        !scopeChanged &&
        wasLoading &&
        prevBoardId === null &&
        nextBoardId !== null;

      requestTokenRef.current += 1;
      touchedFieldsRef.current.clear();
      setNameError(null);
      setSubmitError(null);
      setIconPickerOpen(false);
      setConfirmDiscard(false);

      const isStaleSameBoard =
        scopeChanged && !boardChanged && nextBoardId !== null;
      staleScopeRef.current = isStaleSameBoard;
      setStaleScope(isStaleSameBoard);

      const nextDraft = isStaleSameBoard ? EMPTY_DRAFT : sourceDraft;
      setActiveBoardId(isStaleSameBoard ? null : nextBoardId);
      setRetainedSavedIcon(isStaleSameBoard ? null : nextDraft.icon);
      lastAppliedSourceRef.current = nextDraft;
      reset(nextDraft);
      setBaselineDraft(nextDraft);

      if (wasVisible && visible && !isInitialLoadArrival) {
        onClose();
      }
      return;
    }

    if (!visible && wasVisible) {
      requestTokenRef.current += 1;
      touchedFieldsRef.current.clear();
      staleScopeRef.current = false;
      setNameError(null);
      setSubmitError(null);
      setIconPickerOpen(false);
      setConfirmDiscard(false);
      setStaleScope(false);
      setActiveBoardId(incomingBoardId);
      setRetainedSavedIcon(initialBoard?.icon ?? null);
      return;
    }

    if (visible && !wasVisible) {
      staleScopeRef.current = false;
      setStaleScope(false);
      touchedFieldsRef.current.clear();
      setNameError(null);
      setSubmitError(null);
      setIconPickerOpen(false);
      setConfirmDiscard(false);
      setActiveBoardId(nextBoardId);
      setRetainedSavedIcon(sourceDraft.icon);
      lastAppliedSourceRef.current = sourceDraft;
      reset(sourceDraft);
      setBaselineDraft(sourceDraft);
      return;
    }

    if (!visible || status === 'loading' || staleScopeRef.current) return;

    if (draftsEqual(sourceDraft, lastAppliedSourceRef.current)) return;
    lastAppliedSourceRef.current = sourceDraft;
    setRetainedSavedIcon(sourceDraft.icon);

    if (touchedFieldsRef.current.size === 0) {
      reset(sourceDraft);
      setBaselineDraft(sourceDraft);
      return;
    }
    setValues((prev) => ({
      name: touchedFieldsRef.current.has('name') ? prev.name : sourceDraft.name,
      icon: touchedFieldsRef.current.has('icon') ? prev.icon : sourceDraft.icon,
    }));
    setBaselineDraft((prev) => ({
      name: touchedFieldsRef.current.has('name') ? prev.name : sourceDraft.name,
      icon: touchedFieldsRef.current.has('icon') ? prev.icon : sourceDraft.icon,
    }));
  }, [
    scopeKey,
    incomingBoardId,
    initialBoard?.icon,
    visible,
    status,
    sourceDraft,
    reset,
    setValues,
    onClose,
  ]);

  const hasPermission = isEditMode ? canEdit : canCreate;
  const effectiveStatus: ScreenStatus = !hasPermission
    ? 'no-permission'
    : status;
  const canInteractForm = hasPermission && effectiveStatus === 'ready';
  const canPromptDiscard = hasPermission && effectiveStatus !== 'no-permission';

  useEffect(() => {
    if (confirmDiscard && !canPromptDiscard) {
      setConfirmDiscard(false);
    }
  }, [confirmDiscard, canPromptDiscard]);

  useEffect(() => {
    if (iconPickerOpen && !canInteractForm) {
      setIconPickerOpen(false);
    }
  }, [iconPickerOpen, canInteractForm]);

  const isDirty =
    values.name !== baselineDraft.name || values.icon !== baselineDraft.icon;

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      onSaveError?.(error);
    },
  });

  const handleRequestClose = useCallback(() => {
    if (isLocked) return;
    if (iconPickerOpen) {
      setIconPickerOpen(false);
      return;
    }
    if (confirmDiscard) {
      setConfirmDiscard(false);
      return;
    }
    if (canPromptDiscard && isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  }, [
    isLocked,
    iconPickerOpen,
    confirmDiscard,
    canPromptDiscard,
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

  const handleSubmit = () => {
    if (!canInteractForm || isLocked) return;
    setSubmitError(null);

    const validation = validateBoardForm({
      name: values.name,
      icon: values.icon,
      supportedIconKeys,
    });

    if (!validation.valid) {
      setNameError(m.taskBoardsNameRequired);
      return;
    }

    setNameError(null);
    const payload: BoardFormDraft = {
      ...(isEditMode && activeBoardId !== null ? { id: activeBoardId } : {}),
      name: validation.value.name,
      icon: validation.value.icon,
    };

    const token = requestTokenRef.current;
    run(async () => {
      try {
        await onSave(payload);
        if (requestTokenRef.current !== token) return;
        const savedDraft: BoardDraftState = {
          name: validation.value.name,
          icon: validation.value.icon,
        };
        touchedFieldsRef.current.clear();
        setRetainedSavedIcon(validation.value.icon);
        reset(savedDraft);
        setBaselineDraft(savedDraft);
        onClose();
      } catch (error: unknown) {
        if (requestTokenRef.current !== token) return;
        const message =
          error instanceof Error && error.message.trim().length > 0
            ? error.message.trim()
            : m.commonSomethingWentWrong;
        setSubmitError(message);
        throw error;
      }
    });
  };

  const selectedIconOption = resolveBoardIconOption(values.icon, iconOptions);
  const hasSelectedIcon = values.icon !== null && values.icon.trim().length > 0;
  const selectedIconLabel =
    selectedIconOption?.label ?? (hasSelectedIcon ? values.icon : null);
  const sheetTitle =
    effectiveStatus === 'no-permission'
      ? m.taskBoardsTitle
      : isEditMode
        ? m.taskBoardsEdit
        : m.taskBoardsCreate;

  const submitLabel = isEditMode ? m.timerSave : m.taskBoardsCreate;

  const nonReadyBody = (
    <BoardSheetStateBody
      status={effectiveStatus}
      offline={offline}
      locale={locale}
      testIDPrefix="board-form"
      errorTitle={m.taskBoardsLoadError}
      errorDescription={errorDescription}
      emptyTitle={m.taskBoardsEmptyTitle}
      emptyDescription={m.taskCollabNotFound}
      skeletonCount={3}
      onRetry={onRetry}
    />
  );

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        title={sheetTitle}
        closeLabel={m.commonClose}
        dismissDisabled={isLocked}
        testID="board-form-sheet"
        footer={
          canInteractForm ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                testID="board-form-cancel"
                label={m.commonCancel}
                variant="outline"
                disabled={isLocked}
                onPress={handleRequestClose}
                style={styles.flex}
              />
              <Button
                testID="board-form-submit"
                label={submitLabel}
                variant="primary"
                loading={isLocked}
                disabled={isLocked}
                onPress={handleSubmit}
                style={styles.flex}
              />
            </View>
          ) : undefined
        }
      >
        {effectiveStatus !== 'ready' ? (
          nonReadyBody
        ) : (
          <View style={{ gap: theme.space['3'] }}>
            {offline ? (
              <Banner
                testID="board-form-offline-banner"
                tone="offline"
                title={m.screenOfflineTitle}
                description={m.screenOfflineDescription}
              />
            ) : null}

            {(submitError ?? errorBanner) ? (
              <Banner
                testID="board-form-submit-error"
                tone="error"
                title={submitError ?? errorBanner ?? m.commonSomethingWentWrong}
              />
            ) : null}

            <TextField
              testID="board-form-name"
              label={m.taskBoardsNameLabel}
              value={values.name}
              placeholder={m.taskBoardsNamePlaceholder}
              errorText={nameError ?? undefined}
              maxLength={BOARD_NAME_MAX_LENGTH}
              editable={!isLocked}
              autoFocus
              returnKeyType="done"
              onSubmitEditing={handleSubmit}
              onChangeText={(next) => {
                touchedFieldsRef.current.add('name');
                setValues((prev) => ({ ...prev, name: next }));
                if (nameError) setNameError(null);
                if (submitError) setSubmitError(null);
              }}
            />

            <View style={{ gap: theme.space['1.5'] }}>
              <Text variant="ui-sm">{m.taskBoardsIconLabel}</Text>
              <View style={[styles.iconRow, { gap: theme.space['2'] }]}>
                <Pressable
                  testID="board-form-icon-trigger"
                  disabled={isLocked}
                  accessibilityRole="button"
                  accessibilityLabel={m.taskBoardsIconLabel}
                  accessibilityValue={{
                    text: selectedIconLabel ?? m.taskBoardsIconPlaceholder,
                  }}
                  accessibilityState={{ disabled: isLocked }}
                  onPress={() => setIconPickerOpen(true)}
                  style={({ pressed }) => [
                    styles.iconTrigger,
                    {
                      minHeight: Math.max(
                        theme.control.lg,
                        theme.mobile.touchTarget
                      ),
                      paddingHorizontal: theme.space['3'],
                      paddingVertical: theme.space['2'],
                      borderRadius: theme.radius.md,
                      borderColor: theme.colors.fieldStroke,
                      backgroundColor: isLocked
                        ? theme.colors.surfaceSunken
                        : theme.colors.surface,
                      opacity: isLocked ? 0.55 : pressed ? 0.85 : 1,
                      gap: theme.space['2'],
                    },
                  ]}
                >
                  <Ionicons
                    name={selectedIconOption?.icon ?? 'albums-outline'}
                    size={18}
                    color={
                      hasSelectedIcon
                        ? theme.colors.foreground
                        : theme.colors.mutedForeground
                    }
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text
                    variant="body"
                    tone={hasSelectedIcon ? 'default' : 'muted'}
                    numberOfLines={1}
                    style={styles.flex}
                  >
                    {selectedIconLabel ?? m.taskBoardsIconPlaceholder}
                  </Text>
                  <Ionicons
                    name="chevron-down"
                    size={18}
                    color={theme.colors.mutedForeground}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                </Pressable>

                {hasSelectedIcon ? (
                  <IconButton
                    testID="board-form-icon-clear"
                    icon="close"
                    variant="surface"
                    accessibilityLabel={m.taskBoardsClearIcon}
                    disabled={isLocked}
                    onPress={() => {
                      touchedFieldsRef.current.add('icon');
                      setValues((prev) => ({ ...prev, icon: null }));
                    }}
                  />
                ) : null}
              </View>
            </View>
          </View>
        )}
      </Sheet>

      <BoardIconPickerSheet
        visible={visible && canInteractForm && iconPickerOpen}
        scopeKey={scopeKey}
        selectedKey={selectedIconOption?.key ?? null}
        options={iconOptions}
        locale={locale}
        onSelect={(iconKey) => {
          touchedFieldsRef.current.add('icon');
          setValues((prev) => ({ ...prev, icon: iconKey }));
        }}
        onClose={() => setIconPickerOpen(false)}
      />

      <Dialog
        testID="board-form-discard-dialog"
        visible={visible && canPromptDiscard && confirmDiscard}
        title={m.taskDetailDiscardTitle}
        description={m.taskBoardsDiscardDescription}
        confirmLabel={m.taskDetailDiscardAction}
        cancelLabel={m.taskDetailKeepEditing}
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
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  iconRow: { flexDirection: 'row', alignItems: 'center' },
  iconTrigger: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
});
