'use client';

import { CalendarClock, ChevronDown, Loader2, Video } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@tuturuuu/ui/dropdown-menu';
import { useTranslations } from 'next-intl';
import type { Ref } from 'react';
import { useHydrated } from '../prejoin/use-hydrated';

/**
 * One split control for creating meetings: the main half starts an instant
 * meeting and the chevron opens the other ways to create one (Schedule).
 * Both halves share the Button height and the outer radius of their sibling
 * buttons; the wrapper squares the seam corners and draws the 1px divider,
 * so each half keeps the Button's own variant and size.
 * Below `sm` each half is at least 44px tall for touch.
 */
export function NewMeetingSplitButton({
  busy,
  onIntent,
  onSchedule,
  onStart,
  optionsRef,
  startRef,
}: {
  busy: boolean;
  /** Hover or focus on the main half, before a click commits to it. */
  onIntent?: () => void;
  onSchedule: () => void;
  onStart: () => void;
  /** The chevron, so a dialog opened from its menu can return focus to it. */
  optionsRef?: Ref<HTMLButtonElement>;
  /** New meeting itself, where focus returns when its pre-join stage closes. */
  startRef?: Ref<HTMLButtonElement>;
}) {
  const t = useTranslations('meet.meetings');
  // Server HTML shows both halves before their handlers exist; they stay
  // busy until hydration so a press is never silently dropped.
  const hydrated = useHydrated();
  const pending = busy || !hydrated;
  return (
    <div
      className="inline-flex items-center *:first:rounded-r-none *:last:rounded-l-none *:last:border-primary-foreground/20 *:last:border-l"
      data-slot="split-button"
    >
      <Button
        aria-busy={pending}
        className="focus-visible:z-10 max-sm:h-11"
        data-hydrated={hydrated ? 'true' : 'false'}
        disabled={pending}
        onClick={onStart}
        onFocus={onIntent}
        onPointerEnter={onIntent}
        ref={startRef}
        size="sm"
      >
        {pending ? (
          <Loader2
            aria-hidden
            className="size-4 animate-spin motion-reduce:animate-none"
          />
        ) : (
          <Video aria-hidden className="size-4" />
        )}
        {t('create')}
      </Button>
      <DropdownMenu modal={false}>
        <DropdownMenuTrigger asChild>
          <Button
            aria-label={t('create_options')}
            ref={optionsRef}
            className="w-8 focus-visible:z-10 max-sm:h-11 max-sm:w-11"
            disabled={pending}
            size="sm"
          >
            <ChevronDown aria-hidden className="size-4" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="end" className="min-w-36">
          <DropdownMenuItem className="max-sm:min-h-11" onSelect={onSchedule}>
            <CalendarClock aria-hidden className="size-4" />
            {t('schedule_later')}
          </DropdownMenuItem>
        </DropdownMenuContent>
      </DropdownMenu>
    </div>
  );
}
