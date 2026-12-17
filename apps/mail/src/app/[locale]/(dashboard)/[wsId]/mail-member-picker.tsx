'use client';

import { useQuery } from '@tanstack/react-query';
import { ChevronsUpDown, Mail } from '@tuturuuu/icons';
import {
  listMailMailboxMemberCandidates,
  type MailMailboxMemberCandidate,
} from '@tuturuuu/internal-api';
import { Avatar, AvatarFallback, AvatarImage } from '@tuturuuu/ui/avatar';
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from '@tuturuuu/ui/command';
import { useDebounce } from '@tuturuuu/ui/hooks/use-debounce';
import { LoadingPlaceholder } from '@tuturuuu/ui/loading-placeholder';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { getInitials } from '@tuturuuu/utils/name-helper';
import { useTranslations } from 'next-intl';
import { useState } from 'react';

export type MailMemberTarget = {
  email: string;
  label: string;
  userId?: string;
};

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;

export function memberCandidatesQueryKey(
  workspaceId: string,
  mailboxId: string,
  query: string
) {
  return [
    'mail',
    workspaceId,
    'member-candidates',
    mailboxId,
    query.trim().toLowerCase(),
  ] as const;
}

/**
 * Chooses who to add: people in the workspace who can read this mailbox's
 * domain, found by name or email, or any typed email address.
 */
export function MailMemberPicker({
  disabled,
  id,
  mailboxId,
  onChange,
  value,
  workspaceId,
}: {
  disabled?: boolean;
  id?: string;
  mailboxId: string;
  onChange: (target: MailMemberTarget | null) => void;
  value: MailMemberTarget | null;
  workspaceId: string;
}) {
  const t = useTranslations('mail.mailbox_members');
  const [open, setOpen] = useState(false);
  const [search, setSearch] = useState('');
  const [debounced] = useDebounce(search, 200);
  const candidates = useQuery({
    enabled: open,
    queryFn: () =>
      listMailMailboxMemberCandidates(workspaceId, mailboxId, debounced),
    queryKey: memberCandidatesQueryKey(workspaceId, mailboxId, debounced),
    select: (data) => data.candidates,
    staleTime: 30_000,
  });
  const typedEmail = search.trim().toLowerCase();
  const typedIsEmail = EMAIL_PATTERN.test(typedEmail);
  const people = candidates.data ?? [];
  const typedMatchesPerson = people.some(
    (person) => person.email === typedEmail
  );
  const choose = (target: MailMemberTarget) => {
    onChange(target);
    setSearch('');
    setOpen(false);
  };

  return (
    <Popover onOpenChange={setOpen} open={open}>
      <PopoverTrigger asChild>
        <button
          aria-expanded={open}
          className="flex h-9 w-full items-center gap-2 rounded-md border border-input bg-background px-3 text-left text-sm shadow-xs transition-colors hover:bg-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-not-allowed disabled:opacity-50"
          disabled={disabled}
          id={id}
          role="combobox"
          type="button"
        >
          <span
            className={
              value
                ? 'min-w-0 flex-1 truncate'
                : 'min-w-0 flex-1 truncate text-muted-foreground'
            }
          >
            {value ? value.label : t('picker_placeholder')}
          </span>
          <ChevronsUpDown className="size-4 shrink-0 text-muted-foreground" />
        </button>
      </PopoverTrigger>
      <PopoverContent
        align="start"
        className="w-(--radix-popover-trigger-width) min-w-72 p-0"
      >
        <Command shouldFilter={false}>
          <CommandInput
            onValueChange={setSearch}
            placeholder={t('picker_search')}
            value={search}
          />
          <CommandList>
            {candidates.isLoading ? (
              <div className="px-3 py-2">
                <LoadingPlaceholder className="w-40" srLabel={t('loading')} />
              </div>
            ) : candidates.isError ? (
              <p className="px-3 py-2 text-dynamic-red text-sm">
                {t('picker_error')}
              </p>
            ) : (
              <CommandEmpty>
                {typedIsEmail ? null : t('picker_empty')}
              </CommandEmpty>
            )}
            {people.length > 0 ? (
              <CommandGroup heading={t('picker_people')}>
                {people.map((person) => (
                  <CandidateItem
                    key={person.userId}
                    onSelect={() =>
                      choose({
                        email: person.email,
                        label: person.fullName
                          ? `${person.fullName} (${person.email})`
                          : person.email,
                        userId: person.userId,
                      })
                    }
                    person={person}
                  />
                ))}
              </CommandGroup>
            ) : null}
            {typedIsEmail && !typedMatchesPerson ? (
              <CommandGroup heading={t('picker_by_email')}>
                <CommandItem
                  onSelect={() =>
                    choose({ email: typedEmail, label: typedEmail })
                  }
                  value={`email:${typedEmail}`}
                >
                  <Mail className="size-4 text-muted-foreground" />
                  <span className="truncate">
                    {t('picker_add_email', { email: typedEmail })}
                  </span>
                </CommandItem>
              </CommandGroup>
            ) : null}
          </CommandList>
        </Command>
      </PopoverContent>
    </Popover>
  );
}

function CandidateItem({
  onSelect,
  person,
}: {
  onSelect: () => void;
  person: MailMailboxMemberCandidate;
}) {
  const name = person.fullName || person.email;
  return (
    <CommandItem onSelect={onSelect} value={`user:${person.userId}`}>
      <Avatar className="size-7">
        <AvatarImage alt="" src={person.avatarUrl ?? undefined} />
        <AvatarFallback>
          <span className="text-xs">{getInitials(name)}</span>
        </AvatarFallback>
      </Avatar>
      <span className="min-w-0 flex-1">
        <span className="block truncate font-medium text-sm">{name}</span>
        {person.fullName ? (
          <span className="block truncate text-muted-foreground text-xs">
            {person.email}
          </span>
        ) : null}
      </span>
    </CommandItem>
  );
}
