'use client';

import { Info, Settings2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';

/**
 * The panel's quiet details behind one icon: settings rows for people who
 * manage the meeting, and how consent and audio handling work.
 */
export function MeetingAiPanelOptions({
  settings,
  perSpeaker,
}: {
  settings?: ReactNode;
  perSpeaker: boolean;
}) {
  const t = useTranslations('meet.ai');
  const Icon = settings ? Settings2 : Info;
  const label = t(settings ? 'panel_options' : 'privacy_more');
  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="group/trigger size-8 shrink-0 pointer-coarse:size-11"
          aria-label={label}
          title={label}
        >
          <Icon
            aria-hidden
            className="size-4 text-muted-foreground group-hover/trigger:text-accent-foreground"
          />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="w-[min(20rem,calc(100vw-2rem))]">
        <div className="grid gap-4">
          {settings ? <div className="grid gap-3">{settings}</div> : null}
          <section
            data-testid="meeting-ai-consent"
            aria-label={t('privacy_more')}
            className={
              settings
                ? 'space-y-1.5 border-t pt-3 text-muted-foreground text-xs leading-relaxed'
                : 'space-y-1.5 text-muted-foreground text-xs leading-relaxed'
            }
          >
            <p className="font-medium text-foreground text-sm">
              {t('privacy_more')}
            </p>
            {perSpeaker && <p>{t('self_body')}</p>}
            <p>{t(perSpeaker ? 'self_notice' : 'notice')}</p>
          </section>
        </div>
      </PopoverContent>
    </Popover>
  );
}
