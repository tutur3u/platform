import React from 'react';
import { getMessages, type Locale } from '../../l10n';
import { IconButton } from '../../ui';

export interface CalendarHeaderToolsProps {
  /** Opens the list of calendars that can be shown or hidden. */
  readonly onChooseCalendars?: () => void;
  readonly onSearch?: () => void;
}

/** The header buttons that every calendar view shares. */
export function CalendarHeaderTools({
  onChooseCalendars,
  onSearch,
  locale,
}: CalendarHeaderToolsProps & { readonly locale: Locale }) {
  const m = getMessages(locale);
  return (
    <>
      {onSearch ? (
        <IconButton
          testID="calendar-search"
          icon="search-outline"
          accessibilityLabel={m.calendarSearchEvents}
          onPress={onSearch}
        />
      ) : null}
      {onChooseCalendars ? (
        <IconButton
          testID="calendar-choose"
          icon="options-outline"
          accessibilityLabel={m.calendarChoose}
          onPress={onChooseCalendars}
        />
      ) : null}
    </>
  );
}
