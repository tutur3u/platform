'use client';

import { UserPlus, X } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useDebouncedValue } from '@mantine/hooks';
import { useTranslations } from 'next-intl';
import { useState } from 'react';
import type { EventRoomHostOption } from '../_lib/event-room-form-schema';
import { useEventRoomHostSearch } from '../_lib/event-room-queries';

function hostLabel(host: Pick<EventRoomHostOption, 'displayName' | 'email'>) {
  return host.displayName || host.email || '';
}

/** Picks hosts from Tuturuuu accounts through the admin user search. */
export function HostPicker({
  id,
  value,
  onChange,
}: {
  id: string;
  value: EventRoomHostOption[];
  onChange: (hosts: EventRoomHostOption[]) => void;
}) {
  const t = useTranslations('meet-event-rooms');
  const [search, setSearch] = useState('');
  const [debounced] = useDebouncedValue(search, 250);
  const results = useEventRoomHostSearch(debounced);
  const selected = new Set(value.map((host) => host.id));
  const candidates = (results.data?.users ?? []).filter(
    (user) => !selected.has(user.id)
  );

  return (
    <div className="space-y-2">
      {value.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {value.map((host) => (
            <li
              key={host.id}
              className="flex items-center gap-1 rounded-md border bg-background py-0.5 pr-0.5 pl-2 text-sm"
            >
              <span className="max-w-56 truncate">{hostLabel(host)}</span>
              <Button
                type="button"
                size="icon"
                variant="ghost"
                className="h-6 w-6"
                aria-label={t('remove_host', { name: hostLabel(host) })}
                onClick={() =>
                  onChange(value.filter((item) => item.id !== host.id))
                }
              >
                <X className="h-3.5 w-3.5" />
              </Button>
            </li>
          ))}
        </ul>
      )}
      <Input
        id={id}
        value={search}
        autoComplete="off"
        placeholder={t('host_search_placeholder')}
        onChange={(event) => setSearch(event.target.value)}
      />
      {debounced.trim().length >= 2 && (
        <div className="rounded-md border">
          {results.isError ? (
            <p role="alert" className="p-3 text-destructive text-sm">
              {t('host_search_failed')}
            </p>
          ) : results.isPending ? (
            <p className="sr-only" role="status">
              {t('host_search_pending')}
            </p>
          ) : candidates.length === 0 ? (
            <p className="p-3 text-muted-foreground text-sm">
              {t('host_search_empty')}
            </p>
          ) : (
            <ul className="divide-y">
              {candidates.map((user) => (
                <li key={user.id}>
                  <button
                    type="button"
                    className="flex w-full items-center justify-between gap-3 px-3 py-2 text-left text-sm hover:bg-accent focus-visible:bg-accent focus-visible:outline-none"
                    onClick={() => {
                      onChange([
                        ...value,
                        {
                          id: user.id,
                          displayName: user.displayName,
                          email: user.email,
                        },
                      ]);
                      setSearch('');
                    }}
                  >
                    <span className="min-w-0">
                      <span className="block truncate font-medium">
                        {user.displayName || user.handle || user.email}
                      </span>
                      {user.email && (
                        <span className="block truncate text-muted-foreground">
                          {user.email}
                        </span>
                      )}
                    </span>
                    <UserPlus className="h-4 w-4 shrink-0 text-muted-foreground" />
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}
