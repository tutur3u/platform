'use client';

import {
  GuestAdder,
  type PendingGuest,
  pendingMemberIds,
} from '@tuturuuu/ui/legacy/calendar/native-guests/guest-adder';
import { GuestRow } from '@tuturuuu/ui/legacy/calendar/native-guests/guest-row';
import { useTranslations } from 'next-intl';
import type { Dispatch, SetStateAction } from 'react';

/** The most guests one scheduled meeting invites at once. */
export const SCHEDULE_GUEST_LIMIT = 50;

/**
 * Guests for a meeting being scheduled: workspace members, contacts or any
 * email address. They are invited to the meeting's Calendar event once it
 * exists, and the invitation carries the meeting link.
 */
export function ScheduleMeetingGuests({
  disabled,
  guests,
  onGuestsChange,
  wsId,
}: {
  disabled?: boolean;
  guests: PendingGuest[];
  onGuestsChange: Dispatch<SetStateAction<PendingGuest[]>>;
  wsId: string;
}) {
  const t = useTranslations('calendar.native_guests');
  const excludedEmails = guests.flatMap((guest) =>
    guest.email ? [guest.email] : []
  );

  return (
    <section aria-label={t('title')} className="space-y-2">
      <p className="font-medium text-sm">{t('title')}</p>
      <GuestAdder
        disabled={disabled || guests.length >= SCHEDULE_GUEST_LIMIT}
        excludedEmails={excludedEmails}
        excludedMemberIds={pendingMemberIds(guests)}
        onAdd={(guest) =>
          onGuestsChange((previous) =>
            previous.some((existing) => existing.key === guest.key)
              ? previous
              : [...previous, guest]
          )
        }
        workspaceId={wsId}
      />
      {guests.length > 0 && (
        <ul className="max-h-48 divide-y overflow-y-auto">
          {guests.map((guest) => (
            <GuestRow
              disabled={disabled}
              email={guest.email}
              isOptional={guest.input.optional === true}
              key={guest.key}
              label={guest.label}
              onRemove={() =>
                onGuestsChange((previous) =>
                  previous.filter((item) => item.key !== guest.key)
                )
              }
              onToggleOptional={() =>
                onGuestsChange((previous) =>
                  previous.map((item) =>
                    item.key === guest.key
                      ? {
                          ...item,
                          input: {
                            ...item.input,
                            optional: !item.input.optional,
                          },
                        }
                      : item
                  )
                )
              }
            />
          ))}
        </ul>
      )}
    </section>
  );
}
