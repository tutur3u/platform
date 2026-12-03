'use client';

import { Info } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import {
  MiraConsentInfoContent,
  type MiraNoticeMode,
} from '../../live-assistant/mira-consent-box';

/**
 * A small "About Mira" link that opens the full notice beside the control:
 * what Mira does with data, retention, readers and the privacy links, plus
 * `children` (the way to report someone under 18 while Mira is on).
 */
export function MiraAboutLink({
  mode = 'room',
  children,
}: {
  /** The meeting's notice, the one the participant's choice is hashed over. */
  mode?: MiraNoticeMode;
  children?: ReactNode;
}) {
  const t = useTranslations('meet.mira_consent');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          size="compact"
          variant="muted"
          className="pointer-coarse:h-11"
        >
          <Info aria-hidden className="size-3.5" />
          {t('about')}
        </Button>
      </PopoverTrigger>
      <PopoverContent
        aria-label={t('about')}
        align="end"
        side="bottom"
        collisionPadding={12}
        className="max-h-[min(28rem,var(--radix-popover-content-available-height))] w-[min(20rem,calc(100vw-1.5rem))] overflow-y-auto"
      >
        <div className="space-y-2 text-sm">
          <MiraConsentInfoContent mode={mode} accountFlow />
          {children}
        </div>
      </PopoverContent>
    </Popover>
  );
}
