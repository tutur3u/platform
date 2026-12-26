import React, { useEffect, useRef, useState } from 'react';
import { BackHandler, ScrollView, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Card,
  Dialog,
  EmptyState,
  Screen,
  ScreenStateGate,
  Section,
  Switch,
  Text,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantMemoryDialogs } from './AssistantMemoryDialogs';
import { AssistantSoulSection } from './AssistantSoulSection';
import type {
  AssistantLocalModelItem,
  AssistantMemoryItem,
  AssistantMemorySaveResult,
  AssistantSoulRecord,
} from './settingsTypes';

export interface AssistantSettingsScreenProps {
  /** Account + workspace key; changing it clears unsaved drafts and open sheets. */
  scopeKey: string;
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  soul: AssistantSoulRecord | null;
  memoryEnabled: boolean;
  memoryProductDisabled?: boolean;
  memories: readonly AssistantMemoryItem[];
  keepLiveWhileBrowsing: boolean;
  localModels?: readonly AssistantLocalModelItem[];
  canManage?: boolean;
  onSaveSoul?: (payload: AssistantSoulRecord) => void | Promise<void>;
  onToggleMemoryEnabled?: (next: boolean) => void | Promise<void>;
  onSaveMemory?: (
    payload: AssistantMemoryItem
  ) =>
    | AssistantMemorySaveResult
    | void
    | Promise<AssistantMemorySaveResult | void>;
  onDeleteMemory?: (memoryId: string) => void | Promise<void>;
  onExportMemories?: () => void | Promise<void>;
  onToggleKeepLive?: (next: boolean) => void | Promise<void>;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const DEFAULT_SOUL: AssistantSoulRecord = {
  name: '',
  tone: 'balanced',
  verbosity: 'thorough',
  personality: '',
  boundaries: '',
};

export function AssistantSettingsScreen({
  scopeKey,
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  soul,
  memoryEnabled,
  memoryProductDisabled = false,
  memories,
  keepLiveWhileBrowsing,
  localModels = [],
  canManage = true,
  onSaveSoul,
  onToggleMemoryEnabled,
  onSaveMemory,
  onDeleteMemory,
  onExportMemories,
  onToggleKeepLive,
  onBack,
  onRetry,
  errorDescription,
}: AssistantSettingsScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const soulDraft = useHydratedDraft({
    source: soul ?? DEFAULT_SOUL,
    ready: soul !== null,
    identity: `${scopeKey}:soul`,
  });
  const soulLatestRef = useRef(soulDraft.values);
  soulLatestRef.current = soulDraft.values;

  const scopeRef = useRef(scopeKey);
  scopeRef.current = scopeKey;
  const soulLock = useSubmitLock();
  const memoryLock = useSubmitLock();

  const [nameError, setNameError] = useState<string | null>(null);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [editingMemory, setEditingMemory] =
    useState<AssistantMemoryItem | null>(null);
  const [memoryConflictLatest, setMemoryConflictLatest] = useState<
    string | null
  >(null);
  const [memoryAuditWarning, setMemoryAuditWarning] = useState(false);
  const [deletingMemory, setDeletingMemory] =
    useState<AssistantMemoryItem | null>(null);

  const memoryDraft = useHydratedDraft({
    source: { value: editingMemory?.value ?? '' },
    ready: editingMemory !== null,
    identity: `${scopeKey}:mem:${editingMemory?.id ?? 'closed'}`,
  });
  /** Runs one action; its answer counts only while the same scope is open. */
  const runScoped = (
    lock: typeof soulLock,
    action: (isCurrent: () => boolean) => unknown | Promise<unknown>
  ) => {
    const startedIn = scopeKey;
    const isCurrent = () => scopeRef.current === startedIn;
    lock.run(async () => {
      try {
        await action(isCurrent);
      } catch {
        if (isCurrent()) setSettingsError(m.commonSomethingWentWrong);
      }
    });
  };

  const [leaving, setLeaving] = useState<'screen' | 'memory' | null>(null);
  const soulChanged = canManage && soulDraft.isDirty;

  const requestBack = () => {
    if (soulChanged) setLeaving('screen');
    else onBack?.();
  };

  const requestCloseMemory = () => {
    if (memoryLock.isLocked) return;
    if (memoryDraft.isDirty) setLeaving('memory');
    else setEditingMemory(null);
  };

  useEffect(() => {
    if (!soulChanged) return undefined;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        setLeaving('screen');
        return true;
      }
    );
    return () => subscription.remove();
  }, [soulChanged]);

  const memoryLatestRef = useRef(memoryDraft.values);
  memoryLatestRef.current = memoryDraft.values;

  useEffect(() => {
    soulDraft.reset(soul ?? DEFAULT_SOUL);
    setNameError(null);
    setSettingsError(null);
    setEditingMemory(null);
    setMemoryConflictLatest(null);
    setMemoryAuditWarning(false);
    setDeletingMemory(null);
    setLeaving(null);
  }, [scopeKey]);

  const handleSaveSoul = () => {
    if (!canManage || !onSaveSoul) return;
    const submitted = soulLatestRef.current;
    const trimmedName = submitted.name.trim();
    if (trimmedName.length === 0) {
      setNameError(m.assistantPersonalityNameRequired);
      return;
    }
    setNameError(null);
    setSettingsError(null);
    runScoped(soulLock, async (isCurrent) => {
      await onSaveSoul({
        ...(soul ?? DEFAULT_SOUL),
        ...submitted,
        name: trimmedName,
        extraFields: soul?.extraFields ?? submitted.extraFields,
      });
      if (isCurrent() && soulLatestRef.current === submitted) {
        soulDraft.reset({ ...submitted, name: trimmedName });
      }
    });
  };

  const handleSaveMemory = () => {
    if (!canManage || !editingMemory || !onSaveMemory) return;
    const submitted = memoryLatestRef.current;
    const target = editingMemory;
    setSettingsError(null);
    runScoped(memoryLock, async (isCurrent) => {
      const result = await onSaveMemory({
        ...target,
        value: submitted.value,
        extraFields: target.extraFields,
      });
      if (!isCurrent()) return;
      if (result?.conflictLatestValue) {
        setMemoryConflictLatest(result.conflictLatestValue);
        return;
      }
      if (result?.auditWarning) {
        setMemoryAuditWarning(true);
        return;
      }
      if (memoryLatestRef.current === submitted) {
        setEditingMemory(null);
        setMemoryConflictLatest(null);
        setMemoryAuditWarning(false);
      }
    });
  };

  const hasSavedContent =
    soul !== null || memories.length > 0 || localModels.length > 0;

  return (
    <Screen
      title={m.assistantSettingsTitle}
      onBack={onBack ? requestBack : undefined}
      backLabel={m.navBack}
      avoidKeyboard
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={hasSavedContent}
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantMemoryEmpty,
          errorTitle: m.assistantSettingsRefreshFailed,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {settingsError ? <Banner title={settingsError} tone="error" /> : null}

          <AssistantSoulSection
            locale={locale}
            values={soulDraft.values}
            nameError={nameError}
            canManage={canManage}
            saving={soulLock.isLocked}
            canSave={Boolean(onSaveSoul)}
            onUpdateField={soulDraft.updateField}
            onClearNameError={() => setNameError(null)}
            onSave={handleSaveSoul}
          />

          <Section
            title={m.assistantMemoryTitle}
            description={
              memoryProductDisabled
                ? m.assistantMemoryProductDisabled
                : m.assistantMemoryWorkspaceScope
            }
          >
            <View style={{ gap: theme.space['3'] }}>
              <Switch
                testID="assistant-memory-toggle"
                label={m.assistantMemoryCollection}
                disabled={!canManage || !onToggleMemoryEnabled}
                value={memoryEnabled}
                onValueChange={(next) => {
                  if (onToggleMemoryEnabled) {
                    runScoped(memoryLock, () => onToggleMemoryEnabled(next));
                  }
                }}
              />
              {memories.length === 0 ? (
                <EmptyState
                  icon="bookmark-outline"
                  title={m.assistantMemoryEmpty}
                />
              ) : (
                memories.map((item) => (
                  <Card key={item.id} testID={`assistant-memory-${item.id}`}>
                    <View style={{ gap: theme.space['2'] }}>
                      <Text variant="body">{item.value}</Text>
                      {canManage ? (
                        <View
                          style={{
                            flexDirection: 'row',
                            gap: theme.space['2'],
                          }}
                        >
                          {onSaveMemory ? (
                            <Button
                              testID={`assistant-memory-edit-${item.id}`}
                              label={m.assistantMemoryEditTitle}
                              size="sm"
                              variant="outline"
                              onPress={() => {
                                setMemoryConflictLatest(null);
                                setMemoryAuditWarning(false);
                                memoryDraft.reset({ value: item.value });
                                setEditingMemory(item);
                              }}
                            />
                          ) : null}
                          {onDeleteMemory ? (
                            <Button
                              testID={`assistant-memory-delete-${item.id}`}
                              label={m.commonDelete}
                              size="sm"
                              variant="destructive"
                              onPress={() => setDeletingMemory(item)}
                            />
                          ) : null}
                        </View>
                      ) : null}
                    </View>
                  </Card>
                ))
              )}
              {onExportMemories ? (
                <Button
                  testID="assistant-memory-export"
                  label={m.assistantMemoryExport}
                  variant="outline"
                  onPress={() => runScoped(memoryLock, onExportMemories)}
                  fullWidth
                />
              ) : null}
            </View>
          </Section>

          <Section title={m.miraLiveTitle}>
            <Switch
              testID="assistant-keep-live-switch"
              label={m.assistantKeepLiveBrowsingTitle}
              description={m.assistantKeepLiveBrowsingDescription}
              disabled={!onToggleKeepLive}
              value={keepLiveWhileBrowsing}
              onValueChange={(next) => onToggleKeepLive?.(next)}
            />
          </Section>

          {localModels.length > 0 ? (
            <Section title={m.assistantLocalTitle}>
              <View style={{ gap: theme.space['2'] }}>
                {localModels.map((model) => (
                  <Card key={model.id} testID={`assistant-local-${model.id}`}>
                    <View
                      style={{
                        flexDirection: 'row',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                      }}
                    >
                      <View>
                        <Text variant="ui-sm">{model.name}</Text>
                        <Text variant="small" tone="muted">
                          {model.sizeLabel}
                        </Text>
                      </View>
                      <Badge
                        label={
                          model.selected
                            ? m.assistantLocalSelected
                            : model.installed
                              ? m.assistantLocalVerified
                              : m.assistantLocalNotDownloaded
                        }
                        tone={
                          model.selected
                            ? 'primary'
                            : model.installed
                              ? 'green'
                              : 'neutral'
                        }
                      />
                    </View>
                  </Card>
                ))}
              </View>
            </Section>
          ) : null}
        </ScrollView>
      </ScreenStateGate>

      <AssistantMemoryDialogs
        locale={locale}
        editingMemory={editingMemory}
        memoryValue={memoryDraft.values.value}
        conflictLatest={memoryConflictLatest}
        auditWarning={memoryAuditWarning}
        deletingMemory={deletingMemory}
        busy={memoryLock.isLocked}
        onChangeMemoryValue={(next) => memoryDraft.updateField('value', next)}
        onSaveMemory={handleSaveMemory}
        onCloseEditor={requestCloseMemory}
        onConfirmDelete={() => {
          if (!deletingMemory || !onDeleteMemory) return;
          const id = deletingMemory.id;
          runScoped(memoryLock, async (isCurrent) => {
            await onDeleteMemory(id);
            if (isCurrent()) setDeletingMemory(null);
          });
        }}
        onCancelDelete={() => {
          if (!memoryLock.isLocked) setDeletingMemory(null);
        }}
      />

      <Dialog
        testID="assistant-settings-discard"
        visible={leaving !== null}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setLeaving(null)}
        onConfirm={() => {
          const target = leaving;
          setLeaving(null);
          if (target === 'memory') setEditingMemory(null);
          else onBack?.();
        }}
      />
    </Screen>
  );
}
