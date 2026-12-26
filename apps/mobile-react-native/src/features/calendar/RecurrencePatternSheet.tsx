import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BackHandler, Pressable, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  CALENDAR_RECURRENCE_WEEKDAYS,
  type CalendarDay,
  type CalendarRecurrenceEndType,
  type CalendarRecurrenceFrequency,
  type MonthDayOverflow,
  type WallDateTime,
} from '../../logic/calendar/types';
import { formatDateKey } from '../../logic/shared/zonedTime';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  ScreenStateGate,
  Select,
  Sheet,
  Text,
  TextField,
  useHydratedDraft,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import type { CalendarRecurrencePattern } from './partsTypes';
import {
  isRecurrencePatternValidFor,
  recurrencePatternUsesWeekdays,
} from './recurrencePattern';
import {
  buildRecurrenceSheetOptions,
  draftToPattern,
  parseUntilDateKey,
  patternToDraft,
  RECURRENCE_WEEKDAY_LABELS,
  recurrenceDraftsEqual,
  type RecurrencePatternDraft,
} from './recurrenceSheetOptions';

export interface RecurrencePatternSheetProps {
  scopeKey: string;
  eventId: string;
  visible: boolean;
  start: WallDateTime;
  initial: CalendarRecurrencePattern;
  allowNone?: boolean;
  locale?: Locale;
  status?: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  saving?: boolean;
  errorMessage?: string | null;
  errorDescription?: string;
  untilDateLabel?: string | null;
  onPickUntilDate?: (
    current: CalendarDay
  ) => Promise<CalendarDay | null> | void;
  onConfirm: (
    pattern: CalendarRecurrencePattern | null
  ) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
}

