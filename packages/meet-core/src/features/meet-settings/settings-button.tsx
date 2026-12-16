'use client';

import { Settings2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import { openMeetSettings } from './open-settings';

/** Opens Meet settings from a workspace page. */
export function MeetSettingsButton({
  variant,
}: {
  /** A quiet icon beside a page title, or a named action. */
  variant: 'icon' | 'action';
}) {
  const t = useTranslations('meet.settings');
  return variant === 'icon' ? (
    <Button
      aria-label={t('open')}
      className="pointer-coarse:size-11"
      size="icon"
      title={t('open')}
      type="button"
      variant="ghost"
      onClick={(event) => openMeetSettings(undefined, event.currentTarget)}
    >
      <Settings2 aria-hidden="true" className="size-4" />
    </Button>
  ) : (
    <Button
      size="lg"
      type="button"
      variant="outline"
      onClick={(event) => openMeetSettings(undefined, event.currentTarget)}
    >
      <Settings2 aria-hidden="true" className="size-4" />
      {t('meeting_settings')}
    </Button>
  );
}
