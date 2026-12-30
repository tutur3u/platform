import React from 'react';
import { Text } from '../../ui';

/** When the events of connected calendars were copied. */
export function SyncNote({ text }: { readonly text?: string | null }) {
  return text ? (
    <Text testID="calendar-sync-note" variant="small" tone="muted">
      {text}
    </Text>
  ) : null;
}
