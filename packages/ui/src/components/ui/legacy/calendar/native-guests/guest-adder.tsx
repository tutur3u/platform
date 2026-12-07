'use client';

import type { CalendarGuestInput } from '@tuturuuu/internal-api/calendar-guests';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import { Button } from '../../../button';
import { WorkspacePeoplePicker } from '../../../custom/workspace-people-picker';
import { Input } from '../../../input';

export type PendingGuest = {
  key: string;
  label: string;
  email: string | null;
  input: CalendarGuestInput;
};

/** Members among pending guests, so the picker does not offer them again. */
export function pendingMemberIds(guests: readonly PendingGuest[]) {
  return guests.flatMap((guest) =>
    guest.input.source === 'member' ? [guest.input.userId] : []
  );
}

const EMAIL_PATTERN = /^[^@\s]+@[^@\s]+\.[^@\s]+$/u;

/** Add guests by workspace member, contact or any email address. */
export function GuestAdder({
  workspaceId,
  excludedEmails,
  excludedMemberIds = [],
  disabled,
  onAdd,
}: {
  workspaceId: string;
  excludedEmails: string[];
  /** Members already added, including those whose email stays hidden. */
  excludedMemberIds?: readonly string[];
  disabled?: boolean;
  onAdd: (guest: PendingGuest) => void;
}) {
  const t = useTranslations('calendar.native_guests');
  const tPicker = useTranslations('calendar.contact_guests');
  const [email, setEmail] = useState('');
  const normalized = email.trim().toLowerCase();
  const valid =
    EMAIL_PATTERN.test(normalized) && !excludedEmails.includes(normalized);

  const submitEmail = () => {
    if (!valid) return;
    onAdd({
      key: `email:${normalized}`,
      label: normalized,
      email: normalized,
      input: { source: 'email', email: normalized },
    });
    setEmail('');
  };

  return (
    <div className="flex flex-col gap-2">
      {/*
        Members whose email the workspace hides stay pickable by name. They
        are invited by user id; the server resolves the address and never
        returns it.
      */}
      <WorkspacePeoplePicker
        workspaceId={workspaceId}
        emailRequired
        memberEmailOptional
        disabled={disabled}
        excludedEmails={excludedEmails}
        excludedPeople={excludedMemberIds.map((id) => ({
          kind: 'member' as const,
          id,
        }))}
        labels={{
          trigger: tPicker('add'),
          search: tPicker('search'),
          minimumQuery: tPicker('minimum_query'),
          loading: tPicker('loading'),
          empty: tPicker('empty'),
          error: tPicker('error'),
          retry: tPicker('retry'),
          contact: tPicker('contact'),
          member: tPicker('member'),
        }}
        onSelect={(person) => {
          const personEmail = person.email?.trim().toLowerCase() ?? null;
          onAdd({
            key: `${person.kind}:${person.id}`,
            label: person.displayName || personEmail || person.id,
            email: personEmail,
            input:
              person.kind === 'member'
                ? { source: 'member', userId: person.id }
                : { source: 'contact', contactId: person.id },
          });
        }}
      />
      {/* Not a <form>: the event dialog may already be one. */}
      <div className="flex gap-2">
        <Input
          className="min-w-0 flex-1"
          type="email"
          inputMode="email"
          autoComplete="off"
          value={email}
          disabled={disabled}
          placeholder={t('email_placeholder')}
          aria-label={t('email_label')}
          onChange={(changeEvent) => setEmail(changeEvent.target.value)}
          onKeyDown={(keyEvent) => {
            if (keyEvent.key !== 'Enter') return;
            keyEvent.preventDefault();
            submitEmail();
          }}
        />
        <Button
          className="shrink-0"
          type="button"
          variant="outline"
          disabled={disabled || !valid}
          onClick={submitEmail}
        >
          {t('add_email')}
        </Button>
      </div>
    </div>
  );
}
