'use client';

import {
  Captions,
  CircleDot,
  Ellipsis,
  Settings2,
  Square,
  UsersRound,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId, useState } from 'react';
import { useCallMoreMiraRows } from './call-more-mira';
import {
  CallShortLinkMenuItem,
  useShowsShortLinkRow,
} from './call-short-link-menu-item';
import {
  ControlButton,
  ControlMenuLabel,
  ControlMenuScope,
  ControlSwitchRow,
  controlButtonClass,
} from './control-button';
import { moveMenuFocus } from './menu-focus';

/**
 * A labelled group of More rows. Groups after the first are separated by a
 * rule; an empty group renders nothing.
 */
function MenuGroup({
  label,
  children,
}: {
  label: string;
  children: ReactNode;
}) {
  const id = useId();
  return (
    <div
      role="group"
      aria-labelledby={id}
      data-menu-group=""
      className="flex flex-col gap-0.5 [[data-menu-group]+&]:mt-1 [[data-menu-group]+&]:border-t [[data-menu-group]+&]:pt-1"
    >
      <ControlMenuLabel id={id}>{label}</ControlMenuLabel>
      {children}
    </div>
  );
}

/**
 * The root bar's More menu. Phone fallbacks for controls the bar hides at
 * narrow widths come first, then the groups: recording and the transcript,
 * Mira (for people who manage her), sharing and guiding the room, layout and
 * effects, and settings. Rows that
 * open a dialog or panel end with a chevron; only true on/off states are
 * switches.
 */
export function CallMoreMenu({
  phone,
  liveActivity,
  liveMenu,
  toolsMenu,
  recording,
  onOpenTranscript,
  guidance,
  share,
  appearance,
  onOpenSettings,
  presence,
}: {
  /** Root-bar controls repeated here below the width that shows them. */
  phone: {
    shareScreen?: ReactNode;
    chat: ReactNode;
    hand: ReactNode;
    reactions?: ReactNode;
  };
  liveActivity?: ReactNode;
  /**
   * Every live shortcut, at all widths, for people with no other way to reach
   * them. Without it, phones get the bar's live shortcut here.
   */
  liveMenu?: ReactNode;
  /** Legacy tool rows for phones when the bar has no Activities entry. */
  toolsMenu?: ReactNode;
  recording?: { on?: boolean; busy?: boolean; toggle: () => void };
  /** Opens the transcript and notes panel, which owns its own start and stop. */
  onOpenTranscript?: () => void;
  /** The Follow & Summon entry. */
  guidance?: ReactNode;
  /** Rows that bring people in, such as the stage join QR or a short link. */
  share?: ReactNode;
  /** Layout and camera effects rows; absent in presence-only rooms. */
  appearance?: ReactNode;
  onOpenSettings?: () => void;
  presence?: { on: boolean; onChange: (enabled: boolean) => void };
}) {
  const t = useTranslations('meet.call');
  const aiT = useTranslations('meet.ai');
  const [open, setOpen] = useState(false);
  const shortLink = useShowsShortLinkRow();
  const mira = useCallMoreMiraRows();
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={t(
                liveActivity ? 'more_actions_activity' : 'more_actions'
              )}
              className={controlButtonClass}
              size="icon"
              type="button"
              variant="ghost"
            >
              <Ellipsis className="size-5" />
              {liveActivity && (
                <span
                  aria-hidden="true"
                  className="absolute top-1 right-1 size-2 rounded-full bg-primary sm:hidden"
                />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('more_actions')}</TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label={t('more_actions')}
        className="flex max-h-[min(36rem,75dvh)] w-76 max-w-[calc(100vw-1rem)] flex-col gap-0.5 overflow-y-auto p-1.5"
        side="top"
        sideOffset={8}
        onKeyDown={moveMenuFocus}
      >
        <ControlMenuScope onClose={() => setOpen(false)}>
          {phone.shareScreen && (
            <div className="sm:hidden">{phone.shareScreen}</div>
          )}
          <div className="min-[360px]:hidden">{phone.chat}</div>
          <div className="md:hidden">{phone.hand}</div>
          {phone.reactions && (
            <div className="min-w-0 px-1 sm:hidden">{phone.reactions}</div>
          )}
          {liveMenu ? (
            <div className="flex flex-col gap-0.5">{liveMenu}</div>
          ) : (
            liveActivity && (
              <div className="flex flex-col gap-0.5 sm:hidden">
                {liveActivity}
              </div>
            )
          )}
          {toolsMenu && (
            <div className="flex flex-col gap-0.5 sm:hidden">{toolsMenu}</div>
          )}
          {(recording || onOpenTranscript) && (
            <MenuGroup label={t('more_groups.recording')}>
              {recording && (
                <ControlButton
                  active={recording.on}
                  icon={recording.on ? Square : CircleDot}
                  busy={recording.busy}
                  attention={recording.on}
                  label={
                    recording.on ? t('stop_recording') : t('start_recording')
                  }
                  onClick={recording.toggle}
                />
              )}
              {onOpenTranscript && (
                <ControlButton
                  icon={Captions}
                  label={aiT('title')}
                  opens="panel"
                  onClick={onOpenTranscript}
                />
              )}
            </MenuGroup>
          )}
          {mira && (
            <MenuGroup label={t('more_groups.mira')}>{mira}</MenuGroup>
          )}
          {(guidance || share || shortLink) && (
            <MenuGroup label={t('more_groups.guidance')}>
              {guidance}
              {share}
              {shortLink && <CallShortLinkMenuItem />}
            </MenuGroup>
          )}
          {appearance && (
            <MenuGroup label={t('more_groups.appearance')}>
              {appearance}
            </MenuGroup>
          )}
          {(onOpenSettings || presence) && (
            <MenuGroup label={t('more_groups.settings')}>
              {onOpenSettings && (
                <ControlButton
                  icon={Settings2}
                  label={t('settings_title')}
                  opens="dialog"
                  onClick={onOpenSettings}
                />
              )}
              {presence && (
                <ControlSwitchRow
                  icon={UsersRound}
                  label={t('presence_only')}
                  checked={presence.on}
                  onCheckedChange={presence.onChange}
                />
              )}
            </MenuGroup>
          )}
        </ControlMenuScope>
      </PopoverContent>
    </Popover>
  );
}
