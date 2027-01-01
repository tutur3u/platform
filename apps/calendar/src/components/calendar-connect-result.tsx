'use client';

import { toast } from '@tuturuuu/ui/sonner';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useTranslations } from 'next-intl';
import { useEffect } from 'react';
import {
  CALENDAR_CONNECT_ERROR_PARAM,
  parseCalendarConnectFailure,
} from '@/lib/calendar/calendar-connect-failure';
import { calendarApiPath } from '@/runtime/calendar-api-path';

const START_PATHS = {
  google: '/api/v1/calendar/auth',
  microsoft: '/api/v1/calendar/auth/microsoft',
} as const;
const PROVIDER_NAMES = { google: 'Google', microsoft: 'Microsoft' } as const;

/** Tells why a connection failed and starts it again with a new request. */
export function CalendarConnectResult({ wsId }: { wsId: string }) {
  const t = useTranslations('calendar');
  const router = useRouter();
  const pathname = usePathname();
  const search = useSearchParams();
  const reason = parseCalendarConnectFailure(
    search.get(CALENDAR_CONNECT_ERROR_PARAM)
  );
  const named = search.get('provider');
  const provider = named === 'google' || named === 'microsoft' ? named : null;
  const rest = new URLSearchParams(search.toString());
  rest.delete(CALENDAR_CONNECT_ERROR_PARAM);
  rest.delete('provider');
  const cleanPath = rest.size ? `${pathname}?${rest}` : pathname;

  useEffect(() => {
    if (!reason || !provider) return;
    const start = new URLSearchParams({ wsId, navigation: '1' });
    toast.error(
      t(`connect_result.${reason}`, { provider: PROVIDER_NAMES[provider] }),
      {
        id: 'calendar-connect-result',
        duration: Number.POSITIVE_INFINITY,
        closeButton: true,
        action: {
          label: t('connect_result.try_again'),
          onClick: () =>
            window.location.assign(
              `${calendarApiPath(START_PATHS[provider])}?${start}`
            ),
        },
      }
    );
    // A reload or a shared link must not show the message again.
    router.replace(cleanPath, { scroll: false });
  }, [cleanPath, provider, reason, router, t, wsId]);

  return null;
}
