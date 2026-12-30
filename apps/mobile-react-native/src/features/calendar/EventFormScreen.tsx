import React, { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale, type Messages } from '../../l10n';
import {
  Banner,
  Button,
  DateField,
  Dialog,
  Screen,
  ScreenStateGate,
  Section,
  Select,
  Switch,
  Text,
  TextArea,
  TextField,
  useSubmitLock,
  useTheme,
  type ScreenStatus,
  type SelectOption,
  type SorbetHueName,
} from '../../ui';

export const EVENT_LOCATION_MAX_LENGTH = 500;

export interface EventFormValues {
  title: string;
  location: string;
  description: string;
  isAllDay: boolean;
  startLabel: string | null;
  endLabel: string | null;
  tone: SorbetHueName;
  recurrence: string;
}

export interface EventFormScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  mode: 'create' | 'edit';
  values: EventFormValues;
  recurrenceOptions?: readonly SelectOption[];
  occurrenceOnly?: boolean;
  dateTimeError?: string | null;
  isDirty?: boolean;
  saving?: boolean;
  onChange: (next: EventFormValues) => void;
  onPressStart: () => void;
  onPressEnd: () => void;
  onSave: (values: EventFormValues) => void | Promise<void>;
  onSaveError?: (error: unknown) => void;
  onBack?: () => void;
  onRetry?: () => void;
  errorDescription?: string;
  /** Leaves out what not every calendar can save: all-day, repeats and colour. */
  timedOnly?: boolean;
  /** Nothing can be changed, for example while a save is not confirmed. */
  readOnly?: boolean;
  titleMaxLength?: number;
  descriptionMaxLength?: number;
  /** Below the times, for example their time zone. */
  timeNote?: string;
  /** Above the button, for example where the event is saved. */
  destination?: React.ReactNode;
  /** Instead of the save button. */
  actions?: React.ReactNode;
  emptyTitle?: string;
  emptyDescription?: string;
}

const EVENT_TONES: readonly SorbetHueName[] = [
  'blue',
  'green',
  'orange',
  'red',
  'yellow',
  'purple',
  'pink',
  'teal',
  'gray',
];

function toneLabel(tone: SorbetHueName, m: Messages): string {
  switch (tone) {
    case 'blue':
      return m.taskBoardDetailColorBlue;
    case 'green':
      return m.taskBoardDetailColorGreen;
    case 'orange':
      return m.taskBoardDetailColorOrange;
    case 'red':
      return m.taskBoardDetailColorRed;
    case 'yellow':
      return m.taskBoardDetailColorYellow;
    case 'purple':
      return m.taskBoardDetailColorPurple;
    case 'pink':
      return m.taskBoardDetailColorPink;
    case 'teal':
      return m.taskBoardDetailColorCyan;
    case 'gray':
      return m.taskBoardDetailColorGray;
  }
}

