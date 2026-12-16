'use client';
import { Ellipsis, Settings2, Share2 } from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { useTranslations } from 'next-intl';
import { type ReactNode, type RefObject, useRef } from 'react';
import { useOpenMeetSettings } from '../../meet-settings/open-settings';
import {
  useNarrowPhoneViewport,
  usePhoneChrome,
} from '../phone/use-phone-chrome';
import { useCallShortLinks } from './call-short-link-context';
import { MeetingActionHint } from './meeting-action-hint';
import { topBarButtonClass, topBarIconClass } from './top-bar-button';

type Slot = { label?: string; node: ReactNode };

/** The call bar's More button, on screen at every width of the wide header. */
const barMoreTrigger: RefObject<HTMLElement | null> = {
  get current() {
    if (typeof document === 'undefined') return null;
    return document.querySelector<HTMLElement>('[data-call-more-trigger]');
  },
};

/**
 * The call header's controls. Wide screens, and phones without the redesigned
 * flow, get them in the original order; settings open from the call bar's More
 * menu there. On a phone with the redesigned flow the top bar keeps the timers,
 * the Mira control and Share, and everything else moves into one More menu, so
 * the header stays a single row.
 */
export function CallHeaderActions({
  notice,
  mira,
  audio,
  settings,
  clock,
  share,
}: {
  notice: ReactNode;
  mira?: ReactNode;
  /** Playback volume and audio protection, in one button. */
  audio?: ReactNode;
  /**
   * The settings dialog, given the control that takes focus when the one that
   * opened it is gone. It stays mounted outside More, so links elsewhere in
   * the call open it while More is closed.
   */
  settings: (fallback: RefObject<HTMLElement | null>) => ReactNode;
  clock: ReactNode;
  share: ReactNode;
}) {
  const t = useTranslations('meet.call');
  const phone = usePhoneChrome();
  const narrowPhone = useNarrowPhoneViewport();
  const openSettings = useOpenMeetSettings();
  const moreTrigger = useRef<HTMLButtonElement>(null);
  const dialog = settings(phone ? moreTrigger : barMoreTrigger);
  // With call short links, Share's dialog opens from its context, so on narrow
  // phones the dialog stays mounted and the bar's More can open it too.
  const shortLinks = useCallShortLinks();
  if (!phone)
    return (
      <>
        {dialog}
        {notice}
        {mira}
        {audio}
        {clock}
        {share}
      </>
    );
  // Only settings live in More on regular phones (390px+); on ultra-narrow
  // viewports (320px), Share also moves into More so the single row never
  // overflows even when the <1h countdown pill expands.
  const rows: Slot[] = [
    ...(narrowPhone
      ? [
          {
            label: t('share.button'),
            node: shortLinks ? (
              <Button
                aria-label={t('share.button')}
                size="icon"
                type="button"
                variant="ghost"
                shape="pill"
                onClick={() => shortLinks.setShareOpen(true)}
              >
                <Share2 aria-hidden="true" className="size-4" />
              </Button>
            ) : (
              share
            ),
          },
        ]
      : []),
    { label: t('audio_control'), node: audio },
    {
      label: t('settings_title'),
      node: openSettings ? (
        <Button
          aria-label={t('settings_title')}
          size="icon"
          type="button"
          variant="ghost"
          shape="pill"
          onClick={() => openSettings()}
        >
          <Settings2 aria-hidden="true" className="size-4" />
        </Button>
      ) : null,
    },
  ];
  return (
    <>
      {dialog}
      {clock}
      {notice}
      {mira}
      {narrowPhone
        ? shortLinks && <div className="hidden">{share}</div>
        : share}
      <Popover>
        <MeetingActionHint label={t('more_actions')}>
          <PopoverTrigger asChild>
            <button
              ref={moreTrigger}
              aria-label={t('more_actions')}
              className={topBarButtonClass}
              data-slot="header-more-trigger"
              type="button"
            >
              <Ellipsis aria-hidden="true" className={topBarIconClass} />
            </button>
          </PopoverTrigger>
        </MeetingActionHint>
        <PopoverContent align="end" className="w-72 p-2">
          <ul className="grid gap-1">
            {rows
              .filter((row) => !!row.node)
              .map((row, index) => (
                <li
                  className="flex min-h-11 cursor-pointer items-center gap-3 rounded-xl px-1 hover:bg-accent [&_button]:size-11 [&_button]:shrink-0"
                  key={row.label ?? index}
                  onClick={(event) => {
                    // The whole row is the target: a tap on the label opens the
                    // control. Clicks inside the control's own popover reach this
                    // handler through the React tree and must not toggle it again.
                    const target = event.target as HTMLElement;
                    if (!event.currentTarget.contains(target)) return;
                    if (target.closest('button')) return;
                    event.currentTarget.querySelector('button')?.click();
                  }}
                >
                  {row.node}
                  {row.label && (
                    <span className="min-w-0 flex-1 truncate text-sm">
                      {row.label}
                    </span>
                  )}
                </li>
              ))}
          </ul>
        </PopoverContent>
      </Popover>
    </>
  );
}
