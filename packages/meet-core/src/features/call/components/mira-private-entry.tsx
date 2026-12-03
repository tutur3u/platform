'use client';

import { ChevronRight, Lock } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { useTranslations } from 'next-intl';
import type { LiveSessionSnapshot } from '../../live-assistant/live-session-store';
import { LiveVoiceSelect } from '../../live-assistant/live-voice-select';

/**
 * The header control's way into the Private Assistant: it opens that
 * assistant's consent dialog. The compact row in the Mira popover leaves the
 * voice to the Mira settings page; the full entry keeps the voice beside it.
 */
export function MiraPrivateEntry({
  session,
  onOpen,
  compact = false,
}: {
  session: LiveSessionSnapshot;
  onOpen: () => void;
  compact?: boolean;
}) {
  const t = useTranslations('meet.live');
  if (compact)
    return (
      <Button
        type="button"
        size="sm"
        variant="ghost"
        className="-mx-2 w-[calc(100%+1rem)] justify-start pointer-coarse:h-11"
        onClick={onOpen}
      >
        <Lock aria-hidden className="size-4" />
        <span className="flex-1 text-left font-normal">
          {t('open_private')}
        </span>
        <ChevronRight aria-hidden className="size-4 text-muted-foreground" />
      </Button>
    );
  const live = !['idle', 'error', 'ended'].includes(session.status);
  return (
    <div className="space-y-2 border-t pt-2 first:border-t-0 first:pt-0">
      <Button
        type="button"
        size="sm"
        variant="outline"
        className="w-full justify-start"
        onClick={onOpen}
      >
        <Lock aria-hidden className="size-4" />
        {t('open_private')}
      </Button>
      <LiveVoiceSelect locked={live} />
    </div>
  );
}
