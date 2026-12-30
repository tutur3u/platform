import React, { useEffect, useRef, useState } from 'react';
import { RefreshControl, ScrollView } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  ListRow,
  Screen,
  ScreenStateGate,
  Section,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type {
  AvatarImageSource,
  SupportedCurrency,
  WorkspaceAvatarAsset,
  WorkspaceDefaultCurrencySavePayload,
  WorkspacePropertiesRecord,
  WorkspacePropertiesSavePayload,
} from '../workspace/partsTypes';
import { WorkspaceDefaultCurrencySheet } from './WorkspaceDefaultCurrencySheet';
import { WorkspacePropertiesSheet } from './WorkspacePropertiesSheet';

export interface WorkspaceSettingsScreenProps {
  /** Required account + workspace key; changing it closes open editor sheets and clears transient notices. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  currentWorkspace: WorkspacePropertiesRecord | null;
  defaultWorkspaceName?: string | null;
  defaultCurrency?: string | null;
  isCurrencyLoading?: boolean;
  permissionsLoading?: boolean;
  /** Mirrors Flutter `manage_workspace_settings`; controls workspace information and default currency edits. */
  canManageWorkspaceSettings?: boolean;
  /** Account-scoped right to pick the default launch workspace. */
  canSelectDefaultWorkspace?: boolean;
  /** Account-scoped right to open hidden workspaces. */
  canManageVisibility?: boolean;
  currencies?: readonly SupportedCurrency[];
  savingProperties?: boolean;
  savingCurrency?: boolean;
  /** Optional slot for `AudienceModeSettingsSection` (from `src/features/audience_mode`). */
  audienceModeSection?: React.ReactNode;
  onSelectDefaultWorkspace?: () => void;
  onOpenHiddenWorkspaces?: () => void;
  onEditWorkspaceProperties?: (workspace: WorkspacePropertiesRecord) => void;
  onEditDefaultCurrency?: () => void;
  onPickAvatar?: (
    source: AvatarImageSource
  ) => WorkspaceAvatarAsset | null | Promise<WorkspaceAvatarAsset | null>;
  onSaveWorkspaceProperties?: (
    payload: WorkspacePropertiesSavePayload
  ) => void | Promise<void>;
  onSaveDefaultCurrency?: (
    payload: WorkspaceDefaultCurrencySavePayload
  ) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onRefresh?: () => void | Promise<void>;
  onRetry?: () => void;
  onBack?: () => void;
}

