'use client';

import { Link2 } from '@tuturuuu/icons';
import { useTranslations } from 'next-intl';
import { useCallShortLinks } from './call-short-link-context';
import { ControlButton } from './control-button';

/** Whether this person may see the More menu's short link row. */
export function useShowsShortLinkRow() {
  const shortLinks = useCallShortLinks();
  return (
    !!shortLinks &&
    !shortLinks.denied &&
    !(shortLinks.query.data && !shortLinks.canCreate && !shortLinks.current) &&
    shortLinks.query.data?.eligible !== false
  );
}

export function CallShortLinkMenuItem() {
  const shortLinks = useCallShortLinks();
  const shows = useShowsShortLinkRow();
  const t = useTranslations('meet.call.short_link');
  if (!shortLinks || !shows) return null;
  return (
    <ControlButton
      icon={Link2}
      label={t('title')}
      opens="dialog"
      onClick={() => shortLinks.setShareOpen(true)}
    />
  );
}
