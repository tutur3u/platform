'use client';

import type { MeetEventRoomJoinResolution } from '@tuturuuu/internal-api/infrastructure/meet-event-rooms';
import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CallPreparation } from '../call/components/call-preparation';

export type EventRoomBlockedResolution = Exclude<
  MeetEventRoomJoinResolution,
  { status: 'ready' } | { status: 'not_found' }
>;

/**
 * Settled, non-joinable outcomes for `/e/<slug>`. A ready room redirects to
 * the normal `/r/<code>` join flow and an unknown slug renders not-found, so
 * neither reaches this view.
 */
export function EventRoomJoinState({
  resolution,
  returnTo,
}: {
  resolution: EventRoomBlockedResolution;
  returnTo: string;
}) {
  const t = useTranslations('meet.event_rooms');
  const signInHref = `/login?next=${encodeURIComponent(returnTo)}`;

  switch (resolution.status) {
    case 'archived':
      return (
        <CallPreparation
          busy={false}
          meetingName={resolution.title}
          title={t('archived_title')}
          description={t('archived_hint')}
        >
          <Button asChild variant="outline">
            <Link href="/">{t('go_to_meet')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'paused':
      return (
        <CallPreparation
          busy={false}
          meetingName={resolution.title}
          title={t('paused_title')}
          description={t('paused_hint')}
        >
          <Button asChild variant="outline">
            <Link href={returnTo}>{t('retry')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'sign_in_required':
      return (
        <CallPreparation
          busy={false}
          meetingName={resolution.title}
          title={t('sign_in_title')}
          description={t('sign_in_hint')}
        >
          <Button asChild>
            <Link href={signInHref}>{t('sign_in')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'not_allowlisted':
      return (
        <CallPreparation
          busy={false}
          meetingName={resolution.title}
          title={t('not_allowlisted_title')}
          description={
            resolution.email
              ? t('not_allowlisted_hint_email', { email: resolution.email })
              : t('not_allowlisted_hint')
          }
        >
          <Button asChild variant="outline">
            <Link href={signInHref}>{t('switch_account')}</Link>
          </Button>
        </CallPreparation>
      );
    default: {
      const exhaustive: never = resolution;
      return exhaustive;
    }
  }
}