export function EventFormScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  mode,
  values,
  recurrenceOptions,
  occurrenceOnly = false,
  dateTimeError,
  isDirty,
  saving = false,
  onChange,
  onPressStart,
  onPressEnd,
  onSave,
  onSaveError,
  onBack,
  onRetry,
  errorDescription,
  timedOnly = false,
  readOnly = false,
  titleMaxLength,
  descriptionMaxLength,
  timeNote,
  destination,
  actions,
  emptyTitle,
  emptyDescription,
}: EventFormScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [titleTouched, setTitleTouched] = useState(false);
  const [confirmDiscard, setConfirmDiscard] = useState(false);
  const initialValuesRef = useRef(values);
  const baselineReadyRef = useRef(status === 'ready');
  if (status === 'ready' && !baselineReadyRef.current) {
    baselineReadyRef.current = true;
    initialValuesRef.current = values;
  }
  const { isLocked, run } = useSubmitLock({
    locked: saving,
    onError: onSaveError,
  });

  const isFixed = isLocked || readOnly;

  const effectiveDirty =
    isDirty ??
    (values.title !== initialValuesRef.current.title ||
      values.location !== initialValuesRef.current.location ||
      values.description !== initialValuesRef.current.description ||
      values.isAllDay !== initialValuesRef.current.isAllDay ||
      values.tone !== initialValuesRef.current.tone ||
      values.recurrence !== initialValuesRef.current.recurrence);

  const titleMissing = values.title.trim().length === 0;
  const titleError =
    titleTouched && titleMissing ? m.calendarEventTitleRequired : undefined;
  const options: readonly SelectOption[] = recurrenceOptions ?? [
    { value: 'none', label: m.calendarRecurrenceNone },
  ];

  const handleBack = () => {
    if (!onBack || isLocked) return;
    if (effectiveDirty) {
      setConfirmDiscard(true);
    } else {
      onBack();
    }
  };

  const handleSave = () => {
    setTitleTouched(true);
    if (isLocked || titleMissing || Boolean(dateTimeError)) {
      return;
    }
    run(() => onSave(values));
  };

  return (
    <Screen
      title={mode === 'create' ? m.calendarNewEvent : m.calendarEditEvent}
      onBack={onBack ? handleBack : undefined}
      backLabel={m.navBack}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={
          values.title.trim().length > 0 || values.startLabel !== null
        }
        errorBanner={errorBanner}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: emptyTitle ?? m.eventDetailEmptyTitle,
          emptyDescription,
          errorTitle: m.calendarLoadError,
          errorDescription,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <ScrollView
          keyboardDismissMode="on-drag"
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingVertical: theme.space['4'],
            gap: theme.space['4'],
          }}
        >
          {dateTimeError ? (
            <Banner
              testID="event-form-datetime-error"
              tone="error"
              title={dateTimeError}
            />
          ) : null}

          <TextField
            testID="event-form-title"
            label={m.calendarEventTitle}
            value={values.title}
            onChangeText={(title) => {
              setTitleTouched(true);
              onChange({ ...values, title });
            }}
            placeholder={m.calendarEventTitleHint}
            errorText={titleError}
            maxLength={titleMaxLength}
            editable={!isFixed}
          />

          <TextField
            testID="event-form-location"
            label={m.calendarEventLocation}
            value={values.location}
            onChangeText={(location) => onChange({ ...values, location })}
            placeholder={m.calendarEventLocationHint}
            maxLength={EVENT_LOCATION_MAX_LENGTH}
            editable={!isFixed}
          />

          <TextArea
            testID="event-form-description"
            label={m.calendarEventDescription}
            value={values.description}
            onChangeText={(description) => onChange({ ...values, description })}
            placeholder={m.calendarEventDescriptionHint}
            maxLength={descriptionMaxLength}
            editable={!isFixed}
          />

          {timedOnly ? null : (
            <Section>
              <View style={{ paddingHorizontal: theme.space['4'] }}>
                <Switch
                  testID="event-form-all-day"
                  label={m.calendarEventAllDay}
                  value={values.isAllDay}
                  disabled={isLocked || occurrenceOnly}
                  onValueChange={(isAllDay) =>
                    onChange({ ...values, isAllDay })
                  }
                />
              </View>
            </Section>
          )}

          <View
            style={[
              // A day with its time needs the whole width.
              timedOnly ? null : styles.row,
              { gap: theme.space['3'] },
            ]}
          >
            <DateField
              testID="event-form-start"
              style={timedOnly ? undefined : styles.flex}
              label={m.calendarEventStartDate}
              value={values.startLabel}
              placeholder={m.placeholderSelectDate}
              disabled={isFixed}
              onPress={onPressStart}
            />
            <DateField
              testID="event-form-end"
              style={timedOnly ? undefined : styles.flex}
              label={m.calendarEventEndDate}
              value={values.endLabel}
              placeholder={m.placeholderSelectDate}
              disabled={isFixed}
              onPress={onPressEnd}
            />
          </View>

          {timeNote ? (
            <Text testID="event-form-time-note" variant="small" tone="muted">
              {timeNote}
            </Text>
          ) : null}

          {timedOnly ? null : (
            <>
              <Select
                testID="event-form-recurrence"
                label={m.calendarRecurrenceRepeat}
                value={values.recurrence}
                options={options}
                placeholder={m.placeholderSelectRecurrence}
                closeLabel={m.commonClose}
                disabled={isLocked || occurrenceOnly}
                onChange={(recurrence) => onChange({ ...values, recurrence })}
              />

              <Section title={m.calendarEventColor} grouped={false}>
                <View style={[styles.colors, { gap: theme.space['2'] }]}>
                  {EVENT_TONES.map((tone) => {
                    const selected = values.tone === tone;
                    const hue = theme.hues[tone];
                    return (
                      <Pressable
                        key={tone}
                        testID={`event-color-${tone}`}
                        accessibilityRole="radio"
                        accessibilityLabel={toneLabel(tone, m)}
                        accessibilityState={{ selected, disabled: isLocked }}
                        disabled={isLocked}
                        onPress={() => onChange({ ...values, tone })}
                        style={[
                          styles.swatch,
                          {
                            minWidth: theme.mobile.touchTarget,
                            minHeight: theme.mobile.touchTarget,
                            borderRadius: theme.radius.full,
                            backgroundColor: hue.fill,
                            borderColor: selected ? theme.colors.ring : hue.ink,
                            borderWidth: selected ? theme.focus.width : 1,
                          },
                        ]}
                      />
                    );
                  })}
                </View>
              </Section>
            </>
          )}

          {destination}

          {actions ?? (
            <Button
              testID="event-form-save"
              label={m.calendarEventSave}
              variant="primary"
              loading={isLocked}
              disabled={isLocked}
              onPress={handleSave}
              fullWidth
            />
          )}
        </ScrollView>

        <Dialog
          testID="event-form-discard-dialog"
          visible={confirmDiscard}
          title={m.officeDiscardTitle}
          description={m.officeDiscardMessage}
          confirmLabel={m.officeDiscard}
          cancelLabel={m.commonCancel}
          destructive
          onCancel={() => setConfirmDiscard(false)}
          onConfirm={() => {
            setConfirmDiscard(false);
            onBack?.();
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  row: { flexDirection: 'row' },
  colors: { flexDirection: 'row', flexWrap: 'wrap' },
  swatch: { alignItems: 'center', justifyContent: 'center' },
});
