'use client';

import { UserPlus, X } from '@tuturuuu/icons';
import type { MeetEventRoomPerson } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import { Command, CommandInput, CommandList } from '@tuturuuu/ui/command';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import {
  useEventRoomPeopleSearch,
  useKnownPeople,
} from '../_lib/use-event-room-people-search';
import { EventRoomPeopleResults } from './event-room-people-results';

/**
 * Hosts, co-hosts or allowlist entries chosen by searching accounts by name or
 * email. Pasted account IDs can still be added directly.
 */
export function EventRoomPeoplePicker({
  id,
  value,
  max,
  invalid,
  onChange,
}: {
  id: string;
  value: string[];
  max: number;
  invalid?: boolean;
  onChange: (ids: string[]) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState('');
  const state = useEventRoomPeopleSearch(input, open);
  const known = useKnownPeople();
  const selected = new Set(value);
  const full = value.length >= max;

  const changeOpen = (next: boolean) => {
    setOpen(next);
    if (!next) setInput('');
  };
  const add = (ids: string[]) => {
    onChange([...new Set([...value, ...ids])].slice(0, max));
    changeOpen(false);
  };
  const pick = (person: MeetEventRoomPerson) => {
    known.remember(person);
    add([person.id]);
  };

  return (
    <div className="space-y-2">
      <Popover open={open && !full} onOpenChange={changeOpen}>
        <PopoverTrigger asChild>
          <Button
            id={id}
            type="button"
            variant="outline"
            disabled={full}
            aria-haspopup="dialog"
            aria-expanded={open}
            aria-invalid={invalid || undefined}
            // oxlint-disable-next-line shadcn/no-restyle -- placeholder-toned trigger matches the adjacent inputs; outline hover still applies
            className="w-full justify-start text-muted-foreground"
          >
            <UserPlus aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">
              {full ? t('people_full', { max }) : t('people_add')}
            </span>
          </Button>
        </PopoverTrigger>
        <PopoverContent
          align="start"
          className="w-[min(28rem,calc(100vw-2rem))] p-0"
        >
          <Command shouldFilter={false} label={t('people_search_placeholder')}>
            <CommandInput
              aria-label={t('people_search_placeholder')}
              placeholder={t('people_search_placeholder')}
              value={input}
              onValueChange={setInput}
              maxLength={4000}
            />
            <CommandList aria-busy={state.kind === 'loading'}>
              <EventRoomPeopleResults
                state={state}
                selected={selected}
                onPick={pick}
                onPickIds={add}
              />
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
      {value.length > 0 && (
        <ul className="flex max-h-40 flex-wrap gap-2 overflow-y-auto">
          {value.map((accountId) => {
            const person = known.lookup(accountId);
            const name = person?.displayName || person?.email || accountId;
            return (
              <li
                key={accountId}
                className="flex min-w-0 max-w-full items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2 text-xs"
              >
                <span className="min-w-0">
                  <span
                    className={
                      person ? 'block truncate' : 'block break-all font-mono'
                    }
                  >
                    {name}
                  </span>
                  {person?.displayName && person.email ? (
                    <span className="block truncate text-muted-foreground">
                      {person.email}
                    </span>
                  ) : null}
                </span>
                <Button
                  type="button"
                  size="icon"
                  variant="ghost"
                  className="h-6 w-6 shrink-0"
                  aria-label={t('remove_entry', { entry: name })}
                  onClick={() =>
                    onChange(value.filter((item) => item !== accountId))
                  }
                >
                  <X className="h-3.5 w-3.5" />
                </Button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
