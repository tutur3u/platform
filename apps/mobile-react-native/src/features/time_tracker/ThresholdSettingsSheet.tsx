import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { validateThresholdSettingsForm } from '../../logic/time-tracker/validation';
import {
  Banner,
  Button,
  Card,
  Dialog,
  ScreenStateGate,
  Sheet,
  Switch,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { extractSafeErrorMessage } from './partsHelpers';
import type { ThresholdSettingsSavePayload } from './partsTypes';

export interface ThresholdSettingsSheetProps {
  /** Account and workspace scope key; changing it resets drafts, closes dialogs, and ignores late results. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  /** `manage_time_tracking_requests` workspace permission. */
  canManageRequests: boolean;
  /** `manage_workspace_settings` workspace permission. */
  canManageWorkspaceSettings: boolean;
  /** Personal workspaces do not support approval threshold settings (timer_threshold_settings.dart:73). */
  isPersonalWorkspace?: boolean;
  /** Current missed-entry threshold in days (`null` = no approval needed; `0` = all entries). */
  currentThreshold: number | null;
  /** Current status-change revert grace period in minutes (`>= 0`). */
  currentStatusChangeGracePeriodMinutes: number;
  onSave: (payload: ThresholdSettingsSavePayload) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
}

interface ThresholdDraft {
  readonly noApprovalNeeded: boolean;
  readonly thresholdText: string;
  readonly gracePeriodMinutesText: string;
}

/**
 * Approval threshold & status-change grace period settings sheet matching
 * Flutter's `ThresholdSettingsDialog` (`threshold_settings_dialog.dart`).
 * Only editable when `canManageRequests && canManageWorkspaceSettings && !isPersonalWorkspace`.
 */
export function ThresholdSettingsSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  canManageRequests,
  canManageWorkspaceSettings,
  isPersonalWorkspace = false,
  currentThreshold,
  currentStatusChangeGracePeriodMinutes,
  onSave,
  onClose,
  onRetry,
}: ThresholdSettingsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const canEditThreshold =
    canManageRequests && canManageWorkspaceSettings && !isPersonalWorkspace;
  const effectiveStatus: ScreenStatus = !canEditThreshold
    ? 'no-permission'
    : status;

  const sourceDraft = useMemo<ThresholdDraft>(
    () => ({
      noApprovalNeeded: currentThreshold === null,
      thresholdText: currentThreshold !== null ? String(currentThreshold) : '1',
      gracePeriodMinutesText: String(
        Math.max(0, Math.floor(currentStatusChangeGracePeriodMinutes))
      ),
    }),
    [currentThreshold, currentStatusChangeGracePeriodMinutes]
  );

  const draft = useHydratedDraft({
    source: sourceDraft,
    ready: visible && effectiveStatus === 'ready',
    identity: visible
      ? `${scopeKey}::threshold-settings`
      : `${scopeKey}::threshold-closed`,
  });

  const [validationError, setValidationError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [discardOpen, setDiscardOpen] = useState(false);

  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const activeSaveScopeRef = useRef<string | null>(null);
  const latestDraftRef = useRef(draft.values);
  latestDraftRef.current = draft.values;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    activeSaveScopeRef.current = null;
    setValidationError(null);
    setSaveError(null);
    setDiscardOpen(false);
  }, [scopeKey, visible, canEditThreshold]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Clear state and close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const saveLock = useSubmitLock({
    onError: (error) => {
      if (activeSaveScopeRef.current !== scopeRef.current) return;
      setSaveError(extractSafeErrorMessage(error, m.commonSomethingWentWrong));
    },
  });

  const handleRequestClose = () => {
    if (saveLock.isLocked) return;
    if (effectiveStatus !== 'no-permission' && draft.isDirty) {
      setDiscardOpen(true);
      return;
    }
    onClose();
  };

  const handleSave = () => {
    if (!canEditThreshold || effectiveStatus !== 'ready' || saveLock.isLocked) {
      return;
    }

    const current = latestDraftRef.current;
    const validated = validateThresholdSettingsForm(current);
    if (!validated.ok) {
      setValidationError(m[validated.errorKey]);
      return;
    }

    const submittedScope = scopeRef.current;
    activeSaveScopeRef.current = submittedScope;
    setValidationError(null);
    setSaveError(null);

    const payload: ThresholdSettingsSavePayload = {
      threshold: validated.thresholdDays,
      statusChangeGracePeriodMinutes: validated.statusChangeGracePeriodMinutes,
    };

    saveLock.run(async () => {
      await onSave(payload);
      if (scopeRef.current !== submittedScope) return;
      draft.reset(current);
      onClose();
    });
  };

  const helpText = draft.values.noApprovalNeeded
    ? m.timerRequestsStatusChangeGracePeriodHelp
    : `${m.timerRequestsThresholdHelp} ${m.timerRequestsStatusChangeGracePeriodHelp}`;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={m.settingsApprovalThreshold}
        closeLabel={m.commonClose}
        testID="threshold-settings-sheet"
        footer={
          effectiveStatus === 'ready' ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <View style={styles.flex}>
                <Button
                  testID="threshold-settings-cancel"
                  label={m.commonCancel}
                  variant="outline"
                  disabled={saveLock.isLocked}
                  onPress={handleRequestClose}
                  fullWidth
                />
              </View>
              <View style={styles.flex}>
                <Button
                  testID="threshold-settings-save"
                  label={m.timerSave}
                  variant="primary"
                  loading={saveLock.isLocked}
                  disabled={saveLock.isLocked}
                  onPress={handleSave}
                  fullWidth
                />
              </View>
            </View>
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={effectiveStatus === 'ready'}
          errorBanner={errorBanner}
          emptyIcon="shield-checkmark-outline"
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.settingsApprovalThreshold,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <View style={{ gap: theme.space['3'] }}>
            <Text variant="body-sm" tone="muted">
              {m.timerRequestsThresholdDescription}
            </Text>

            {saveError ? (
              <Banner
                testID="threshold-settings-save-error"
                tone="error"
                title={saveError}
              />
            ) : null}

            <Card>
              <View style={{ gap: theme.space['3'] }}>
                <Switch
                  testID="threshold-require-approval-switch"
                  label={m.settingsRequireApproval}
                  description={
                    draft.values.noApprovalNeeded
                      ? m.timerRequestsThresholdNoApprovalHint
                      : undefined
                  }
                  value={!draft.values.noApprovalNeeded}
                  disabled={saveLock.isLocked}
                  onValueChange={(requireApproval) => {
                    setValidationError(null);
                    setSaveError(null);
                    draft.updateField('noApprovalNeeded', !requireApproval);
                  }}
                />

                {!draft.values.noApprovalNeeded ? (
                  <TextField
                    testID="threshold-days-input"
                    label={`${m.settingsApprovalOlderThan} (${m.settingsDaysUnit})`}
                    placeholder="1"
                    keyboardType="number-pad"
                    editable={!saveLock.isLocked}
                    value={draft.values.thresholdText}
                    onChangeText={(next) => {
                      setValidationError(null);
                      setSaveError(null);
                      draft.updateField('thresholdText', next);
                    }}
                  />
                ) : null}

                <TextField
                  testID="threshold-grace-period-input"
                  label={`${m.settingsStatusChangeWindow} (${m.settingsMinutesUnit})`}
                  placeholder="0"
                  keyboardType="number-pad"
                  editable={!saveLock.isLocked}
                  value={draft.values.gracePeriodMinutesText}
                  onChangeText={(next) => {
                    setValidationError(null);
                    setSaveError(null);
                    draft.updateField('gracePeriodMinutesText', next);
                  }}
                />
              </View>
            </Card>

            <Text variant="small" tone="muted">
              {helpText}
            </Text>

            {validationError ? (
              <Text
                testID="threshold-validation-error"
                variant="small"
                tone="destructive"
                accessibilityRole="alert"
              >
                {validationError}
              </Text>
            ) : null}
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="threshold-settings-discard-dialog"
        visible={discardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setDiscardOpen(false)}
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
});
