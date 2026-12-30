import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Card,
  Dialog,
  Select,
  Sheet,
  Switch,
  Text,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  estimationMethodDescription,
  estimationMethodLabel,
  type EstimationMethodChoice,
  type TaskEstimateBoard,
  type TaskEstimateUpdateDraft,
} from './types';

export interface TaskEstimateFormSheetProps {
  board: TaskEstimateBoard | null;
  locale?: Locale;
  /** Account and workspace scope key; changing it resets active form state and ignores late answers. */
  scopeKey: string;
  canManage?: boolean;
  saving?: boolean;
  onClose: () => void;
  onSave?: (draft: TaskEstimateUpdateDraft) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
}

interface EstimateDraftState {
  method: EstimationMethodChoice;
  extended: boolean;
  allowZero: boolean;
  countUnestimated: boolean;
}

const METHODS: readonly EstimationMethodChoice[] = [
  'none',
  'fibonacci',
  'linear',
  'exponential',
  't-shirt',
];

function extractSafeErrorMessage(error: unknown, fallback: string): string {
  const raw =
    error instanceof Error
      ? error.message
      : typeof error === 'object' &&
          error !== null &&
          'message' in error &&
          typeof (error as { message?: unknown }).message === 'string'
        ? (error as { message: string }).message
        : null;
  if (!raw) return fallback;
  const cleaned = raw.replace(/[\r\n\t]+/g, ' ').trim();
  if (cleaned.length === 0 || cleaned.length > 240) return fallback;
  return cleaned;
}

function buildSourceEstimate(
  board: TaskEstimateBoard | null
): EstimateDraftState {
  return {
    method: board?.estimationType ?? 'none',
    extended: board?.extendedEstimation ?? false,
    allowZero: board?.allowZeroEstimates ?? true,
    countUnestimated: board?.countUnestimatedIssues ?? false,
  };
}

function estimateDraftsEqual(
  a: EstimateDraftState,
  b: EstimateDraftState
): boolean {
  return (
    a.method === b.method &&
    a.extended === b.extended &&
    a.allowZero === b.allowZero &&
    a.countUnestimated === b.countUnestimated
  );
}

