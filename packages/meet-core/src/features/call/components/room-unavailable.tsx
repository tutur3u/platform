'use client';

import { Home, LogIn, RefreshCw, TriangleAlert } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';

/**
 * Shown when the room's access or scenario lookup is unavailable. It names no
 * meeting, scenario or error, so an outage reveals nothing about the room.
 */
export function RoomUnavailable({ returnTo }: { returnTo: string }) {
  const t = useTranslations('meet.public');
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-12">
      <article
        aria-labelledby="room-unavailable-title"
        className="w-full max-w-xl space-y-8 rounded-2xl border bg-card p-6 shadow-elevation-1 sm:p-10"
      >
        <div className="space-y-4">
          <TriangleAlert aria-hidden className="size-6 text-muted-foreground" />
          <h1
            id="room-unavailable-title"
            className="font-semibold text-3xl tracking-tight sm:text-4xl"
          >
            {t('unavailable_title')}
          </h1>
          <p className="text-muted-foreground text-sm">
            {t('unavailable_hint')}
          </p>
        </div>
        <div className="grid gap-2 sm:grid-cols-2">
          <Button
            type="button"
            size="lg"
            className="sm:col-span-2"
            onClick={() => window.location.reload()}
          >
            <RefreshCw aria-hidden />
            {t('retry')}
          </Button>
          <Button asChild size="lg" variant="outline">
            <Link href={`/login?next=${encodeURIComponent(returnTo)}`}>
              <LogIn aria-hidden />
              {t('sign_in')}
            </Link>
          </Button>
          <Button asChild size="lg" variant="ghost">
            <Link href="/">
              <Home aria-hidden />
              {t('unavailable_back')}
            </Link>
          </Button>
        </div>
      </article>
    </main>
  );
}
