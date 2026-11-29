'use client';

import { Check, KeyRound, UserRound } from '@tuturuuu/icons';
import type { MeetEventRoomPerson } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { CommandGroup, CommandItem } from '@tuturuuu/ui/command';
import { LoadingRegion, SkeletonList } from '@tuturuuu/ui/skeleton';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { PeopleSearchState } from '../_lib/use-event-room-people-search';

/** Body of the people picker list for one search state. */
export function EventRoomPeopleResults({
  state,
  selected,
  onPick,
  onPickIds,
}: {
  state: PeopleSearchState;
  selected: ReadonlySet<string>;
  onPick: (person: MeetEventRoomPerson) => void;
  onPickIds: (ids: string[]) => void;
}) {
  const t = useTranslations('meet-event-rooms');

  switch (state.kind) {
    case 'results':
      return (
        <CommandGroup>
          {state.people.map((person) => {
            const chosen = selected.has(person.id);
            return (
              <CommandItem
                key={person.id}
                value={person.id}
                disabled={chosen}
                onSelect={() => onPick(person)}
              >
                <UserRound aria-hidden="true" className="size-4 shrink-0" />
                <span className="min-w-0 flex-1">
                  <span className="block truncate">
                    {person.displayName || person.email || person.id}
                  </span>
                  {person.displayName && person.email ? (
                    <span className="block truncate text-muted-foreground text-xs">
                      {person.email}
                    </span>
                  ) : null}
                </span>
                <Check
                  aria-hidden="true"
                  className={cn('size-4', chosen ? 'opacity-100' : 'opacity-0')}
                />
              </CommandItem>
            );
          })}
        </CommandGroup>
      );
    case 'ids':
      return (
        <CommandGroup>
          <CommandItem
            value="account-ids"
            onSelect={() => onPickIds(state.ids)}
          >
            <KeyRound aria-hidden="true" className="size-4 shrink-0" />
            <span className="truncate">
              {t('people_add_ids', { count: state.ids.length })}
            </span>
          </CommandItem>
        </CommandGroup>
      );
    case 'loading':
      return (
        <LoadingRegion srLabel={t('people_loading')}>
          <SkeletonList rows={3} withSubtitle={false} />
        </LoadingRegion>
      );
    case 'rate_limited':
      return (
        <Status tone="error">
          {state.retryAfter
            ? t('people_rate_limited_wait', { seconds: state.retryAfter })
            : t('people_rate_limited')}
        </Status>
      );
    case 'error':
      return <Status tone="error">{t('people_error')}</Status>;
    case 'empty':
      return <Status>{t('people_empty')}</Status>;
    case 'invalid':
      return <Status tone="error">{t('people_invalid')}</Status>;
    case 'short':
      return <Status>{t('people_min_query')}</Status>;
  }
}

function Status({ tone, children }: { tone?: 'error'; children: ReactNode }) {
  return (
    <p
      role={tone === 'error' ? 'alert' : 'status'}
      className={cn(
        'px-3 py-4 text-sm',
        tone === 'error' ? 'text-destructive' : 'text-muted-foreground'
      )}
    >
      {children}
    </p>
  );
}
