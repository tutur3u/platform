import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  IconButton,
  ScreenStateGate,
  Select,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
  type SelectOption,
} from '../../ui';
import { AssistantThemePreview } from './AssistantThemePreview';
import { useScopedActionLock } from './useScopedActionLock';
import {
  assistantBackgroundStyleLabel,
  assistantTextAccentLabel,
  assistantThemeLabel,
} from './assistantThemeColors';
import {
  ASSISTANT_APPEARANCE_ACCENT_ORDER,
  ASSISTANT_APPEARANCE_THEME_ORDER,
  ASSISTANT_BACKGROUND_STYLE_ORDER,
  DEFAULT_ASSISTANT_THEME_PREFERENCES,
  assistantThemePreferencesEqual,
  clampAssistantThemeIntensity,
  matchingAssistantThemePreset,
  normalizeAssistantThemePreferences,
  presetAssistantThemePreferences,
  type AssistantAppearanceAccentId,
  type AssistantAppearanceThemeId,
  type AssistantBackgroundStyle,
  type AssistantThemePreferences,
} from './partsTypes';

export interface AssistantThemeSheetProps {
  /** Account + workspace key; changing it resets transient state and ignores late answers. */
  scopeKey: string;
  /** Active conversation identifier; changing it resets disclosure/error state and fences late answers. */
  conversationId?: string | null;
  visible: boolean;
  onClose: () => void;
  status?: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  locale?: Locale;
  value:
    | Partial<Record<keyof AssistantThemePreferences, unknown>>
    | AssistantThemePreferences;
  saving?: boolean;
  storageFailed?: boolean;
  errorDescription?: string;
  onChangePreferences?: (
    next: AssistantThemePreferences
  ) => void | boolean | Promise<void | boolean>;
  onChangeEnd?: (current: AssistantThemePreferences) => void | Promise<void>;
  onRetry?: () => void | Promise<void>;
}

const INTENSITY_STEPS = [
  '0',
  '10',
  '20',
  '30',
  '40',
  '50',
  '60',
  '70',
  '80',
  '90',
  '100',
] as const;

