import React, { useEffect, useMemo, useRef, useState } from 'react';
import { View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  IconButton,
  ListRow,
  ScreenStateGate,
  Section,
  SkeletonRows,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantLocalModelsDialogs } from './AssistantLocalModelsDialogs';
import { AssistantLocalModelTile } from './AssistantLocalModelTile';
import { useScopedActionLock } from './useScopedActionLock';
import {
  ASSISTANT_LOCAL_MODELS,
  assistantLocalModelsForSettings,
  type AssistantLocalDownloadOptions,
  type AssistantLocalDownloadPhase,
  type AssistantLocalModelFailure,
  type AssistantLocalModelSpec,
  type AssistantLocalModelsOperation,
} from './partsTypes';
import { resolveSafeToolUrl, type SafeToolLink } from './toolUrl';

export interface AssistantLocalModelsSectionProps {
  /** Account + workspace key; changing it closes overlays, clears errors, and ignores late answers. */
  scopeKey: string;
  /** Active conversation identifier; changing it resets transient overlay state. */
  conversationId?: string | null;
  status?: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  locale?: Locale;
  supported: boolean;
  loaded?: boolean;
  models?: readonly AssistantLocalModelSpec[];
  installedModelIds: readonly string[];
  selectedModelId: string | null;
  operation?: AssistantLocalModelsOperation;
  activeModelId?: string | null;
  receivedBytes?: number;
  totalBytes?: number;
  paused?: boolean;
  downloadPhase?: AssistantLocalDownloadPhase | string;
  supportsBackgroundDownloads?: boolean;
  /** Required connectivity state: `true` for Wi-Fi, `false` or `null` (unknown) prompts before downloading. */
  isOnWifi: boolean | null;
  error?: AssistantLocalModelFailure | string | null;
  errorDescription?: string;
  onSelectModel?: (modelId: string | null) => void | Promise<void>;
  onDownloadModel?: (
    model: AssistantLocalModelSpec,
    options: AssistantLocalDownloadOptions
  ) => void | Promise<void>;
  onImportModel?: (model: AssistantLocalModelSpec) => void | Promise<void>;
  onRemoveModel?: (model: AssistantLocalModelSpec) => void | Promise<void>;
  onPauseDownload?: () => void | Promise<void>;
  onResumeDownload?: () => void | Promise<void>;
  onCancelOperation?: () => void | Promise<void>;
  onOpenExternalUrl?: (url: string) => void;
  onRetry?: () => void | Promise<void>;
}

function resolveFailureMessage(
  failure: AssistantLocalModelFailure | string,
  locale: Locale
): string {
  const m = getMessages(locale);
  switch (failure) {
    case 'integrity':
      return m.assistantLocalIntegrity;
    case 'budget':
      return m.assistantLocalBudget;
    case 'busy':
      return m.assistantLocalBusy;
    case 'network':
      return m.assistantDownloadNetworkFailure;
    case 'storage':
      return m.assistantDownloadStorageFailure;
    case 'authentication':
      return m.assistantDownloadAdmissionFailure;
    default:
      return m.assistantLocalUnavailable;
  }
}