export function TaskEstimateFormSheet({
  board,
  locale = 'en',
  scopeKey,
  canManage = true,
  saving = false,
  onClose,
  onSave,
  onSaveError,
}: TaskEstimateFormSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const boardId = board?.id ?? null;
  const sourceDraft = useMemo(() => buildSourceEstimate(board), [board]);
  const identity = `${scopeKey}::${boardId ?? 'closed'}`;

  const { values, isDirty, setValues, updateField, reset } =
    useHydratedDraft<EstimateDraftState>({
      source: sourceDraft,
      ready: board !== null,
      identity,
      isEqual: estimateDraftsEqual,
    });

  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const latestValuesRef = useRef(values);
  latestValuesRef.current = values;

  useEffect(() => {
    epochRef.current += 1;
    setSaveError(null);
    setConfirmDiscardOpen(false);
    if (boardId === null) {
      reset(buildSourceEstimate(null));
    }
  }, [scopeKey, boardId, reset]);

  useEffect(() => {
    if (!canManage) {
      setSaveError(null);
      setConfirmDiscardOpen(false);
    }
  }, [canManage]);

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
      setSaveError(extractSafeErrorMessage(error, m.commonSomethingWentWrong));
      onSaveError?.(error);
    },
  });

  const handleRequestClose = useCallback(() => {
    if (isLocked) return;
    if (canManage && isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    setSaveError(null);
    onClose();
  }, [canManage, isDirty, isLocked, onClose]);

  useEffect(() => {
    if (board === null || confirmDiscardOpen) return;
    const subscription = BackHandler.addEventListener(
      'hardwareBackPress',
      () => {
        handleRequestClose();
        return true;
      }
    );
    return () => subscription.remove();
  }, [board, confirmDiscardOpen, handleRequestClose]);

  const methodOptions = useMemo<
    readonly SelectOption<EstimationMethodChoice>[]
  >(
    () =>
      METHODS.map((value) => ({
        value,
        label: estimationMethodLabel(locale, value),
        description: estimationMethodDescription(locale, value, {
          isExtended: false,
          allowZeroEstimates: values.allowZero,
        }),
      })),
    [locale, values.allowZero]
  );

  const boardName = board?.name?.trim() || m.taskEstimatesUnnamedBoard;
  const methodLabel = estimationMethodLabel(locale, values.method);
  const standardDesc = estimationMethodDescription(locale, values.method, {
    isExtended: false,
    allowZeroEstimates: values.allowZero,
  });
  const extendedDesc = estimationMethodDescription(locale, values.method, {
    isExtended: true,
    allowZeroEstimates: values.allowZero,
  });
  const currentDesc = estimationMethodDescription(locale, values.method, {
    isExtended: values.extended,
    allowZeroEstimates: values.allowZero,
  });

  const disabled = !canManage || isLocked;

  const handleMethodChange = (next: EstimationMethodChoice) => {
    setSaveError(null);
    setValues((prev) => ({
      ...prev,
      method: next,
      extended: next === 'none' ? false : prev.extended,
    }));
  };

  const handleSave = () => {
    if (!canManage || !board || !onSave) return;
    const submitted = latestValuesRef.current;
    const targetBoardId = board.id;
    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    setSaveError(null);
    run(async () => {
      await onSave({
        boardId: targetBoardId,
        estimationType: submitted.method === 'none' ? null : submitted.method,
        extendedEstimation:
          submitted.method === 'none' ? false : submitted.extended,
        allowZeroEstimates: submitted.allowZero,
        countUnestimatedIssues: submitted.countUnestimated,
      });
      if (epoch !== epochRef.current) return;
      if (estimateDraftsEqual(latestValuesRef.current, submitted)) {
        reset(submitted);
        onClose();
      }
    });
  };

  return (
    <>
      <Sheet
        visible={board !== null}
        dismissDisabled={isLocked}
        onClose={handleRequestClose}
        title={formatMessage(m.taskEstimatesDialogTitle, { boardName }, locale)}
        closeLabel={m.commonClose}
        testID="estimate-form-sheet"
        footer={
          canManage ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              <Button
                label={m.commonCancel}
                variant="outline"
                disabled={isLocked}
                onPress={handleRequestClose}
                style={styles.flex}
              />
              <Button
                label={m.taskEstimatesDialogSave}
                loading={isLocked}
                disabled={isLocked}
                onPress={handleSave}
                style={styles.flex}
                testID="estimate-form-save"
              />
            </View>
          ) : undefined
        }
      >
        <View style={{ gap: theme.space['3'] }}>
          {saveError ? (
            <Banner
              testID="estimate-form-save-error"
              tone="error"
              title={saveError}
            />
          ) : null}

          <Select<EstimationMethodChoice>
            label={m.taskEstimatesDialogEstimationMethod}
            value={values.method}
            options={methodOptions}
            placeholder={m.taskEstimatesDialogEstimationMethod}
            closeLabel={m.commonClose}
            disabled={disabled}
            onChange={handleMethodChange}
            testID="estimate-form-method"
          />

          {values.method !== 'none' ? (
            <View
              style={{ gap: theme.space['3'] }}
              testID="estimate-form-options"
            >
              <Text variant="label" tone="muted">
                {formatMessage(
                  m.taskEstimatesDialogRangeTitle,
                  { label: methodLabel },
                  locale
                )}
              </Text>

              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={`${m.taskEstimatesRangeStandard}, ${standardDesc}`}
                accessibilityState={{
                  checked: !values.extended,
                  selected: !values.extended,
                  disabled,
                }}
                disabled={disabled}
                onPress={() => {
                  setSaveError(null);
                  updateField('extended', false);
                }}
                testID="estimate-range-standard"
                style={[
                  styles.rangeCard,
                  {
                    minHeight: theme.mobile.touchTarget,
                    padding: theme.space['3'],
                    borderRadius: theme.radius.lg,
                    borderColor: !values.extended
                      ? theme.colors.primary
                      : theme.colors.border,
                    backgroundColor: !values.extended
                      ? theme.colors.accent
                      : theme.colors.surface,
                  },
                ]}
              >
                <Text variant="ui">{m.taskEstimatesRangeStandard}</Text>
                <Text variant="body-sm" tone="muted">
                  {standardDesc}
                </Text>
              </Pressable>

              <Pressable
                accessibilityRole="radio"
                accessibilityLabel={`${m.taskEstimatesRangeExtended}, ${extendedDesc}`}
                accessibilityState={{
                  checked: values.extended,
                  selected: values.extended,
                  disabled,
                }}
                disabled={disabled}
                onPress={() => {
                  setSaveError(null);
                  updateField('extended', true);
                }}
                testID="estimate-range-extended"
                style={[
                  styles.rangeCard,
                  {
                    minHeight: theme.mobile.touchTarget,
                    padding: theme.space['3'],
                    borderRadius: theme.radius.lg,
                    borderColor: values.extended
                      ? theme.colors.primary
                      : theme.colors.border,
                    backgroundColor: values.extended
                      ? theme.colors.accent
                      : theme.colors.surface,
                  },
                ]}
              >
                <Text variant="ui">{m.taskEstimatesRangeExtended}</Text>
                <Text variant="body-sm" tone="muted">
                  {extendedDesc}
                </Text>
              </Pressable>

              <Text variant="label" tone="muted">
                {m.taskEstimatesDialogEstimationOptions}
              </Text>
              <Card>
                <View style={{ gap: theme.space['3'] }}>
                  <Switch
                    label={m.taskEstimatesAllowZeroEstimates}
                    description={m.taskEstimatesAllowZeroEstimatesDescription}
                    value={values.allowZero}
                    disabled={disabled}
                    onValueChange={(next) => {
                      setSaveError(null);
                      updateField('allowZero', next);
                    }}
                    testID="estimate-allow-zero"
                  />
                  <Switch
                    label={m.taskEstimatesCountUnestimatedIssues}
                    description={
                      m.taskEstimatesCountUnestimatedIssuesDescription
                    }
                    value={values.countUnestimated}
                    disabled={disabled}
                    onValueChange={(next) => {
                      setSaveError(null);
                      updateField('countUnestimated', next);
                    }}
                    testID="estimate-count-unestimated"
                  />
                </View>
              </Card>

              <Card testID="estimate-selected-preview">
                <View style={{ gap: theme.space['1'] }}>
                  <Text variant="ui-sm">
                    {m.taskEstimatesDialogSelectedConfiguration}
                  </Text>
                  <Text variant="body-sm" tone="muted">
                    {currentDesc}
                  </Text>
                </View>
              </Card>
            </View>
          ) : null}
        </View>
      </Sheet>

      <Dialog
        visible={board !== null && confirmDiscardOpen && canManage}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          setSaveError(null);
          reset(sourceDraft);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="estimate-form-discard-dialog"
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  rangeCard: { borderWidth: 1, gap: 4 },
});
