'use client';
import { Input } from '@tuturuuu/ui/input';
import { useTranslations } from 'next-intl';
import type { KeyboardEvent, ReactNode } from 'react';

/**
 * The attendee list's sticky top: search for larger rooms, then the filter
 * chips and the permissions button, all wrapping to fit a phone.
 */
export function AttendeesToolbar({
  search,
  onSearch,
  onSearchKeyDown,
  filters,
  permissions,
}: {
  /** Undefined hides the search field. */
  search?: string;
  onSearch: (value: string) => void;
  onSearchKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
  filters?: ReactNode;
  permissions?: ReactNode;
}) {
  const t = useTranslations('meet.call.people_panel');
  const searchable = search !== undefined;
  if (!searchable && !filters && !permissions) return null;
  return (
    <div className="sticky top-0 z-10 grid gap-2 border-b bg-background/95 px-3 py-2 backdrop-blur">
      {searchable && (
        <div className="flex items-center gap-1">
          <Input
            type="search"
            aria-label={t('search')}
            placeholder={t('search')}
            value={search}
            onChange={(event) => onSearch(event.target.value)}
            onKeyDown={onSearchKeyDown}
            className="h-8 min-w-0 flex-1"
          />
          {!filters && permissions}
        </div>
      )}
      {(filters || (!searchable && permissions)) && (
        <div className="flex min-w-0 items-start gap-1">
          {filters ?? <span className="flex-1" />}
          {permissions}
        </div>
      )}
    </div>
  );
}
