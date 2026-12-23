'use client';

import { useFormatter, useTranslations } from 'next-intl';
import { getGreetingKey } from '../mira-chat-constants';
import { useMinute } from './use-home-glance';

export function HomeGreeting({ userName }: { userName?: string }) {
  const t = useTranslations('dashboard.greeting');
  const format = useFormatter();
  const now = useMinute();
  const greeting = t(getGreetingKey());
  return (
    <div className="flex min-w-0 flex-wrap items-baseline gap-x-3">
      <h2 className="min-w-0 truncate font-bold text-xl sm:text-2xl">
        {userName ? `${greeting}, ${userName}` : greeting}
      </h2>
      <time
        dateTime={now.toISOString()}
        className="text-muted-foreground text-sm first-letter:uppercase"
      >
        {format.dateTime(now, {
          weekday: 'long',
          day: 'numeric',
          month: 'long',
          timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
        })}
      </time>
    </div>
  );
}
