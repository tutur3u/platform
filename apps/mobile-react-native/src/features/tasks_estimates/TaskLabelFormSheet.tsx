import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  Button,
  Dialog,
  Sheet,
  Text,
  TextField,
  useHydratedDraft,
  useScopedSubmitLock,
  useTheme,
} from '../../ui';
import {
  normalizeTaskLabelColor,
  type TaskLabel,
  type TaskLabelDraft,
} from './types';

export interface TaskLabelFormSheetProps {
  visible: boolean;
  initialLabel?: TaskLabel | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it resets active form state. */
  scopeKey: string;
  canManage?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave?: (draft: TaskLabelDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
}

interface LabelDraftState {
  name: string;
  colorText: string;
}

const KNOWN_LABEL_KEYS = new Set(['id', 'name', 'color']);

function extractHiddenLabelFields(
  label?: TaskLabel | null
): Record<string, unknown> {
  if (!label) return {};
  const extra: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(label)) {
    if (!KNOWN_LABEL_KEYS.has(key) && value !== undefined) {
      extra[key] = value;
    }
  }
  return extra;
}

export function TaskLabelFormSheet({
  visible,
  initialLabel,
  locale = 'en',
  scopeKey,
  canManage = true,
  saving = false,
  onClose,
  onSave,
  onSaveError,
}: TaskLabelFormSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const presetColors = useMemo(
    () =>
      [
        theme.hues.blue.fill,
        theme.hues.green.fill,
        theme.hues.orange.fill,
        theme.hues.red.fill,
        theme.hues.purple.fill,
        theme.hues.pink.fill,
        theme.hues.teal.fill,
        theme.hues.yellow.fill,
      ]
        .map((c) => normalizeTaskLabelColor(c))
        .filter((c): c is string => c !== null),
    [theme.hues]
  );

  const defaultColor = presetColors[0] ?? theme.colors.primary;

  const sourceDraft = useMemo<LabelDraftState>(
    () => ({
      name: initialLabel?.name ?? '',
      colorText: normalizeTaskLabelColor(initialLabel?.color) ?? defaultColor,
    }),
    [defaultColor, initialLabel]
  );
  const identity = `${scopeKey}::${visible ? (initialLabel?.id ?? 'new') : 'closed'}`;

  const { values, isDirty, updateField } = useHydratedDraft<LabelDraftState>({
    source: sourceDraft,
    ready: visible,
    identity,
  });

  const [presetIndex, setPresetIndex] = useState(0);
  const [nameError, setNameError] = useState<string | null>(null);
  const [colorError, setColorError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  useEffect(() => {
    setNameError(null);
    setColorError(null);
    setPresetIndex(0);
    setSaveError(null);
    setConfirmDiscardOpen(false);
  }, [identity]);

  const { isLocked, run } = useScopedSubmitLock({
    scopeToken: identity,
    locked: saving,
    onError: (error) => {
      setSaveError(m.commonSomethingWentWrong);
      onSaveError?.(error);
    },
  });

  const requestClose = () => {
    if (isLocked) return;
    if (canManage && isDirty) setConfirmDiscardOpen(true);
    else onClose();
  };

  const normalizedColor = normalizeTaskLabelColor(values.colorText);
  const disabled = !canManage || isLocked;

  const handleSave = () => {
    if (!canManage) return;
    const trimmedName = values.name.trim();
    const validColor = normalizeTaskLabelColor(values.colorText);
    const nextNameError =
      trimmedName.length === 0 ? m.taskLabelsNameRequired : null;
    const nextColorError =
      validColor === null ? m.taskLabelsColorInvalid : null;

    setNameError(nextNameError);
    setColorError(nextColorError);
    if (nextNameError || nextColorError || !validColor || !onSave) return;

    const hiddenFields = extractHiddenLabelFields(initialLabel);
    setSaveError(null);
    run(async (isCurrent) => {
      await onSave({
        ...hiddenFields,
        id: initialLabel?.id,
        name: trimmedName,
        color: validColor,
      });
      if (isCurrent()) onClose();
    });
  };

  const handleRandomize = () => {
    if (disabled || presetColors.length === 0) return;
    const nextIdx = (presetIndex + 1) % presetColors.length;
    setPresetIndex(nextIdx);
    const nextColor = presetColors[nextIdx];
    if (nextColor) {
      updateField('colorText', nextColor);
      setColorError(null);
    }
  };

  const previewText =
    values.name.trim().length > 0 ? values.name.trim() : m.taskLabelsName;

  return (
    <Sheet
      visible={visible}
      dismissDisabled={isLocked}
      onClose={requestClose}
      title={initialLabel ? m.taskLabelsEdit : m.taskLabelsCreate}
      closeLabel={m.commonClose}
      testID="task-label-form-sheet"
      footer={
        canManage ? (
          <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
            <Button
              label={m.commonCancel}
              variant="outline"
              disabled={isLocked}
              onPress={requestClose}
              style={styles.flex}
            />
            <Button
              label={initialLabel ? m.timerSave : m.taskLabelsCreate}
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              style={styles.flex}
              testID="task-label-save"
            />
          </View>
        ) : undefined
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        {saveError ? (
          <Banner
            testID="task-label-save-error"
            tone="error"
            title={saveError}
          />
        ) : null}
        <TextField
          label={m.taskLabelsName}
          value={values.name}
          editable={!disabled}
          onChangeText={(next) => {
            updateField('name', next);
            if (nameError) setNameError(null);
          }}
          placeholder={m.taskLabelsName}
          errorText={nameError ?? undefined}
          testID="task-label-name-input"
        />

        <View style={[styles.colorRow, { gap: theme.space['2'] }]}>
          <View
            testID="task-label-color-swatch"
            style={[
              styles.swatch,
              {
                backgroundColor: normalizedColor ?? defaultColor,
                borderColor: theme.colors.borderStrong,
              },
            ]}
          />
          <View style={styles.flex}>
            <TextField
              label={m.calendarEventColor}
              value={values.colorText}
              editable={!disabled}
              onChangeText={(next) => {
                updateField('colorText', next);
                if (colorError) setColorError(null);
              }}
              placeholder={m.calendarEventColor}
              errorText={colorError ?? undefined}
              autoCapitalize="characters"
              autoCorrect={false}
              testID="task-label-color-input"
            />
          </View>
        </View>

        <View style={[styles.swatches, { gap: theme.space['1'] }]}>
          {presetColors.map((hex, index) => {
            const isSelected = normalizedColor === hex;
            return (
              <Pressable
                key={hex}
                disabled={disabled}
                accessibilityRole="radio"
                accessibilityLabel={`${m.financePickColor} ${hex}`}
                accessibilityState={{
                  checked: isSelected,
                  selected: isSelected,
                  disabled,
                }}
                onPress={() => {
                  updateField('colorText', hex);
                  setColorError(null);
                }}
                testID={`task-label-swatch-${index}`}
                style={[
                  styles.presetTouchTarget,
                  {
                    minWidth: theme.mobile.touchTarget,
                    minHeight: theme.mobile.touchTarget,
                  },
                ]}
              >
                <View
                  style={[
                    styles.presetDot,
                    {
                      backgroundColor: hex,
                      borderColor: isSelected
                        ? theme.colors.foreground
                        : theme.colors.border,
                    },
                  ]}
                />
              </Pressable>
            );
          })}
          {canManage ? (
            <Button
              label={m.financeRandomizeColor}
              variant="outline"
              size="sm"
              disabled={disabled}
              onPress={handleRandomize}
              testID="task-label-randomize"
            />
          ) : null}
        </View>

        <View style={{ gap: theme.space['1'] }}>
          <Text variant="small" tone="muted">
            {m.financePreview}
          </Text>
          {normalizedColor ? (
            <View
              testID="task-label-preview"
              style={[
                styles.previewPill,
                {
                  backgroundColor: `${normalizedColor}22`,
                  borderColor: normalizedColor,
                  borderRadius: theme.radius.full,
                  paddingHorizontal: theme.space['2'],
                  paddingVertical: theme.space['0.5'],
                  gap: theme.space['1.5'],
                },
              ]}
            >
              <View
                style={[
                  styles.previewDot,
                  { backgroundColor: normalizedColor },
                ]}
              />
              <Text variant="small" numberOfLines={1}>
                {previewText}
              </Text>
            </View>
          ) : (
            <Badge
              label={previewText}
              tone="neutral"
              calm
              testID="task-label-preview"
            />
          )}
        </View>
      </View>
      <Dialog
        visible={visible && confirmDiscardOpen}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="task-label-discard-dialog"
      />
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  colorRow: { flexDirection: 'row', alignItems: 'center' },
  swatch: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 1,
    marginTop: 18,
  },
  swatches: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
  },
  presetTouchTarget: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  presetDot: {
    width: 28,
    height: 28,
    borderRadius: 14,
    borderWidth: 2,
  },
  previewPill: {
    alignSelf: 'flex-start',
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  previewDot: {
    width: 8,
    height: 8,
    borderRadius: 4,
  },
});
