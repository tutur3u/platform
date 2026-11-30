'use client';

import { useDebouncedValue } from '@mantine/hooks';
import { CalendarClock, Loader2, Plus, Search } from '@tuturuuu/icons';
import type { MeetEventRoom } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import { Empty } from '@tuturuuu/ui/empty';
import { Input } from '@tuturuuu/ui/input';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@tuturuuu/ui/select';
import { Skeleton } from '@tuturuuu/ui/skeleton';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useMemo, useState } from 'react';
import { useEventRooms } from '../_lib/event-room-queries';
import { EventRoomFormDialog } from './event-room-form-dialog';
import { EventRoomQueryError } from './event-room-query-state';
import { EventRoomStatusBadge } from './event-room-status-badge';

const STATUS_FILTERS = ['active', 'paused', 'archived', 'all'] as const;
type StatusFilter = (typeof STATUS_FILTERS)[number];

function roomStatus(room: MeetEventRoom) {
  if (room.archivedAt !== null) return 'archived';
  return room.enabled ? 'active' : 'paused';
}

/** Filters loaded rooms by title or slug and status. */
export function filterEventRooms(
  rooms: MeetEventRoom[],
  q: string,
  status: StatusFilter
) {
  const needle = q.trim().toLowerCase();
  return rooms.filter(
    (room) =>
      (status === 'all' || roomStatus(room) === status) &&
      (!needle ||
        room.title.toLowerCase().includes(needle) ||
        room.slug.includes(needle))
  );
}

export function EventRoomsClient({ baseHref }: { baseHref: string }) {
  const t = useTranslations('meet-event-rooms');
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<StatusFilter>('all');
  const [creating, setCreating] = useState(false);
  const [q] = useDebouncedValue(search, 250);
  const query = useEventRooms();
  const rooms = useMemo(
    () =>
      filterEventRooms(
        query.data?.pages.flatMap((page) => page.rooms) ?? [],
        q,
        status
      ),
    [query.data, q, status]
  );

  const body = (() => {
    if (query.isPending)
      return (
        <div aria-busy className="space-y-2">
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
          <Skeleton className="h-14 w-full" />
        </div>
      );
    if (query.isError)
      return (
        <EventRoomQueryError
          error={query.error}
          onRetry={() => query.refetch()}
        />
      );
    const filtered = Boolean(q.trim()) || status !== 'all';
    if (rooms.length === 0 && !query.hasNextPage)
      return (
        <Empty
          dashed
          icon={CalendarClock}
          title={filtered ? t('empty_search') : t('empty_title')}
          description={filtered ? undefined : t('empty_description')}
        />
      );
    return (
      <div className="space-y-3">
        <div className="overflow-x-auto rounded-lg border">
          <table className="w-full text-sm">
            <thead className="border-b text-left text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">{t('column_room')}</th>
                <th className="px-3 py-2 font-medium">{t('column_status')}</th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">
                  {t('column_access')}
                </th>
                <th className="px-3 py-2 font-medium">
                  {t('column_capacity')}
                </th>
                <th className="hidden px-3 py-2 font-medium md:table-cell">
                  {t('column_hosts')}
                </th>
              </tr>
            </thead>
            <tbody className="divide-y">
              {rooms.map((room) => (
                <tr key={room.id} className="hover:bg-accent/50">
                  <td className="px-3 py-2">
                    <Link
                      href={`${baseHref}/${room.slug}`}
                      className="font-medium hover:underline"
                    >
                      {room.title}
                    </Link>
                    <p className="break-all text-muted-foreground">
                      {room.slug}
                    </p>
                  </td>
                  <td className="px-3 py-2">
                    <EventRoomStatusBadge room={room} />
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    {t(`access_${room.accessMode}`)}
                  </td>
                  <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                    {room.capacity}
                  </td>
                  <td className="hidden px-3 py-2 md:table-cell">
                    {t('hosts_count', {
                      hosts: room.hostIds.length,
                      coHosts: room.coHostIds.length,
                    })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {query.hasNextPage && (
          <div className="flex justify-center">
            <Button
              variant="outline"
              disabled={query.isFetchingNextPage}
              onClick={() => query.fetchNextPage()}
            >
              {query.isFetchingNextPage && (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
              {t('load_more')}
            </Button>
          </div>
        )}
      </div>
    );
  })();

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative min-w-48 flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder={t('search_placeholder')}
            aria-label={t('search_label')}
            // oxlint-disable-next-line shadcn/no-restyle -- leading search icon needs inset text; Input has no adornment slot
            className="pl-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(value) => setStatus(value as StatusFilter)}
        >
          <SelectTrigger className="w-40" aria-label={t('status_filter')}>
            <SelectValue />
          </SelectTrigger>
          <SelectContent>
            {STATUS_FILTERS.map((filter) => (
              <SelectItem key={filter} value={filter}>
                {t(`filter_${filter}`)}
              </SelectItem>
            ))}
          </SelectContent>
        </Select>
        <Button onClick={() => setCreating(true)}>
          <Plus className="h-4 w-4" />
          {t('new')}
        </Button>
      </div>
      {body}
      <EventRoomFormDialog
        open={creating}
        onOpenChange={setCreating}
        onCreated={(room) => router.push(`${baseHref}/${room.slug}`)}
      />
    </div>
  );
}
