'use client';

import { useDebouncedValue } from '@mantine/hooks';
import { CalendarClock, Plus, Search } from '@tuturuuu/icons';
import type { MeetEventRoomStatusFilter } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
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
import { useState } from 'react';
import { useEventRooms } from '../_lib/event-room-queries';
import { EventRoomFormDialog } from './event-room-form-dialog';
import { EventRoomQueryError } from './event-room-query-state';
import { EventRoomStatusBadge } from './event-room-status-badge';

const STATUS_FILTERS: MeetEventRoomStatusFilter[] = [
  'active',
  'archived',
  'all',
];

export function EventRoomsClient({ baseHref }: { baseHref: string }) {
  const t = useTranslations('meet-event-rooms');
  const router = useRouter();
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<MeetEventRoomStatusFilter>('active');
  const [creating, setCreating] = useState(false);
  const [q] = useDebouncedValue(search, 250);
  const query = useEventRooms({ q, status });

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
    if (query.data.rooms.length === 0)
      return (
        <Empty
          dashed
          icon={CalendarClock}
          title={q ? t('empty_search') : t('empty_title')}
          description={q ? undefined : t('empty_description')}
        />
      );
    return (
      <div className="overflow-x-auto rounded-lg border">
        <table className="w-full text-sm">
          <thead className="border-b text-left text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">{t('column_room')}</th>
              <th className="px-3 py-2 font-medium">{t('column_status')}</th>
              <th className="hidden px-3 py-2 font-medium md:table-cell">
                {t('column_access')}
              </th>
              <th className="px-3 py-2 font-medium">{t('column_capacity')}</th>
              <th className="hidden px-3 py-2 font-medium md:table-cell">
                {t('column_hosts')}
              </th>
            </tr>
          </thead>
          <tbody className="divide-y">
            {query.data.rooms.map((room) => (
              <tr key={room.id} className="hover:bg-accent/50">
                <td className="px-3 py-2">
                  <Link
                    href={`${baseHref}/${room.id}`}
                    className="font-medium hover:underline"
                  >
                    {room.title}
                  </Link>
                  <p className="break-all text-muted-foreground">{room.slug}</p>
                </td>
                <td className="px-3 py-2">
                  <EventRoomStatusBadge room={room} />
                </td>
                <td className="hidden px-3 py-2 md:table-cell">
                  {t(`access_${room.accessMode}`)}
                </td>
                <td className="whitespace-nowrap px-3 py-2 tabular-nums">
                  {room.capacity ?? t('capacity_unlimited')}
                </td>
                <td className="hidden px-3 py-2 md:table-cell">
                  {room.hosts
                    .map((host) => host.displayName || host.email)
                    .filter(Boolean)
                    .join(', ') || t('hosts_none')}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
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
            className="pl-9"
          />
        </div>
        <Select
          value={status}
          onValueChange={(value) =>
            setStatus(value as MeetEventRoomStatusFilter)
          }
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
        onCreated={(room) => router.push(`${baseHref}/${room.id}`)}
      />
    </div>
  );
}
