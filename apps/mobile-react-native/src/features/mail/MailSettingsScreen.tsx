import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, RefreshControl, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Dialog,
  IconButton,
  Screen,
  ScreenStateGate,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { MailSettingsReadingSection } from './MailSettingsReadingSection';
import { MailSettingsServerSections } from './MailSettingsServerSections';
import {
  MailKeyboardShortcutsSheet,
  MailSwipeActionsSheet,
} from './MailSettingsSheets';
import {
  buildMailSettingsDraft,
  buildMailSettingsFormPayload,
  computeMailSettingsPatch,
  DEFAULT_MAIL_READING_PREFERENCES,
  EMPTY_MAIL_SETTINGS_DRAFT,
  isMailSettingsAccessRevocationError,
  type MailMailboxSettings,
  type MailReadingPreferencesValue,
  type MailSettingsDraftFields,
  type MailSettingsPatch,
  type MailSettingsPendingSyncStatus,
  type MailSettingsSaveOutcome,
  type MailSwipePreferencesValue,
} from './mailSettingsTypes';

export interface MailSettingsScreenProps {
  /** Required account and workspace scope key; changing it resets drafts, closes sheets, and ignores late answers. */
  scopeKey: string;
  mailboxId: string;
  mailboxAddress?: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** True only for fresh owner/admin grants from the server. */
  canManage: boolean;
  /** True when opened from cached mailbox accounts without a fresh role check. */
  readOnlySnapshot?: boolean;
  /** True when server rejected access (401/403/404) until fresh membership retry succeeds. */
  settingsRejected?: boolean;
  /** Pending offline mutation state for this mailbox's settings PATCH. */
  pendingSyncStatus?: MailSettingsPendingSyncStatus | null;
  /** True while waiting for a fresh server baseline after an offline save resolves. */
  awaitingConfirmation?: boolean;
  /** Current settings snapshot (may include pending offline overlay). */
  initialSettings?: MailMailboxSettings | null;
  /** Confirmed server baseline for computing minimal PATCH diffs when an offline overlay is active. */
  confirmedSettings?: MailMailboxSettings | null;
  readingPreferences?: MailReadingPreferencesValue;
  onChangeReadingPreferences?: (next: MailReadingPreferencesValue) => void;
  swipePreferences?: MailSwipePreferencesValue | null;
  onChangeSwipePreferences?: (next: MailSwipePreferencesValue) => void;
  canManageBlockedSenders?: boolean;
  canManageOrganization?: boolean;
  saving?: boolean;
  refreshing?: boolean;
  onSave?: (
    changes: MailSettingsPatch,
    nextSettings: MailMailboxSettings
  ) => void | MailSettingsSaveOutcome | Promise<void | MailSettingsSaveOutcome>;
  onSaveSuccess?: () => void;
  onSaveError?: (error: unknown) => void;
  onOpenBlockedSenders?: () => void;
  onOpenLabels?: () => void;
  onOpenFolders?: () => void;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

const DRAFT_KEYS: readonly (keyof MailSettingsDraftFields)[] = [
  'senderName',
  'signatureText',
  'signatureHtml',
  'aiInstructions',
  'autoDraftEnabled',
  'deliveryProvider',
  'smartLabelsEnabled',
  'forwardingMode',
  'forwardTo',
  'hasGroupPolicy',
  'groupPosting',
  'groupAttachments',
  'groupSendAs',
];

function mergeUntouchedFields(
  current: MailSettingsDraftFields,
  incoming: MailSettingsDraftFields,
  touched: ReadonlySet<keyof MailSettingsDraftFields>
): MailSettingsDraftFields {
  const merged: Record<string, unknown> = { ...current };
  for (const key of DRAFT_KEYS) {
    if (!touched.has(key)) {
      merged[key] = incoming[key];
    }
  }
  return merged as unknown as MailSettingsDraftFields;
}

export function MailSettingsScreen({
  scopeKey,
  mailboxId,
  mailboxAddress,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  canManage,
  readOnlySnapshot = false,
  settingsRejected = false,
  pendingSyncStatus = null,
  awaitingConfirmation = false,
  initialSettings = null,
  confirmedSettings,
  readingPreferences = DEFAULT_MAIL_READING_PREFERENCES,
  onChangeReadingPreferences,
  swipePreferences = null,
  onChangeSwipePreferences,
  canManageBlockedSenders,
  canManageOrganization,
  saving = false,
  refreshing = false,
  onSave,
  onSaveSuccess,
  onSaveError,
  onOpenBlockedSenders,
  onOpenLabels,
  onOpenFolders,
  onRefresh,
  onRetry,
  onBack,
}: MailSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const identity = `${scopeKey}::${mailboxId}`;
  const sourceDraft = useMemo(
    () => buildMailSettingsDraft(initialSettings),
    [initialSettings]
  );

  const { values, setValues, reset } =
    useHydratedDraft<MailSettingsDraftFields>({
      source: sourceDraft,
      ready: status === 'ready' && initialSettings != null,
      identity,
    });

  const [swipeSheetOpen, setSwipeSheetOpen] = useState(false);
  const [shortcutsSheetOpen, setShortcutsSheetOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [localRejected, setLocalRejected] = useState(false);
  const [localPendingStatus, setLocalPendingStatus] =
    useState<MailSettingsPendingSyncStatus | null>(null);
  const [savedBaselineOverride, setSavedBaselineOverride] =
    useState<MailMailboxSettings | null>(null);

  const touchedFieldsRef = useRef<Set<keyof MailSettingsDraftFields>>(
    new Set()
  );
  const generationRef = useRef(0);
  const prevIdentityRef = useRef(identity);
  const prevInitialSettingsRef = useRef(initialSettings);

  useEffect(() => {
    if (prevIdentityRef.current === identity) return;
    prevIdentityRef.current = identity;
    prevInitialSettingsRef.current = initialSettings;
    generationRef.current += 1;
    touchedFieldsRef.current.clear();
    setSwipeSheetOpen(false);
    setShortcutsSheetOpen(false);
    setConfirmDiscardOpen(false);
    setSubmitError(null);
    setLocalRejected(false);
    setLocalPendingStatus(null);
    setSavedBaselineOverride(null);
    reset(
      status === 'ready' && initialSettings != null
        ? buildMailSettingsDraft(initialSettings)
        : { ...EMPTY_MAIL_SETTINGS_DRAFT }
    );
  }, [identity, initialSettings, reset, status]);

  useEffect(() => {
    if (prevIdentityRef.current !== identity) return;
    if (prevInitialSettingsRef.current === initialSettings) return;
    prevInitialSettingsRef.current = initialSettings;
    if (status !== 'ready' || initialSettings == null) return;
    const incoming = buildMailSettingsDraft(initialSettings);
    setSavedBaselineOverride(null);
    if (pendingSyncStatus == null) {
      setLocalPendingStatus(null);
    }
    setValues((prev) =>
      mergeUntouchedFields(prev, incoming, touchedFieldsRef.current)
    );
  }, [identity, initialSettings, pendingSyncStatus, setValues, status]);

  const effectiveRejected =
    settingsRejected || localRejected || pendingSyncStatus === 'failed';
  const canEdit = canManage && !readOnlySnapshot && !effectiveRejected;

  useEffect(() => {
    if (!canEdit || status === 'no-permission') {
      setConfirmDiscardOpen(false);
    }
  }, [canEdit, status]);
  const showServer = canEdit || readOnlySnapshot;
  const effectivePendingStatus = pendingSyncStatus ?? localPendingStatus;
  const hasUnresolvedPending =
    effectivePendingStatus === 'queued' ||
    effectivePendingStatus === 'syncing' ||
    effectivePendingStatus === 'conflict' ||
    effectivePendingStatus === 'failed';
  const canChangeSettings =
    canEdit && !hasUnresolvedPending && !awaitingConfirmation;
  const hasSnapshot = initialSettings != null && !effectiveRejected;

  const baselineSource =
    savedBaselineOverride ?? confirmedSettings ?? initialSettings;
  const baselineNormalized = useMemo(
    () =>
      baselineSource
        ? buildMailSettingsFormPayload(
            buildMailSettingsDraft(baselineSource),
            baselineSource
          )
        : null,
    [baselineSource]
  );

  const nextSettingsPayload = useMemo(
    () =>
      hasSnapshot
        ? buildMailSettingsFormPayload(values, initialSettings)
        : null,
    [hasSnapshot, initialSettings, values]
  );

  const pendingPatch = useMemo<MailSettingsPatch>(() => {
    if (!baselineNormalized || !nextSettingsPayload) return {};
    return computeMailSettingsPatch(baselineNormalized, nextSettingsPayload);
  }, [baselineNormalized, nextSettingsPayload]);

  const hasChanges = Object.keys(pendingPatch).length > 0;
  const isDirty = canEdit && hasSnapshot && hasChanges;

  const submitLock = useSubmitLock({
    locked: saving,
  });
  const isSaving = submitLock.isLocked;

  const handleUpdateField = useCallback(
    <K extends keyof MailSettingsDraftFields>(
      key: K,
      value: MailSettingsDraftFields[K]
    ) => {
      touchedFieldsRef.current.add(key);
      setSubmitError(null);
      setValues((prev) => ({ ...prev, [key]: value }));
    },
    [setValues]
  );

  const handleSave = useCallback(() => {
    if (
      !canChangeSettings ||
      !hasSnapshot ||
      !hasChanges ||
      !nextSettingsPayload ||
      !onSave ||
      isSaving
    ) {
      return;
    }
    const callGeneration = generationRef.current;
    const patchToSend = pendingPatch;
    const mergedToSend = nextSettingsPayload;
    setSubmitError(null);

    submitLock.run(async () => {
      try {
        const outcome = await onSave(patchToSend, mergedToSend);
        if (generationRef.current !== callGeneration) {
          return;
        }
        if (outcome === 'queued' || outcome === 'conflict') {
          setLocalPendingStatus(outcome);
          touchedFieldsRef.current.clear();
          setSavedBaselineOverride(mergedToSend);
          return;
        }
        touchedFieldsRef.current.clear();
        setSavedBaselineOverride(mergedToSend);
        if (!hasUnresolvedPending) {
          onSaveSuccess?.();
        }
      } catch (error: unknown) {
        if (generationRef.current !== callGeneration) {
          return;
        }
        if (isMailSettingsAccessRevocationError(error)) {
          touchedFieldsRef.current.clear();
          setLocalRejected(true);
          reset({ ...EMPTY_MAIL_SETTINGS_DRAFT });
        }
        setSubmitError(
          error instanceof Error && error.message.trim().length > 0
            ? error.message
            : m.commonSomethingWentWrong
        );
        onSaveError?.(error);
      }
    });
  }, [
    canChangeSettings,
    hasChanges,
    hasSnapshot,
    hasUnresolvedPending,
    isSaving,
    m.commonSomethingWentWrong,
    nextSettingsPayload,
    onSave,
    onSaveError,
    onSaveSuccess,
    pendingPatch,
    reset,
    submitLock,
  ]);

  const handleAttemptBack = useCallback(() => {
    if (isSaving) return;
    if (isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack?.();
  }, [isDirty, isSaving, onBack]);

  useEffect(() => {
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        if (isSaving) return true;
        if (confirmDiscardOpen) {
          setConfirmDiscardOpen(false);
          return true;
        }
        if (swipeSheetOpen) {
          setSwipeSheetOpen(false);
          return true;
        }
        if (shortcutsSheetOpen) {
          setShortcutsSheetOpen(false);
          return true;
        }
        if (isDirty) {
          setConfirmDiscardOpen(true);
          return true;
        }
        if (onBack) {
          onBack();
          return true;
        }
        return false;
      }
    );
    return () => {
      subscription?.remove?.();
    };
  }, [
    confirmDiscardOpen,
    isDirty,
    isSaving,
    onBack,
    shortcutsSheetOpen,
    swipeSheetOpen,
  ]);

  const handleRetry = useCallback(() => {
    if (localRejected) {
      setLocalRejected(false);
    }
    setSubmitError(null);
    onRetry?.();
  }, [localRejected, onRetry]);

  const effectiveStatus: ScreenStatus =
    status === 'no-permission'
      ? 'no-permission'
      : effectiveRejected && !readOnlySnapshot
        ? 'error'
        : status;

  const canSaveAction =
    canChangeSettings && hasSnapshot && !isSaving && Boolean(onSave);

  const showHeaderSave =
    effectiveStatus === 'ready' && canEdit && showServer && Boolean(onSave);

  const showSubtitle =
    effectiveStatus !== 'no-permission' && Boolean(mailboxAddress?.trim());

  const refreshControl = onRefresh ? (
    <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
  ) : undefined;

  return (
    <Screen
      title={m.mailSettings}
      subtitle={showSubtitle ? mailboxAddress : undefined}
      onBack={onBack ? handleAttemptBack : undefined}
      backLabel={m.navBack}
      testID="mail-settings-screen"
      headerRight={
        showHeaderSave ? (
          <IconButton
            testID="mail-settings-save-icon"
            icon="save-outline"
            accessibilityLabel={m.commonSave}
            disabled={!canSaveAction}
            onPress={handleSave}
          />
        ) : null
      }
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={
          effectiveStatus !== 'no-permission' && (!showServer || hasSnapshot)
        }
        errorBanner={errorBanner}
        emptyIcon="mail-outline"
        onRetry={onRetry || localRejected ? handleRetry : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.mailNoMailboxes,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.mailTitle,
          noPermissionDescription: m.mailAccessRequired,
        }}
      >
        <ScrollView
          key={identity}
          keyboardShouldPersistTaps="handled"
          refreshControl={refreshControl}
          contentContainerStyle={{
            padding: theme.mobile.gutter,
            paddingBottom: theme.space['8'],
            gap: theme.space['4'],
          }}
        >
          {submitError ? (
            <Banner
              testID="mail-settings-submit-error"
              tone="error"
              title={submitError}
            />
          ) : null}

          <MailSettingsReadingSection
            locale={locale}
            preferences={readingPreferences}
            onChangePreferences={onChangeReadingPreferences}
            showSwipeActions={
              swipePreferences !== null && Boolean(onChangeSwipePreferences)
            }
            onOpenSwipeActions={() => setSwipeSheetOpen(true)}
            onOpenKeyboardShortcuts={() => setShortcutsSheetOpen(true)}
            disabled={isSaving}
          />

          {showServer && hasSnapshot ? (
            <MailSettingsServerSections
              locale={locale}
              draft={values}
              editable={canChangeSettings && !isSaving}
              readOnlySnapshot={readOnlySnapshot}
              pendingSyncStatus={effectivePendingStatus}
              canEdit={canEdit}
              canManageBlockedSenders={canManageBlockedSenders ?? canManage}
              canManageOrganization={canManageOrganization ?? canManage}
              canSave={canSaveAction}
              saving={isSaving}
              onUpdateField={handleUpdateField}
              onSave={handleSave}
              onOpenBlockedSenders={onOpenBlockedSenders}
              onOpenLabels={onOpenLabels}
              onOpenFolders={onOpenFolders}
            />
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      {swipePreferences !== null && onChangeSwipePreferences ? (
        <MailSwipeActionsSheet
          scopeKey={scopeKey}
          visible={swipeSheetOpen}
          preferences={swipePreferences}
          onChange={onChangeSwipePreferences}
          onClose={() => setSwipeSheetOpen(false)}
          locale={locale}
        />
      ) : null}

      <MailKeyboardShortcutsSheet
        visible={shortcutsSheetOpen}
        onClose={() => setShortcutsSheetOpen(false)}
        locale={locale}
      />

      <Dialog
        testID="mail-settings-discard-dialog"
        visible={confirmDiscardOpen}
        title={m.mailDiscardSettingsTitle}
        description={m.mailDiscardSettingsDescription}
        confirmLabel={m.mailDiscardSettingsAction}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscardOpen(false)}
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
      />
    </Screen>
  );
}
