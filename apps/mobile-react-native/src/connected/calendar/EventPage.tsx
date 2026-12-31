import React, { useState } from 'react';
import { Linking } from 'react-native';
import { EventDetailScreen } from '../../features/calendar/EventDetailScreen';
import type { CalendarEventItem } from '../../features/calendar/types';
import { getMessages, type Locale } from '../../l10n';
import { useHardwareBack } from './useHardwareBack';

/** One event's details. Without an item the server no longer has the event. */
export function EventPage({
  item,
  syncNote,
  locale,
  onBack,
}: {
  readonly item: CalendarEventItem | null;
  readonly syncNote: string | null;
  readonly locale: Locale;
  readonly onBack: () => void;
}) {
  useHardwareBack(onBack);
  const [noMaps, setNoMaps] = useState(false);
  return (
    <EventDetailScreen
      status="ready"
      errorBanner={noMaps ? getMessages(locale).commonSomethingWentWrong : null}
      event={item}
      readOnly
      syncNote={syncNote}
      locale={locale}
      onBack={onBack}
      onOpenLocation={(place) => {
        setNoMaps(false);
        Linking.openURL(
          `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(place)}`
        ).catch(() => setNoMaps(true));
      }}
    />
  );
}