export function RecurrencePatternSheet({
  scopeKey,
  eventId,
  visible,
  start,
  initial,
  allowNone = true,
  locale = 'en',
  status = 'ready',
  offline = false,
  canManage = true,
  saving = false,
  errorMessage = null,
  errorDescription,
  untilDateLabel = null,
  onPickUntilDate,
  onConfirm,
  onClose,
  onRetry,
}: RecurrencePatternSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';
  const editable = !isNoPermission && canManage;

  const openCycleRef = useRef(0);
  const wasVisibleForCycleRef = useRef(visible);
  if (visible && !wasVisibleForCycleRef.current) {
    openCycleRef.current += 1;
  }
  wasVisibleForCycleRef.current = visible;

  const identity = `${scopeKey}:${eventId}`;
  const draftIdentity = `${identity}:open-${openCycleRef.current}`;

  const sourceDraft = useMemo(() => patternToDraft(initial), [initial]);
  const draft = useHydratedDraft<RecurrencePatternDraft>({
    source: sourceDraft,
    ready: visible && status === 'ready',
    identity: draftIdentity,
    isEqual: recurrenceDraftsEqual,
  });

  const [invalid, setInvalid] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const scopeGenRef = useRef(0);
  const activeSubmitGenRef = useRef(-1);
  const prevVisibleRef = useRef(visible);
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    scopeGenRef.current += 1;
    setInvalid(false);
    setSaveError(null);
    setConfirmDiscard(false);
    draft.reset(sourceDraft);
    // Reset local sheet state whenever account/workspace or event changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [identity]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Close open sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  useEffect(() => {
    const opened = visible && !prevVisibleRef.current;
    prevVisibleRef.current = visible;
    if (opened) {
      setInvalid(false);
      setSaveError(null);
      setConfirmDiscard(false);
    } else if (!visible) {
      setConfirmDiscard(false);
    }
  }, [visible]);

  const submitLock = useSubmitLock({
    locked: saving,
    onError: () => {
      if (activeSubmitGenRef.current !== scopeGenRef.current) return;
      setSaveError(
        offline ? m.calendarRecurrenceOffline : m.calendarRecurrenceFailed
      );
    },
  });

  const attemptCloseRef = useRef<() => void>(() => {});
  attemptCloseRef.current = () => {
    if (submitLock.isLocked) return;
    if (visible && editable && draft.isDirty) {
      setConfirmDiscard(true);
      return;
    }
    onClose();
  };

  useEffect(() => {
    if (!visible) return;
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      attemptCloseRef.current();
      return true;
    });
    return () => sub.remove();
  }, [visible]);

  const v = draft.values;
  const isMonthlyOrYearly =
    v.frequency === 'monthly' || v.frequency === 'yearly';
  const candidatePattern = useMemo(
    () => draftToPattern(v, initial.weekStartsOn),
    [v, initial.weekStartsOn]
  );
  const usesWeekdays = recurrencePatternUsesWeekdays(candidatePattern);
  const options = useMemo(() => buildRecurrenceSheetOptions(locale), [locale]);

  const handleDone = () => {
    if (!editable || submitLock.isLocked) return;
    setSaveError(null);
    if (!isRecurrencePatternValidFor(candidatePattern, start)) {
      setInvalid(true);
      return;
    }
    setInvalid(false);
    const generation = scopeGenRef.current;
    activeSubmitGenRef.current = generation;
    submitLock.run(async () => {
      await onConfirm(candidatePattern);
      if (scopeGenRef.current !== generation) return;
    });
  };

  const handleSelectNone = () => {
    if (!editable || !allowNone || submitLock.isLocked) return;
    setInvalid(false);
    setSaveError(null);
    const generation = scopeGenRef.current;
    activeSubmitGenRef.current = generation;
    submitLock.run(async () => {
      await onConfirm(null);
      if (scopeGenRef.current !== generation) return;
    });
  };

  const handlePickUntil = () => {
    if (!editable || !onPickUntilDate || submitLock.isLocked) return;
    const currentUntil = parseUntilDateKey(v.untilKey) ?? start;
    const generation = scopeGenRef.current;
    const result = onPickUntilDate({
      year: currentUntil.year,
      month: currentUntil.month,
      day: currentUntil.day,
    });
    if (result && typeof result.then === 'function') {
      result
        .then((picked) => {
          if (scopeGenRef.current !== generation || !picked) return;
          setInvalid(false);
          draft.updateField('untilKey', formatDateKey(picked));
        })
        .catch(() => {
          if (scopeGenRef.current !== generation) return;
          setSaveError(
            offline ? m.calendarRecurrenceOffline : m.calendarRecurrenceFailed
          );
        });
    }
  };

  const activeError = invalid
    ? m.calendarRecurrenceInvalid
    : (saveError ?? errorMessage);
  const fieldDisabled = !editable || submitLock.isLocked;

  return (
    <>
      <Sheet
        testID="recurrence-pattern-sheet"
        visible={visible}
        onClose={() => attemptCloseRef.current()}
        title={m.calendarRecurrenceRepeat}
        closeLabel={m.commonClose}
        dismissDisabled={submitLock.isLocked}
        footer={
          editable && status === 'ready' ? (
            <View style={[styles.footerRow, { gap: theme.space['2'] }]}>
              {allowNone ? (
                <Button
                  testID="recurrence-none-button"
                  label={m.calendarRecurrenceNone}
                  variant="ghost"
                  disabled={submitLock.isLocked}
                  onPress={handleSelectNone}
                  style={styles.flex}
                />
              ) : null}
              <Button
                testID="recurrence-done-button"
                label={
                  submitLock.isLocked
                    ? m.calendarRecurrenceSaving
                    : m.commonDone
                }
                variant="primary"
                loading={submitLock.isLocked}
                disabled={submitLock.isLocked}
                onPress={handleDone}
                style={styles.flex}
              />
            </View>
          ) : undefined
        }
      >
        <ScreenStateGate
          status={status}
          offline={offline}
          hasSavedContent={status === 'ready'}
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.calendarRecurrenceUnavailable,
            errorTitle: m.calendarRecurrenceFailed,
            errorDescription: errorDescription ?? m.homeSectionLoadFailed,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.calendarRecurrenceOffline,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.calendarRecurrenceDenied,
          }}
        >
          <View style={{ gap: theme.space['3'] }}>
            {activeError ? (
              <Banner
                testID="recurrence-pattern-error"
                tone="error"
                title={activeError}
              />
            ) : null}

            <Select<CalendarRecurrenceFrequency>
              testID="recurrence-frequency-select"
              label={m.calendarRecurrenceRepeat}
              value={v.frequency}
              options={options.frequencyOptions}
              placeholder={m.placeholderSelectRecurrence}
              closeLabel={m.commonClose}
              disabled={fieldDisabled}
              onChange={(frequency) => {
                setInvalid(false);
                draft.updateField('frequency', frequency);
              }}
            />

            <TextField
              testID="recurrence-interval-input"
              label={m.calendarRecurrenceInterval}
              value={v.intervalText}
              placeholder="1"
              keyboardType="number-pad"
              maxLength={5}
              editable={!fieldDisabled}
              onChangeText={(text) => {
                setInvalid(false);
                draft.updateField('intervalText', text.replace(/[^0-9]/g, ''));
              }}
            />

            {isMonthlyOrYearly ? (
              <>
                <Select<'day' | 'weekday'>
                  testID="recurrence-month-pattern-select"
                  label={m.calendarRecurrenceMonthPattern}
                  value={v.byWeekday}
                  options={options.monthPatternOptions}
                  placeholder={m.calendarRecurrenceMonthPatternPlaceholder}
                  closeLabel={m.commonClose}
                  disabled={fieldDisabled}
                  onChange={(byWeekday) => {
                    setInvalid(false);
                    draft.updateField('byWeekday', byWeekday);
                  }}
                />
                {v.byWeekday === 'weekday' ? (
                  <Select<string>
                    testID="recurrence-week-index-select"
                    label={m.calendarRecurrenceWeekIndex}
                    value={v.weekIndex}
                    options={options.weekIndexOptions}
                    placeholder={m.calendarRecurrenceWeekIndexPlaceholder}
                    closeLabel={m.commonClose}
                    disabled={fieldDisabled}
                    onChange={(weekIndex) => {
                      setInvalid(false);
                      draft.updateField('weekIndex', weekIndex);
                    }}
                  />
                ) : (
                  <>
                    <TextField
                      testID="recurrence-month-day-input"
                      label={m.calendarRecurrenceMonthDayPattern}
                      value={v.monthDayText}
                      placeholder={String(start.day)}
                      keyboardType="number-pad"
                      maxLength={2}
                      editable={!fieldDisabled}
                      onChangeText={(text) => {
                        setInvalid(false);
                        draft.updateField(
                          'monthDayText',
                          text.replace(/[^0-9]/g, '')
                        );
                      }}
                    />
                    <Select<MonthDayOverflow>
                      testID="recurrence-overflow-select"
                      label={m.calendarRecurrenceMonthDayOverflow}
                      value={v.monthDayOverflow}
                      options={options.overflowOptions}
                      placeholder={
                        m.calendarRecurrenceMonthDayOverflowPlaceholder
                      }
                      closeLabel={m.commonClose}
                      disabled={fieldDisabled}
                      onChange={(overflow) => {
                        setInvalid(false);
                        draft.updateField('monthDayOverflow', overflow);
                      }}
                    />
                  </>
                )}
              </>
            ) : null}

            {v.frequency === 'yearly' ? (
              <Select<string>
                testID="recurrence-month-select"
                label={m.calendarRecurrenceMonth}
                value={v.month}
                options={options.monthOptions}
                placeholder={m.calendarRecurrenceMonthPlaceholder}
                closeLabel={m.commonClose}
                disabled={fieldDisabled}
                onChange={(month) => {
                  setInvalid(false);
                  draft.updateField('month', month);
                }}
              />
            ) : null}

            {usesWeekdays ? (
              <View style={{ gap: theme.space['2'] }}>
                <Text variant="ui-sm">{m.calendarRecurrenceWeekdays}</Text>
                <View style={[styles.chipWrap, { gap: theme.space['2'] }]}>
                  {CALENDAR_RECURRENCE_WEEKDAYS.map((day) => {
                    const selected = v.weekdays.includes(day);
                    const label = RECURRENCE_WEEKDAY_LABELS[locale][day];
                    return (
                      <Pressable
                        key={day}
                        testID={`recurrence-weekday-${day}`}
                        disabled={fieldDisabled}
                        accessibilityRole="checkbox"
                        accessibilityLabel={label}
                        accessibilityState={{
                          checked: selected,
                          disabled: fieldDisabled,
                        }}
                        onPress={() => {
                          setInvalid(false);
                          const next = selected
                            ? v.weekdays.filter((d) => d !== day)
                            : [...v.weekdays, day];
                          draft.updateField('weekdays', next);
                        }}
                        style={[
                          styles.chip,
                          {
                            minWidth: theme.mobile.touchTarget,
                            minHeight: theme.mobile.touchTarget,
                            borderRadius: theme.radius.control,
                            paddingHorizontal: theme.space['3'],
                            backgroundColor: selected
                              ? theme.colors.primary
                              : theme.colors.surface,
                            borderColor: selected
                              ? theme.colors.primary
                              : theme.colors.borderStrong,
                            opacity: fieldDisabled ? 0.45 : 1,
                          },
                        ]}
                      >
                        <Text
                          variant="ui-sm"
                          tone={selected ? 'onPrimary' : 'default'}
                        >
                          {label}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
                {isMonthlyOrYearly && v.byWeekday === 'weekday' ? (
                  <Text variant="body-sm" tone="muted">
                    {m.calendarRecurrenceRelativeWeekdayHelp}
                  </Text>
                ) : null}
              </View>
            ) : null}

            <Select<CalendarRecurrenceEndType>
              testID="recurrence-ending-select"
              label={m.calendarRecurrenceEnding}
              value={v.endType}
              options={options.endingOptions}
              placeholder={m.calendarRecurrenceEndingPlaceholder}
              closeLabel={m.commonClose}
              disabled={fieldDisabled}
              onChange={(endType) => {
                setInvalid(false);
                draft.updateField('endType', endType);
              }}
            />

            {v.endType === 'count' ? (
              <TextField
                testID="recurrence-count-input"
                label={m.calendarRecurrenceEndCount}
                value={v.countText}
                placeholder="10"
                keyboardType="number-pad"
                maxLength={5}
                editable={!fieldDisabled}
                onChangeText={(text) => {
                  setInvalid(false);
                  draft.updateField('countText', text.replace(/[^0-9]/g, ''));
                }}
              />
            ) : null}

            {v.endType === 'until' ? (
              <DateField
                testID="recurrence-until-date"
                label={m.calendarRecurrenceEndUntil}
                value={
                  v.untilKey === sourceDraft.untilKey
                    ? (untilDateLabel ?? v.untilKey)
                    : v.untilKey
                }
                placeholder={m.placeholderSelectDate}
                disabled={fieldDisabled || !onPickUntilDate}
                onPress={handlePickUntil}
              />
            ) : null}
          </View>
        </ScreenStateGate>
      </Sheet>

      <Dialog
        testID="recurrence-discard-dialog"
        visible={confirmDiscard}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.officeDiscard}
        cancelLabel={m.commonCancel}
        destructive
        onCancel={() => setConfirmDiscard(false)}
        onConfirm={() => {
          setConfirmDiscard(false);
          onClose();
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  footerRow: { flexDirection: 'row', alignItems: 'center' },
  chipWrap: { flexDirection: 'row', flexWrap: 'wrap' },
  chip: { borderWidth: 1, alignItems: 'center', justifyContent: 'center' },
});
