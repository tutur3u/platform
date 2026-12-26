import React, { useEffect, useMemo, useState } from 'react';
import { BackHandler, RefreshControl, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { PlatformPolicySection } from './PlatformPolicySection';
import {
  applyPolicyEdits,
  arePoliciesEqual,
  dropAppliedEdits,
  normalizeMobileVersionPolicies,
  validateMobileVersionPolicies,
  type MobilePlatformVersionPolicy,
  type MobilePolicyPlatform,
  type MobileVersionPolicies,
  type MobileVersionPolicyEdits,
  type MobileVersionValidationErrors,
} from './types';

export interface MobileVersionSettingsScreenProps {
  /** Account and workspace. Another scope starts with an untouched form. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  /** False when active workspace is not the root system workspace. */
  isSystemWorkspace: boolean;
  /** False when member lacks `manage_workspace_roles` in the system workspace. */
  canManageRoles: boolean;
  /** The policies the server holds. */
  policies: MobileVersionPolicies;
  saving?: boolean;
  refreshing?: boolean;
  onSave: (policies: MobileVersionPolicies) => void | Promise<void>;
  /** Words for a refused or failed save. A general text is shown without it. */
  describeSaveError?: (error: unknown) => string | null;
  onRefresh?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

type Notice = { readonly tone: 'success' | 'error'; readonly text: string };

const NO_EDITS: MobileVersionPolicyEdits = {};

export function MobileVersionSettingsScreen(
  props: MobileVersionSettingsScreenProps
) {
  return <PolicyForm key={props.scopeKey} {...props} />;
}

function PolicyForm({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  isSystemWorkspace,
  canManageRoles,
  policies,
  saving = false,
  refreshing = false,
  onSave,
  describeSaveError,
  onRefresh,
  onRetry,
  onBack,
}: MobileVersionSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [edits, setEdits] = useState(NO_EDITS);
  const [errors, setErrors] = useState<MobileVersionValidationErrors>({});
  const [notice, setNotice] = useState<Notice | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const saved = useMemo(
    () => normalizeMobileVersionPolicies(policies),
    [policies]
  );

  // Only touched fields are kept apart, so every other field follows the server.
  useEffect(() => {
    setEdits((current) => dropAppliedEdits(current, saved));
  }, [saved]);

  const effectiveStatus: ScreenStatus =
    isSystemWorkspace && !canManageRoles ? 'no-permission' : status;
  const shown = applyPolicyEdits(saved, edits);
  const isDirty = !arePoliciesEqual(shown, saved);
  const hasUnsavedChanges =
    isSystemWorkspace &&
    canManageRoles &&
    effectiveStatus !== 'no-permission' &&
    isDirty;

  useEffect(() => {
    if (!hasUnsavedChanges) {
      setConfirmDiscardOpen(false);
    }
  }, [hasUnsavedChanges]);

  useEffect(() => {
    if (
      !hasUnsavedChanges ||
      !onBack ||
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
  }, [confirmDiscardOpen, hasUnsavedChanges, onBack]);

  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: (error) =>
      setNotice({
        tone: 'error',
        text: describeSaveError?.(error) ?? m.settingsMobileVersionsSaveError,
      }),
  });

  const edit = (patch: MobileVersionPolicyEdits) => {
    setEdits((current) => ({ ...current, ...patch }));
    setErrors({});
    setNotice(null);
  };

  const editPlatform =
    (platform: MobilePolicyPlatform) =>
    (patch: Partial<MobilePlatformVersionPolicy>) =>
      edit({ [platform]: { ...edits[platform], ...patch } });

  const handleSave = () => {
    const next = normalizeMobileVersionPolicies(shown);
    const found = validateMobileVersionPolicies(next);
    setErrors(found);
    setNotice(null);
    if (Object.keys(found).length > 0) return;
    run(async () => {
      await onSave(next);
      setNotice({
        tone: 'success',
        text: m.settingsMobileVersionsSaveSuccess,
      });
    });
  };

  const handleBack = () => {
    if (!onBack) return;
    if (hasUnsavedChanges) {
      setConfirmDiscardOpen(true);
      return;
    }
    onBack();
  };

  return (
    <Screen
      title={m.settingsMobileVersionsTitle}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        errorBanner={errorBanner}
        emptyIcon="phone-portrait-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsMobileVersionsTitle,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: m.settingsMobileVersionsLoadError,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.settingsMobileVersionsAccessDeniedTitle,
          noPermissionDescription:
            m.settingsMobileVersionsAccessDeniedDescription,
        }}
      >
        {!isSystemWorkspace ? (
          <View style={{ flex: 1, justifyContent: 'center' }}>
            <EmptyState
              icon="business-outline"
              tone="gray"
              title={m.settingsMobileVersionsWorkspaceRequiredTitle}
              description={m.settingsMobileVersionsWorkspaceRequiredDescription}
              testID="mobile-versions-workspace-required"
            />
          </View>
        ) : (
          <ScrollView
            testID="mobile-versions-scroll"
            keyboardShouldPersistTaps="handled"
            refreshControl={
              onRefresh ? (
                <RefreshControl refreshing={refreshing} onRefresh={onRefresh} />
              ) : undefined
            }
            contentContainerStyle={{
              padding: theme.mobile.gutter,
              paddingBottom: theme.space['8'],
              gap: theme.space['4'],
            }}
          >
            <PlatformPolicySection
              platform="ios"
              policy={shown.ios}
              errors={errors}
              messages={m}
              onChange={editPlatform('ios')}
            />
            <PlatformPolicySection
              platform="android"
              policy={shown.android}
              errors={errors}
              messages={m}
              onChange={editPlatform('android')}
            />
            <Section
              title={m.settingsMobileVersionsWebOtpTitle}
              grouped={false}
            >
              <Switch
                label={m.settingsMobileVersionsOtpEnabled}
                description={m.settingsMobileVersionsWebOtpDescription}
                value={shown.webOtpEnabled}
                onValueChange={(webOtpEnabled) => edit({ webOtpEnabled })}
                testID="web.otpEnabled"
              />
            </Section>
            {notice ? (
              <Banner
                tone={notice.tone}
                title={notice.text}
                testID="mobile-versions-notice"
              />
            ) : null}
            <Button
              label={
                isLocked
                  ? m.settingsMobileVersionsSaving
                  : m.settingsMobileVersionsSave
              }
              loading={isLocked}
              disabled={isLocked || !isDirty}
              onPress={handleSave}
              fullWidth
              testID="mobileVersionsSaveButton"
            />
          </ScrollView>
        )}
      </ScreenStateGate>

      <Dialog
        visible={confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onBack?.();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="mobile-versions-discard-dialog"
      />
    </Screen>
  );
}
