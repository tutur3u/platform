'use client';

import { Settings } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import type { MiraNoticeMode } from '../../live-assistant/mira-consent-box';
import { MiraAboutLink } from './mira-about-link';

/**
 * The Mira popover's last row: a link to the Mira settings page (voice,
 * audience, language) where the call offers one, and the About Mira notice.
 */
export function RoomMiraFooter({
  mode,
  onSettings,
  children,
}: {
  mode?: MiraNoticeMode;
  onSettings?: () => void;
  /** Extra notice content, such as reporting someone under 18. */
  children?: ReactNode;
}) {
  const t = useTranslations('meet.live');
  return (
    <div className="-mx-1 flex items-center justify-between gap-1 border-t pt-2">
      {onSettings ? (
        <Button
          type="button"
          size="compact"
          variant="ghost"
          className="text-muted-foreground pointer-coarse:h-11"
          onClick={onSettings}
        >
          <Settings aria-hidden className="size-3.5" />
          {t('settings_link')}
        </Button>
      ) : (
        <span aria-hidden />
      )}
      <MiraAboutLink mode={mode}>{children}</MiraAboutLink>
    </div>
  );
}