export function AssistantThemeSheet({
  scopeKey,
  conversationId = null,
  visible,
  onClose,
  status = 'ready',
  canManage = false,
  locale = 'en',
  value,
  saving = false,
  storageFailed = false,
  errorDescription,
  onChangePreferences,
  onChangeEnd,
  onRetry,
}: AssistantThemeSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const normalizedProp = useMemo(
    () => normalizeAssistantThemePreferences(value),
    [value]
  );

  const [draft, setDraft] = useState<AssistantThemePreferences>(normalizedProp);
  const [advancedOpen, setAdvancedOpen] = useState(false);
  const [localSaving, setLocalSaving] = useState(false);
  const [localStorageFailed, setLocalStorageFailed] = useState(false);
  const [hasFailedSaveDraft, setHasFailedSaveDraft] = useState(false);

  const epochRef = useRef(0);
  const revisionRef = useRef(0);
  const normalizedRef = useRef(normalizedProp);
  normalizedRef.current = normalizedProp;
  const prevPropRef = useRef(normalizedProp);
  const retryLock = useScopedActionLock({ scopeKey, conversationId });

  useEffect(() => {
    epochRef.current += 1;
    revisionRef.current += 1;
    setAdvancedOpen(false);
    setLocalSaving(false);
    setLocalStorageFailed(false);
    setHasFailedSaveDraft(false);
    prevPropRef.current = normalizedRef.current;
    setDraft(normalizedRef.current);
  }, [scopeKey, conversationId]);

  useEffect(() => {
    if (assistantThemePreferencesEqual(prevPropRef.current, normalizedProp)) {
      return;
    }
    prevPropRef.current = normalizedProp;
    if (!hasFailedSaveDraft && !localSaving) {
      setDraft(normalizedProp);
    }
  }, [normalizedProp, hasFailedSaveDraft, localSaving]);

  const canEdit =
    !isNoPermission &&
    status !== 'loading' &&
    canManage &&
    Boolean(onChangePreferences);
  const isSaving = saving || localSaving;
  const isStorageFailed = storageFailed || localStorageFailed;

  const applyChange = (next: AssistantThemePreferences, flushEnd = false) => {
    if (!canEdit || !onChangePreferences) return;
    const normalizedNext = normalizeAssistantThemePreferences(next);
    const capturedEpoch = epochRef.current;
    const capturedRevision = ++revisionRef.current;
    setDraft(normalizedNext);
    setLocalStorageFailed(false);
    setHasFailedSaveDraft(false);
    setLocalSaving(true);

    Promise.resolve()
      .then(async () => {
        const result = await onChangePreferences(normalizedNext);
        if (result === false) {
          throw new Error('storage-failed');
        }
        if (flushEnd && onChangeEnd) {
          await onChangeEnd(normalizedNext);
        }
      })
      .then(
        () => {
          if (
            epochRef.current !== capturedEpoch ||
            revisionRef.current !== capturedRevision
          ) {
            return;
          }
          setLocalSaving(false);
          setLocalStorageFailed(false);
          setHasFailedSaveDraft(false);
        },
        () => {
          if (
            epochRef.current !== capturedEpoch ||
            revisionRef.current !== capturedRevision
          ) {
            return;
          }
          setLocalSaving(false);
          setLocalStorageFailed(true);
          setHasFailedSaveDraft(true);
        }
      );
  };

  const handleRetry = () => {
    if (isNoPermission) return;
    const capturedEpoch = epochRef.current;
    retryLock.run(async () => {
      if (hasFailedSaveDraft && onChangePreferences && canManage) {
        const capturedRevision = ++revisionRef.current;
        setLocalSaving(true);
        setLocalStorageFailed(false);
        try {
          const result = await onChangePreferences(draft);
          if (
            epochRef.current !== capturedEpoch ||
            revisionRef.current !== capturedRevision
          ) {
            return;
          }
          if (result === false) {
            setLocalStorageFailed(true);
            setHasFailedSaveDraft(true);
          } else {
            setHasFailedSaveDraft(false);
          }
        } catch {
          if (
            epochRef.current !== capturedEpoch ||
            revisionRef.current !== capturedRevision
          ) {
            return;
          }
          setLocalStorageFailed(true);
          setHasFailedSaveDraft(true);
        } finally {
          if (
            epochRef.current === capturedEpoch &&
            revisionRef.current === capturedRevision
          ) {
            setLocalSaving(false);
          }
        }
        return;
      }

      if (onRetry) {
        try {
          await onRetry();
          if (epochRef.current !== capturedEpoch) return;
          setLocalStorageFailed(false);
        } catch {
          if (epochRef.current !== capturedEpoch) return;
          setLocalStorageFailed(true);
        }
      }
    });
  };

  const themeOptions = useMemo<
    readonly SelectOption<AssistantAppearanceThemeId>[]
  >(
    () =>
      ASSISTANT_APPEARANCE_THEME_ORDER.map((id) => ({
        value: id,
        label: assistantThemeLabel(id, locale),
      })),
    [locale]
  );

  const accentOptions = useMemo<
    readonly SelectOption<AssistantAppearanceAccentId>[]
  >(
    () =>
      ASSISTANT_APPEARANCE_ACCENT_ORDER.map((id) => ({
        value: id,
        label: assistantTextAccentLabel(id, locale),
      })),
    [locale]
  );

  const backgroundStyleOptions = useMemo<
    readonly SelectOption<AssistantBackgroundStyle>[]
  >(
    () =>
      ASSISTANT_BACKGROUND_STYLE_ORDER.map((style) => ({
        value: style,
        label: assistantBackgroundStyleLabel(style, locale),
      })),
    [locale]
  );

  const intensityOptions = useMemo<readonly SelectOption<string>[]>(
    () =>
      INTENSITY_STEPS.map((step) => ({
        value: step,
        label: `${step}%`,
      })),
    []
  );

  const presetValue = matchingAssistantThemePreset(draft);
  const intensityPercent = String(
    Math.round(clampAssistantThemeIntensity(draft.intensity) * 100)
  );
  const canRetryAction = Boolean((hasFailedSaveDraft && canEdit) || onRetry);

  return (
    <Sheet
      testID="assistant-theme-sheet"
      visible={visible}
      onClose={onClose}
      title={m.assistantThemeTitle}
      closeLabel={m.commonClose}
      dismissDisabled={retryLock.isLocked}
      footer={
        !isNoPermission && canManage && onChangePreferences ? (
          <Button
            testID="assistant-theme-reset"
            label={m.assistantThemeReset}
            variant="ghost"
            disabled={!canEdit || isSaving}
            onPress={() => applyChange(DEFAULT_ASSISTANT_THEME_PREFERENCES)}
            fullWidth
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={false}
        hasSavedContent={status === 'ready'}
        onRetry={onRetry ? handleRetry : undefined}
        labels={{
          loading: m.assistantThemeLoading,
          emptyTitle: m.assistantThemeTitle,
          errorTitle: m.assistantThemeStorageError,
          errorDescription,
          retryLabel: m.assistantThemeRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['4'] }}>
          <Text variant="body-sm" tone="muted">
            {m.assistantThemeDeviceScope}
          </Text>

          {isSaving ? (
            <Text
              testID="assistant-theme-saving"
              variant="small"
              tone="muted"
              accessibilityLiveRegion="polite"
            >
              {m.assistantThemeSaving}
            </Text>
          ) : null}

          {isStorageFailed ? (
            <Banner
              testID="assistant-theme-storage-error"
              tone="error"
              title={m.assistantThemeStorageError}
              actionLabel={canRetryAction ? m.assistantThemeRetry : undefined}
              onAction={canRetryAction ? handleRetry : undefined}
            />
          ) : null}

          <AssistantThemePreview value={draft} locale={locale} />

          <Select<AssistantAppearanceThemeId>
            testID="assistant-theme-preset"
            label={m.assistantThemePreset}
            placeholder={m.assistantThemeCustom}
            closeLabel={m.commonClose}
            disabled={!canEdit}
            value={presetValue}
            options={themeOptions}
            onChange={(nextTheme) =>
              applyChange(presetAssistantThemePreferences(nextTheme))
            }
          />

          <View
            style={[
              styles.disclosureBox,
              {
                borderColor: theme.colors.border,
                borderRadius: theme.radius.lg,
                backgroundColor: theme.colors.surface,
              },
            ]}
          >
            <Pressable
              testID="assistant-theme-advanced"
              accessibilityRole="button"
              accessibilityLabel={m.assistantThemeAdvanced}
              accessibilityState={{ expanded: advancedOpen }}
              onPress={() => setAdvancedOpen((prev) => !prev)}
              style={({ pressed }) => [
                styles.disclosureHeader,
                {
                  minHeight: theme.mobile.touchTarget,
                  paddingHorizontal: theme.space['3'],
                  paddingVertical: theme.space['2'],
                  opacity: pressed ? 0.8 : 1,
                },
              ]}
            >
              <Text variant="ui">{m.assistantThemeAdvanced}</Text>
              <Ionicons
                name={advancedOpen ? 'chevron-up' : 'chevron-down'}
                size={18}
                color={theme.colors.mutedForeground}
                accessible={false}
                importantForAccessibility="no"
              />
            </Pressable>

            {advancedOpen ? (
              <View
                style={[
                  styles.disclosureBody,
                  {
                    borderTopColor: theme.colors.border,
                    padding: theme.space['3'],
                    gap: theme.space['3'],
                  },
                ]}
              >
                <Select<AssistantAppearanceThemeId>
                  testID="assistant-theme-messages"
                  label={m.assistantThemeMessages}
                  placeholder={m.assistantThemeSelectPlaceholder}
                  closeLabel={m.commonClose}
                  disabled={!canEdit}
                  value={draft.messageTheme}
                  options={themeOptions}
                  onChange={(messageTheme) =>
                    applyChange({ ...draft, messageTheme })
                  }
                />

                <Select<AssistantAppearanceAccentId>
                  testID="assistant-theme-text"
                  label={m.assistantThemeText}
                  placeholder={m.assistantThemeTextPlaceholder}
                  closeLabel={m.commonClose}
                  disabled={!canEdit}
                  value={draft.textAccent}
                  options={accentOptions}
                  onChange={(textAccent) =>
                    applyChange({ ...draft, textAccent })
                  }
                />

                <Select<AssistantAppearanceThemeId>
                  testID="assistant-theme-background"
                  label={m.assistantThemeBackground}
                  placeholder={m.assistantThemeSelectPlaceholder}
                  closeLabel={m.commonClose}
                  disabled={!canEdit}
                  value={draft.backgroundTheme}
                  options={themeOptions}
                  onChange={(backgroundTheme) =>
                    applyChange({ ...draft, backgroundTheme })
                  }
                />

                <Select<AssistantBackgroundStyle>
                  testID="assistant-theme-background-style"
                  label={m.assistantThemeBackgroundStyle}
                  placeholder={m.assistantThemeBackgroundStylePlaceholder}
                  closeLabel={m.commonClose}
                  disabled={!canEdit}
                  value={draft.backgroundStyle}
                  options={backgroundStyleOptions}
                  onChange={(backgroundStyle) =>
                    applyChange({ ...draft, backgroundStyle })
                  }
                />

                {draft.backgroundStyle !== 'solid' ? (
                  <View style={{ gap: theme.space['2'] }}>
                    <View
                      style={[styles.intensityRow, { gap: theme.space['2'] }]}
                    >
                      <IconButton
                        testID="assistant-theme-intensity-decrease"
                        icon="remove"
                        variant="surface"
                        accessibilityLabel={m.assistantThemeIntensityDecrease}
                        disabled={!canEdit || draft.intensity <= 0}
                        onPress={() =>
                          applyChange(
                            {
                              ...draft,
                              intensity: clampAssistantThemeIntensity(
                                draft.intensity - 0.1
                              ),
                            },
                            true
                          )
                        }
                      />
                      <View style={styles.flex}>
                        <Select<string>
                          testID="assistant-theme-intensity"
                          label={m.assistantThemeIntensity}
                          placeholder={m.assistantThemeIntensityPlaceholder}
                          closeLabel={m.commonClose}
                          disabled={!canEdit}
                          value={intensityPercent}
                          options={intensityOptions}
                          onChange={(step) =>
                            applyChange(
                              {
                                ...draft,
                                intensity: clampAssistantThemeIntensity(
                                  Number(step) / 100
                                ),
                              },
                              true
                            )
                          }
                        />
                      </View>
                      <IconButton
                        testID="assistant-theme-intensity-increase"
                        icon="add"
                        variant="surface"
                        accessibilityLabel={m.assistantThemeIntensityIncrease}
                        disabled={!canEdit || draft.intensity >= 1}
                        onPress={() =>
                          applyChange(
                            {
                              ...draft,
                              intensity: clampAssistantThemeIntensity(
                                draft.intensity + 0.1
                              ),
                            },
                            true
                          )
                        }
                      />
                    </View>
                  </View>
                ) : null}
              </View>
            ) : null}
          </View>
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  disclosureBox: {
    borderWidth: 1,
    overflow: 'hidden',
  },
  disclosureHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  disclosureBody: {
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  intensityRow: {
    flexDirection: 'row',
    alignItems: 'flex-end',
  },
});
