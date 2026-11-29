'use client';

import { Link2 } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useCallShortLinks } from './call-short-link-context';
import { ControlButton } from './control-button';

export function CallShortLinkMenuItem() {
  const shortLinks = useCallShortLinks();
  const t = useTranslations('meet.call.short_link');
  if (
    !shortLinks ||
    shortLinks.denied ||
    (shortLinks.query.data && !shortLinks.canCreate && !shortLinks.current) ||
    shortLinks.query.data?.eligible === false
  )
    return null;
  return (
    <ControlButton
      icon={Link2}
      label={t('title')}
      onClick={() => shortLinks.setShareOpen(true)}
    />
  );
}