export function AssistantLocalModelsSection({
  scopeKey,
  conversationId = null,
  status = 'ready',
  offline = false,
  canManage = false,
  locale = 'en',
  supported,
  loaded = true,
  models = ASSISTANT_LOCAL_MODELS,
  installedModelIds,
  selectedModelId,
  operation = 'idle',
  activeModelId = null,
  receivedBytes = 0,
  totalBytes = 0,
  paused = false,
  downloadPhase = 'pending',
  supportsBackgroundDownloads = false,
  isOnWifi,
  error = null,
  errorDescription,
  onSelectModel,
  onDownloadModel,
  onImportModel,
  onRemoveModel,
  onPauseDownload,
  onResumeDownload,
  onCancelOperation,
  onOpenExternalUrl,
  onRetry,
}: AssistantLocalModelsSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [infoVisible, setInfoVisible] = useState(false);
  const [actionsModel, setActionsModel] =
    useState<AssistantLocalModelSpec | null>(null);
  const [networkConfirmModel, setNetworkConfirmModel] =
    useState<AssistantLocalModelSpec | null>(null);
  const [removeTarget, setRemoveTarget] =
    useState<AssistantLocalModelSpec | null>(null);
  const [removeError, setRemoveError] = useState<string | null>(null);
  const [pendingLink, setPendingLink] = useState<SafeToolLink | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  const epochRef = useRef(0);
  const actionLock = useScopedActionLock({ scopeKey, conversationId });
  const removeLock = useScopedActionLock({ scopeKey, conversationId });

  useEffect(() => {
    epochRef.current += 1;
    setInfoVisible(false);
    setActionsModel(null);
    setNetworkConfirmModel(null);
    setRemoveTarget(null);
    setRemoveError(null);
    setPendingLink(null);
    setActionError(null);
  }, [scopeKey, conversationId]);

  useEffect(() => {
    if (status === 'no-permission') {
      setInfoVisible(false);
      setActionsModel(null);
      setNetworkConfirmModel(null);
      setRemoveTarget(null);
      setRemoveError(null);
      setPendingLink(null);
      setActionError(null);
    }
  }, [status]);

  const busy = operation !== 'idle';
  const installedSet = useMemo(
    () => new Set(installedModelIds),
    [installedModelIds]
  );

  const visibleModels = useMemo(
    () =>
      assistantLocalModelsForSettings({
        targetSupported: supported,
        installedIds: installedModelIds,
        activeModelId: busy ? activeModelId : null,
        catalog: models,
      }),
    [activeModelId, busy, installedModelIds, models, supported]
  );

  const selectedModel = useMemo(
    () => models.find((item) => item.id === selectedModelId) ?? null,
    [models, selectedModelId]
  );

  const firstInstalled = useMemo(
    () => visibleModels.find((item) => installedSet.has(item.id)) ?? null,
    [installedSet, visibleModels]
  );

  const remoteSelected = loaded && selectedModelId === null;
  const enabled =
    !isNoPermission &&
    canManage &&
    loaded &&
    supported &&
    !busy &&
    !actionLock.isLocked;
  const canRemove =
    !isNoPermission && canManage && loaded && !busy && !actionLock.isLocked;

  const localSubtitle = selectedModel
    ? selectedModel.name
    : selectedModelId !== null
      ? m.assistantLocalSelectionUnknown
      : !supported && loaded
        ? m.assistantLocalUnsupported
        : m.assistantLocalSourceEmpty;

  const runGuarded = (task: () => void | Promise<void>) => {
    const capturedEpoch = epochRef.current;
    setActionError(null);
    actionLock.run(async () => {
      try {
        await task();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setActionError(m.assistantLocalUnavailable);
      }
    });
  };

  const handleSelectModel = (modelId: string | null) => {
    if (isNoPermission || !canManage || !loaded || busy || !onSelectModel) {
      return;
    }
    if (modelId !== null && !supported) return;
    runGuarded(() => onSelectModel(modelId));
  };

  const handleInstallModel = (model: AssistantLocalModelSpec) => {
    if (!enabled) return;
    if (model.requiresLicensedImport) {
      if (!onImportModel) return;
      runGuarded(() => onImportModel(model));
      return;
    }
    if (offline || !onDownloadModel) return;
    if (isOnWifi !== true) {
      setNetworkConfirmModel(model);
      return;
    }
    runGuarded(() => onDownloadModel(model, { wifiOnly: true }));
  };

  const handleConfirmNetworkDownload = (wifiOnly: boolean) => {
    const target = networkConfirmModel;
    setNetworkConfirmModel(null);
    if (!target || !enabled || offline || !onDownloadModel) return;
    runGuarded(() => onDownloadModel(target, { wifiOnly }));
  };

  const handleRequestRemove = (model: AssistantLocalModelSpec) => {
    if (!canRemove || !onRemoveModel) return;
    setRemoveError(null);
    setRemoveTarget(model);
  };

  const handleConfirmRemove = () => {
    if (!removeTarget || !canRemove || !onRemoveModel) return;
    const target = removeTarget;
    const capturedEpoch = epochRef.current;
    setRemoveError(null);
    removeLock.run(async () => {
      try {
        await onRemoveModel(target);
        if (epochRef.current !== capturedEpoch) return;
        setRemoveTarget(null);
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setRemoveError(m.assistantLocalUnavailable);
      }
    });
  };

  const handleRequestExternalLink = (rawUrl: string) => {
    if (isNoPermission || !onOpenExternalUrl) return;
    const safe = resolveSafeToolUrl(rawUrl);
    if (!safe) return;
    setPendingLink(safe);
  };

  const handleConfirmExternalLink = () => {
    if (!pendingLink || !onOpenExternalUrl) {
      setPendingLink(null);
      return;
    }
    const verified = resolveSafeToolUrl(pendingLink.href);
    setPendingLink(null);
    if (verified) {
      onOpenExternalUrl(verified.href);
    }
  };

  const infoDescription = [
    m.assistantLocalBudgetDescription,
    m.assistantLocalHardware,
    ...(supportsBackgroundDownloads
      ? [m.assistantDownloadBackgroundNotice]
      : []),
    m.assistantLocalModeSwitch,
    m.assistantLocalHistoryNotice,
  ].join('\n\n');

  const resolvedErrorText =
    error !== null && error !== 'cancelled'
      ? resolveFailureMessage(error, locale)
      : actionError;

  return (
    <View
      testID="assistant-local-models-section"
      style={{ gap: theme.space['4'] }}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready'}
        emptyIcon="hardware-chip-outline"
        onRetry={onRetry ? () => runGuarded(() => onRetry()) : undefined}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantLocalTitle,
          errorTitle: m.assistantLocalUnavailable,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['4'] }}>
          <Section
            title={m.assistantModelSourceTitle}
            trailing={
              <IconButton
                testID="assistant-local-info-button"
                icon="information-circle-outline"
                accessibilityLabel={formatMessage(
                  m.assistantSettingInfo,
                  { setting: m.assistantLocalTitle },
                  locale
                )}
                onPress={() => setInfoVisible(true)}
              />
            }
          >
            <ListRow
              testID="assistant-model-source-remote"
              leadingIcon="cloud-outline"
              leadingTone={remoteSelected ? 'blue' : 'default'}
              title={m.assistantLocalRemote}
              subtitle={m.assistantLocalRemoteHint}
              selected={remoteSelected}
              divider
              trailing={
                remoteSelected ? (
                  <Ionicons
                    name="checkmark"
                    size={20}
                    color={theme.colors.primary}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                ) : null
              }
              disabled={
                !canManage ||
                !loaded ||
                busy ||
                remoteSelected ||
                actionLock.isLocked ||
                !onSelectModel
              }
              onPress={
                remoteSelected ? undefined : () => handleSelectModel(null)
              }
            />
            <ListRow
              testID="assistant-model-source-local"
              leadingIcon="hardware-chip-outline"
              leadingTone={selectedModelId !== null ? 'blue' : 'default'}
              title={m.assistantLocalHeaderReady}
              subtitle={localSubtitle}
              selected={selectedModelId !== null}
              trailing={
                selectedModelId !== null ? (
                  <Ionicons
                    name="checkmark"
                    size={20}
                    color={theme.colors.primary}
                    accessible={false}
                    importantForAccessibility="no"
                  />
                ) : null
              }
              disabled={
                !enabled ||
                selectedModelId !== null ||
                firstInstalled === null ||
                !onSelectModel
              }
              onPress={
                selectedModelId === null && firstInstalled !== null
                  ? () => handleSelectModel(firstInstalled.id)
                  : undefined
              }
            />
          </Section>

          <Text variant="small" tone="muted">
            {m.assistantLocalHelp}
          </Text>

          {visibleModels.length > 0 ||
          resolvedErrorText !== null ||
          (busy && activeModelId === null) ? (
            <Section title={m.assistantLocalTitle}>
              {visibleModels.map((model, index) => {
                const isInstalled = installedSet.has(model.id);
                const isSelected = selectedModelId === model.id;
                const isActive = busy && activeModelId === model.id;
                const isDownloading = operation === 'downloading';
                const isImporting = operation === 'importing';
                const canPrimaryAction = isInstalled
                  ? enabled && Boolean(onSelectModel)
                  : enabled &&
                    (model.requiresLicensedImport
                      ? Boolean(onImportModel)
                      : !offline && Boolean(onDownloadModel));

                return (
                  <AssistantLocalModelTile
                    key={model.id}
                    model={model}
                    locale={locale}
                    installed={isInstalled}
                    selected={isSelected}
                    primaryEnabled={canPrimaryAction}
                    controlsDisabled={actionLock.isLocked}
                    divider={index < visibleModels.length - 1}
                    activeProgress={
                      isActive
                        ? {
                            showPhase:
                              isDownloading && supportsBackgroundDownloads,
                            phase: downloadPhase,
                            receivedBytes,
                            totalBytes:
                              totalBytes > 0 ? totalBytes : model.bytes,
                            paused,
                            showPauseResume:
                              isDownloading && supportsBackgroundDownloads,
                            showCancel: isDownloading || isImporting,
                          }
                        : null
                    }
                    onOpenActions={() => setActionsModel(model)}
                    onPrimaryAction={() =>
                      isInstalled
                        ? handleSelectModel(model.id)
                        : handleInstallModel(model)
                    }
                    onPause={
                      onPauseDownload
                        ? () => runGuarded(() => onPauseDownload())
                        : undefined
                    }
                    onResume={
                      onResumeDownload
                        ? () => runGuarded(() => onResumeDownload())
                        : undefined
                    }
                    onCancel={
                      onCancelOperation
                        ? () => runGuarded(() => onCancelOperation())
                        : undefined
                    }
                  />
                );
              })}

              {busy && activeModelId === null ? (
                <View style={{ padding: theme.space['4'] }}>
                  <SkeletonRows count={2} loadingLabel={m.commonLoading} />
                </View>
              ) : null}

              {resolvedErrorText ? (
                <View style={{ padding: theme.space['3'] }}>
                  <Banner
                    testID="assistant-local-error-banner"
                    tone="error"
                    title={resolvedErrorText}
                    actionLabel={!loaded && onRetry ? m.commonRetry : undefined}
                    onAction={
                      !loaded && onRetry
                        ? () => runGuarded(() => onRetry())
                        : undefined
                    }
                  />
                </View>
              ) : null}
            </Section>
          ) : null}
        </View>
      </ScreenStateGate>

      <AssistantLocalModelsDialogs
        locale={locale}
        isNoPermission={isNoPermission}
        offline={offline}
        enabled={enabled}
        canRemove={canRemove}
        installedSet={installedSet}
        selectedModelId={selectedModelId}
        infoVisible={infoVisible}
        infoDescription={infoDescription}
        actionsModel={actionsModel}
        networkConfirmModel={networkConfirmModel}
        removeTarget={removeTarget}
        removeLoading={removeLock.isLocked}
        removeError={removeError}
        pendingLink={pendingLink}
        hasSelectHandler={Boolean(onSelectModel)}
        hasDownloadHandler={Boolean(onDownloadModel)}
        hasImportHandler={Boolean(onImportModel)}
        hasRemoveHandler={Boolean(onRemoveModel)}
        hasOpenUrlHandler={Boolean(onOpenExternalUrl)}
        onCloseInfo={() => setInfoVisible(false)}
        onCloseActions={() => setActionsModel(null)}
        onSelectFromActions={handleSelectModel}
        onInstallFromActions={handleInstallModel}
        onRequestRemove={handleRequestRemove}
        onRequestExternalLink={handleRequestExternalLink}
        onConfirmNetworkDownload={handleConfirmNetworkDownload}
        onCancelNetworkDownload={() => setNetworkConfirmModel(null)}
        onConfirmRemove={handleConfirmRemove}
        onCancelRemove={() => {
          if (!removeLock.isLocked) {
            setRemoveTarget(null);
            setRemoveError(null);
          }
        }}
        onConfirmExternalLink={handleConfirmExternalLink}
        onCancelExternalLink={() => setPendingLink(null)}
      />
    </View>
  );
}
