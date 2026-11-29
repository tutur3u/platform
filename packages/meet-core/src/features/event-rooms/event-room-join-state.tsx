'use client';

import { Button } from '@tuturuuu/ui/button';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { CallPreparation } from '../call/components/call-preparation';
import type { EventRoomBlockedResolution } from './resolve-event-room-join';

export type { EventRoomBlockedResolution };

/**
 * Settled, non-joinable outcomes for `/e/<slug>`. A joinable room redirects to
 * its call path and an unknown slug renders not-found, so neither reaches
 * this view.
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
    case 'feature_disabled':
      return (
        <CallPreparation
          busy={false}
          title={t('unavailable_title')}
          description={t('unavailable_hint')}
        >
          <Button asChild variant="outline">
            <Link href={returnTo}>{t('retry')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'room_archived':
      return (
        <CallPreparation
          busy={false}
          title={t('archived_title')}
          description={t('archived_hint')}
        >
          <Button asChild variant="outline">
            <Link href="/">{t('go_to_meet')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'room_disabled':
      return (
        <CallPreparation
          busy={false}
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
          title={t('sign_in_title')}
          description={t('sign_in_hint')}
        >
          <Button asChild>
            <Link href={signInHref}>{t('sign_in')}</Link>
          </Button>
        </CallPreparation>
      );
    case 'access_denied':
      return (
        <CallPreparation
          busy={false}
          title={t('not_allowlisted_title')}
          description={t('not_allowlisted_hint')}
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