export function WorkspaceSettingsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  currentWorkspace,
  defaultWorkspaceName = null,
  defaultCurrency = null,
  isCurrencyLoading = false,
  permissionsLoading = false,
  canManageWorkspaceSettings = false,
  canSelectDefaultWorkspace = false,
  canManageVisibility = false,
  currencies,
  savingProperties = false,
  savingCurrency = false,
  audienceModeSection,
  onSelectDefaultWorkspace,
  onOpenHiddenWorkspaces,
  onEditWorkspaceProperties,
  onEditDefaultCurrency,
  onPickAvatar,
  onSaveWorkspaceProperties,
  onSaveDefaultCurrency,
  onSaveError,
  onRefresh,
  onRetry,
  onBack,
}: WorkspaceSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [propertiesOpen, setPropertiesOpen] = useState(false);
  const [currencyOpen, setCurrencyOpen] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [refreshing, setRefreshing] = useState(false);

  const prevScopeRef = useRef(scopeKey);
  const mountedRef = useRef(true);
  const refreshTokenRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    refreshTokenRef.current += 1;
    setPropertiesOpen(false);
    setCurrencyOpen(false);
    setNotice(null);
    setRefreshing(false);
  }, [scopeKey]);

  const handleRefresh = () => {
    if (!onRefresh || refreshing) return;
    const token = ++refreshTokenRef.current;
    setRefreshing(true);
    void Promise.resolve()
      .then(() => onRefresh())
      .catch(() => undefined)
      .finally(() => {
        if (mountedRef.current && refreshTokenRef.current === token) {
          setRefreshing(false);
        }
      });
  };

  const canEditProperties =
    canManageWorkspaceSettings &&
    !permissionsLoading &&
    currentWorkspace !== null &&
    Boolean(onSaveWorkspaceProperties || onEditWorkspaceProperties);

  const canEditCurrency =
    canManageWorkspaceSettings &&
    !permissionsLoading &&
    !isCurrencyLoading &&
    currentWorkspace !== null &&
    Boolean(defaultCurrency?.trim()) &&
    Boolean(onSaveDefaultCurrency || onEditDefaultCurrency);

  const canPickDefault =
    canSelectDefaultWorkspace && Boolean(onSelectDefaultWorkspace);
  const showHiddenWorkspaces =
    canManageVisibility && Boolean(onOpenHiddenWorkspaces);

  const currentWorkspaceLabel =
    currentWorkspace?.name?.trim() || m.settingsNoWorkspaceSelected;
  const defaultWorkspaceLabel =
    defaultWorkspaceName?.trim() || m.settingsNoWorkspaceSelected;
  const currencyDisplayValue = isCurrencyLoading
    ? '…'
    : (defaultCurrency?.trim().toUpperCase() ?? '');

  const hasSavedContent =
    currentWorkspace !== null || Boolean(defaultWorkspaceName);

  const handleOpenProperties = () => {
    if (!canEditProperties || !currentWorkspace) return;
    setNotice(null);
    if (onSaveWorkspaceProperties) {
      setPropertiesOpen(true);
      return;
    }
    onEditWorkspaceProperties?.(currentWorkspace);
  };

  const handleOpenCurrency = () => {
    if (!canEditCurrency) return;
    setNotice(null);
    if (onSaveDefaultCurrency) {
      setCurrencyOpen(true);
      return;
    }
    onEditDefaultCurrency?.();
  };

  return (
    <Screen
      title={m.settingsNavWorkspace}
      onBack={onBack}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        emptyIcon="business-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.settingsNoWorkspaceSelected,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          testID="workspace-settings-scroll"
          keyboardShouldPersistTaps="handled"
          refreshControl={
            onRefresh ? (
              <RefreshControl
                refreshing={refreshing}
                onRefresh={handleRefresh}
              />
            ) : undefined
          }
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {notice ? (
            <Banner
              testID="workspace-settings-notice"
              tone="success"
              title={notice}
            />
          ) : null}

          <Section
            title={m.settingsWorkspaceGeneralTitle}
            description={m.settingsWorkspaceGeneralDescription}
          >
            <ListRow
              testID="workspace-settings-current"
              title={m.settingsCurrentWorkspace}
              value={currentWorkspaceLabel}
              leadingIcon="business-outline"
              showChevron={false}
              divider
            />

            <ListRow
              testID="workspace-settings-default"
              title={m.settingsDefaultWorkspace}
              value={defaultWorkspaceLabel}
              leadingIcon="home-outline"
              showChevron={canPickDefault}
              divider
              onPress={canPickDefault ? onSelectDefaultWorkspace : undefined}
            />

            <ListRow
              testID="workspace-settings-currency"
              title={m.settingsWorkspaceDefaultCurrencyTitle}
              value={currencyDisplayValue}
              leadingIcon="cash-outline"
              showChevron={canEditCurrency}
              divider={canEditProperties}
              onPress={canEditCurrency ? handleOpenCurrency : undefined}
            />

            {canEditProperties ? (
              <ListRow
                testID="workspace-settings-properties"
                title={m.settingsWorkspacePropertiesTitle}
                value={currentWorkspaceLabel}
                leadingIcon="create-outline"
                showChevron
                onPress={handleOpenProperties}
              />
            ) : null}
          </Section>

          {showHiddenWorkspaces ? (
            <Section>
              <ListRow
                testID="workspace-settings-hidden"
                title={m.workspaceHiddenTitle}
                leadingIcon="eye-off-outline"
                showChevron
                onPress={onOpenHiddenWorkspaces}
              />
            </Section>
          ) : null}

          {audienceModeSection}
        </ScrollView>
      </ScreenStateGate>

      {onSaveWorkspaceProperties ? (
        <WorkspacePropertiesSheet
          visible={
            propertiesOpen &&
            status !== 'no-permission' &&
            canManageWorkspaceSettings
          }
          scopeKey={scopeKey}
          offline={offline}
          locale={locale}
          canManageWorkspaceSettings={canManageWorkspaceSettings}
          workspace={currentWorkspace}
          saving={savingProperties}
          onPickAvatar={onPickAvatar}
          onSave={onSaveWorkspaceProperties}
          onSaved={(message) => setNotice(message)}
          onSaveError={onSaveError}
          onClose={() => setPropertiesOpen(false)}
        />
      ) : null}

      {onSaveDefaultCurrency ? (
        <WorkspaceDefaultCurrencySheet
          visible={
            currencyOpen &&
            status !== 'no-permission' &&
            canManageWorkspaceSettings
          }
          scopeKey={scopeKey}
          offline={offline}
          locale={locale}
          canManageWorkspaceSettings={canManageWorkspaceSettings}
          workspaceId={currentWorkspace?.id ?? null}
          initialCurrency={defaultCurrency}
          currencies={currencies}
          saving={savingCurrency}
          onSave={onSaveDefaultCurrency}
          onSaveError={onSaveError}
          onClose={() => setCurrencyOpen(false)}
        />
      ) : null}
    </Screen>
  );
}
