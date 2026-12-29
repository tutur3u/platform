import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Dialog,
  Screen,
  ScreenStateGate,
  Select,
  TextArea,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { initiativeStatusLabel } from './TaskPortfolioCards';
import type {
  TaskInitiativeDraft,
  TaskInitiativeStatus,
  TaskInitiativeSummary,
} from './types';

export interface TaskInitiativeFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it resets all form state and ignores late answers. */
  scopeKey: string;
  canManage?: boolean;
  initialInitiative?: TaskInitiativeSummary | null;
  saving?: boolean;
  onSave: (draft: TaskInitiativeDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRetry?: () => void;
  onBack?: () => void;
}

interface InitiativeDraftState {
  name: string;
  description: string;
  initiativeStatus: TaskInitiativeStatus;
}

const KNOWN_INITIATIVE_KEYS = new Set([
  'id',
  'name',
  'description',
  'status',
  'projectsCount',
  'linkedProjects',
]);

function extractHiddenInitiativeFields(
  initiative?: TaskInitiativeSummary | null
): Record<string, unknown> {
  if (!initiative) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(initiative)) {
    if (!KNOWN_INITIATIVE_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

const INITIATIVE_STATUSES: readonly TaskInitiativeStatus[] = [
  'active',
  'completed',
  'on_hold',
  'cancelled',
];

function buildSourceInitiative(
  initiative?: TaskInitiativeSummary | null
): InitiativeDraftState {
  return {
    name: initiative?.name ?? '',
    description: initiative?.description ?? '',
    initiativeStatus: initiative?.status ?? 'active',
  };
}

function initiativeDraftsEqual(
  a: InitiativeDraftState,
  b: InitiativeDraftState
): boolean {
  return (
    a.name === b.name &&
    a.description === b.description &&
    a.initiativeStatus === b.initiativeStatus
  );
}

export function TaskInitiativeFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  scopeKey,
  canManage = true,
  initialInitiative,
  saving = false,
  onSave,
  onSaveError,
  onRetry,
  onBack,
}: TaskInitiativeFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isEditing = Boolean(initialInitiative);
  const isNoPermission = status === 'no-permission';

  const sourceDraft = useMemo(
    () => buildSourceInitiative(initialInitiative),
    [initialInitiative]
  );
  const identity = `${scopeKey}::${initialInitiative?.id ?? 'new'}`;

  const { values, isDirty, updateField, reset } =
    useHydratedDraft<InitiativeDraftState>({
      source: sourceDraft,
      ready: status !== 'loading',
      identity,
      isEqual: initiativeDraftsEqual,
    });

  const [nameError, setNameError] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const latestValuesRef = useRef(values);
  latestValuesRef.current = values;
  const statusRef = useRef(status);
  statusRef.current = status;

  useEffect(() => {
    epochRef.current += 1;
    setNameError(null);
    setSubmitError(null);
    setConfirmDiscardOpen(false);
    if (statusRef.current === 'loading') {
      reset(buildSourceInitiative(null));
    }
  }, [identity, reset]);

  useEffect(() => {
    if (isNoPermission || !canManage) {
      setConfirmDiscardOpen(false);
    }
  }, [isNoPermission, canManage]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: (error) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      setSubmitError(
        error instanceof Error && error.message.trim().length > 0
          ? error.message
          : m.commonSomethingWentWrong
      );
      onSaveError?.(error);
    },
  });

  const handleBack = useCallback(() => {
    if (!onBack || isLocked) return;
    if (confirmDiscardOpen) {
      setConfirmDiscardOpen(false);
      return;
    }
    if (!isNoPermission && canManage && isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  }, [
    canManage,
    confirmDiscardOpen,
    isDirty,
    isLocked,
    isNoPermission,
    onBack,
  ]);

  useEffect(() => {
    if (!onBack || confirmDiscardOpen) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (isLocked) return true;
        if (!isNoPermission && canManage && isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        onBack();
        return true;
      }
    );
    return () => subscription.remove();
  }, [
    canManage,
    confirmDiscardOpen,
    isDirty,
    isLocked,
    isNoPermission,
    onBack,
  ]);

  const statusOptions = useMemo<readonly SelectOption<TaskInitiativeStatus>[]>(
    () =>
      INITIATIVE_STATUSES.map((value) => ({
        value,
        label: initiativeStatusLabel(locale, value),
      })),
    [locale]
  );

  const handleSave = () => {
    if (!canManage || isNoPermission) return;
    setSubmitError(null);
    const submitted = latestValuesRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.taskPortfolioInitiativeNameRequired);
      return;
    }
    setNameError(null);
    const trimmedDescription = submitted.description.trim();
    const hiddenFields = extractHiddenInitiativeFields(initialInitiative);
    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    run(async () => {
      await onSave({
        ...hiddenFields,
        id: initialInitiative?.id,
        name: trimmedName,
        description: trimmedDescription.length > 0 ? trimmedDescription : null,
        status: submitted.initiativeStatus,
      });
      if (epoch !== epochRef.current) return;
      if (initiativeDraftsEqual(latestValuesRef.current, submitted)) {
        reset(submitted);
      }
    });
  };

  return (
    <Screen
      title={
        isNoPermission
          ? m.taskPortfolioTitle
          : isEditing
            ? m.taskPortfolioEditInitiative
            : m.taskPortfolioCreateInitiative
      }
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={initialInitiative != null}
        errorBanner={submitError ?? errorBanner}
        emptyIcon="git-branch-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.taskPortfolioInitiativesEmptyTitle,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.taskPortfolioAccessDeniedTitle,
          noPermissionDescription: m.taskPortfolioAccessDeniedDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['3'],
          }}
        >
          <TextField
            label={m.taskPortfolioInitiativeName}
            value={values.name}
            editable={canManage}
            onChangeText={(next) => updateField('name', next)}
            placeholder={m.taskPortfolioInitiativeName}
            errorText={nameError ?? undefined}
            testID="initiative-form-name"
          />

          <TextArea
            label={m.financeDescription}
            value={values.description}
            editable={canManage}
            onChangeText={(next) => updateField('description', next)}
            placeholder={m.taskPortfolioInitiativeDescriptionHint}
            testID="initiative-form-description"
          />

          <Select<TaskInitiativeStatus>
            label={m.taskPortfolioInitiativeStatus}
            value={values.initiativeStatus}
            options={statusOptions}
            placeholder={m.taskPortfolioInitiativeStatusActive}
            closeLabel={m.commonClose}
            disabled={!canManage}
            onChange={(next) => updateField('initiativeStatus', next)}
            testID="initiative-form-status"
          />

          {canManage ? (
            <Button
              label={isEditing ? m.timerSave : m.taskPortfolioCreateInitiative}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
              testID="initiative-form-save"
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen && !isNoPermission && canManage}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          reset(sourceDraft);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="initiative-form-discard-dialog"
      />
    </Screen>
  );
}
