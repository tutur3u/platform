import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { IconButton } from '../../ui';

export interface CalendarHeaderToolsProps {
  /** Opens the list of calendars that can be shown or hidden. */
  readonly onChooseCalendars?: () => void;
}

/** The header buttons that every calendar view shares. */
export function CalendarHeaderTools({
  onChooseCalendars,
  locale,
}: CalendarHeaderToolsProps & { readonly locale: Locale }) {
  const m = getMessages(locale);
  return onChooseCalendars ? (
    <IconButton
      testID="calendar-choose"
      icon="options-outline"
      accessibilityLabel={m.calendarChoose}
      onPress={onChooseCalendars}
    />
  ) : null;
}
