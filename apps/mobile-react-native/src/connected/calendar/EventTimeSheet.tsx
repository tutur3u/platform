import React, { useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  type CalendarDay,
  makeWallDateTime,
  type WallDateTime,
} from '../../logic/calendar';
import { parseTime } from '../../state/calendar-draft';
import { Button, Sheet, TextField, useTheme } from '../../ui';
import { DayPicker } from '../DayPicker';
import { timeLabel } from './calendarItems';

/** A day and a time for one end of an event. Rendered only while it is open. */
export function EventTimeSheet({
  title,
  value,
  today,
  locale,
  onSelect,
  onClose,
}: {
  readonly title: string;
  readonly value: WallDateTime;
  readonly today: CalendarDay;
  readonly locale: Locale;
  readonly onSelect: (value: WallDateTime) => void;
  readonly onClose: () => void;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [day, setDay] = useState<CalendarDay>(value);
  const [text, setText] = useState(() => timeLabel(value, locale));
  const time = parseTime(text);
  const done = () => {
    if (!time) return;
    onSelect(
      makeWallDateTime(day.year, day.month, day.day, time.hour, time.minute)
    );
  };
  return (
    <Sheet
      testID="event-time-sheet"
      visible
      title={title}
      closeLabel={m.commonClose}
      onClose={onClose}
      footer={
        <Button
          testID="event-time-done"
          label={m.calendarAddDone}
          disabled={!time}
          onPress={done}
          fullWidth
        />
      }
    >
      <View style={{ gap: theme.space['3'] }}>
        <DayPicker
          value={day}
          today={today}
          locale={locale}
          onSelect={setDay}
        />
        <TextField
          testID="event-time"
          label={m.calendarAddTime}
          value={text}
          onChangeText={setText}
          placeholder="09:30"
          helperText={m.calendarAddTimeHint}
          errorText={time ? undefined : m.calendarAddTimeWrong}
          keyboardType="numbers-and-punctuation"
          autoCorrect={false}
          maxLength={5}
          onSubmitEditing={done}
        />
      </View>
    </Sheet>
  );
}
