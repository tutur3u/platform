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
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type KeyboardEvent, type ReactNode, useId, useState } from 'react';
import { CallMoreMeetingTiles } from './call-more-meeting';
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
 * The bento grid: tiles fill as many ~6.75rem columns as fit (three across the
 * menu), so two tiles share a row evenly and a lone tile spans it. `wide`
 * cells take two columns.
 */
const bentoGridClass =
  'grid grid-cols-[repeat(auto-fit,minmax(6.75rem,1fr))] gap-1.5';
const wideTileClass = 'col-span-2';

/** A labelled bento group of More tiles. */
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
      className="flex flex-col gap-1 has-[>div:empty]:hidden"
    >
      <ControlMenuLabel id={id}>{label}</ControlMenuLabel>
      <div className={bentoGridClass}>{children}</div>
    </div>
  );
}

/**
 * Arrow keys walk the tiles in reading order: Left and Right step like Up and
 * Down, so the grid stays reachable from the keyboard alone.
 */
function moveTileFocus(event: KeyboardEvent<HTMLElement>) {
  const key =
    event.key === 'ArrowRight'
      ? 'ArrowDown'
      : event.key === 'ArrowLeft'
        ? 'ArrowUp'
        : event.key;
  if (key === event.key) return moveMenuFocus(event);
  if ((event.target as HTMLElement).closest('input, textarea, [role="slider"]'))
    return;
  moveMenuFocus({
    key,
    target: event.target,
    currentTarget: event.currentTarget,
    preventDefault: () => event.preventDefault(),
  } as KeyboardEvent<HTMLElement>);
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
  phoneLayout = false,
  attention,
  room,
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
  /**
   * The bar is in its phone layout (below `md`), which shows only five
   * controls: every phone fallback shows here whatever the width.
   */
  phoneLayout?: boolean;
  /**
   * Classes for a dot on the trigger while something only More shows needs
   * attention, such as unread chat on a phone; they hide it where the bar
   * shows that control itself. Empty, the dot always shows; absent, no dot.
   */
  attention?: string;
  /** Room controls the bar holds from `xl` up: Attendance, Audio, Invite. */
  room?: ReactNode;
  /** Root-bar controls repeated here below the width that shows them. */
  phone: {
    /** Camera, when the phone row has no room for it. */
    camera?: ReactNode;
    /** Opens Audio, when the phone row has no room for it. */
    audio?: ReactNode;
    shareScreen?: ReactNode;
    chat: ReactNode;
    hand?: ReactNode;
    /** People, below the 430px the bar needs to show it. */
    people?: ReactNode;
    /** Activities, below the 380px the bar needs to show it. */
    activities?: ReactNode;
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
  // A phone fallback hides where the bar shows its control, except in the
  // phone layout, where the bar shows none of them.
  const below = (hidden: string) =>
    phoneLayout ? 'contents' : `contents ${hidden}`;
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
              data-call-more-trigger=""
              size="icon"
              type="button"
              variant="ghost"
            >
              <Ellipsis className="size-5" />
              {liveActivity && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-1 right-1 size-2 rounded-full bg-primary',
                    !phoneLayout && 'lg:hidden'
                  )}
                />
              )}
              {attention !== undefined && (
                <span
                  aria-hidden="true"
                  className={cn(
                    'absolute top-0.5 right-0.5 size-2.5 rounded-full bg-primary ring-2 ring-background',
                    attention
                  )}
                  data-slot="call-more-attention"
                />
              )}
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('more_actions')}</TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label={t('more_actions')}
        className={cn(
          'flex max-h-[min(36rem,75dvh)] max-w-[calc(100vw-1rem)] flex-col gap-3 overflow-y-auto overscroll-contain p-2.5',
          // The phone layout gives More the screen's width.
          phoneLayout ? 'w-screen' : 'w-96'
        )}
        side="top"
        sideOffset={8}
        collisionPadding={8}
        onKeyDown={moveTileFocus}
        onCloseAutoFocus={(event) => {
          // A tile that opened another popover, such as Audio, keeps focus there.
          if (
            document.activeElement?.closest(
              '[data-radix-popper-content-wrapper]'
            )
          )
            event.preventDefault();
        }}
      >
        <ControlMenuScope tiles onClose={() => setOpen(false)}>
          {/* Bar controls this width hides, then live shortcuts, as tiles. */}
          <div
            // From `lg` up the wide bar lands only live shortcuts here.
            className={cn(
              bentoGridClass,
              !phoneLayout && !liveMenu && 'lg:hidden'
            )}
          >
            {phone.camera}
            {phone.audio}
            {phone.shareScreen && (
              <div className={below('sm:hidden')}>{phone.shareScreen}</div>
            )}
            {phone.activities && (
              <div className={below('lg:hidden')}>{phone.activities}</div>
            )}
            {/* The phone layout keeps People and Chat in its header. */}
            {phoneLayout ? (
              // Stage fullscreen hides the phone header that holds them.
              <div data-slot="call-more-fullscreen-only">
                {phone.people}
                {phone.chat}
              </div>
            ) : (
              <>
                {phone.people && (
                  <div className="contents min-[430px]:hidden">
                    {phone.people}
                  </div>
                )}
                <div className="contents sm:hidden">{phone.chat}</div>
              </>
            )}
            {phone.hand && (
              <div className={below('lg:hidden')}>{phone.hand}</div>
            )}
            {liveMenu ? (
              <div className="contents">{liveMenu}</div>
            ) : (
              liveActivity && (
                <div className={below('lg:hidden')}>{liveActivity}</div>
              )
            )}
            {toolsMenu && <div className={below('lg:hidden')}>{toolsMenu}</div>}
          </div>
          {phone.reactions && (
            <div
              className={cn(
                'min-w-0 rounded-lg border border-border/60 bg-muted/50 p-1.5',
                !phoneLayout && 'lg:hidden'
              )}
            >
              {phone.reactions}
            </div>
          )}
          <MenuGroup label={t('more_groups.meeting')}>
            <CallMoreMeetingTiles />
            {room}
          </MenuGroup>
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
                <div className={recording ? wideTileClass : undefined}>
                  <ControlButton
                    icon={Captions}
                    label={aiT('title')}
                    opens="panel"
                    onClick={onOpenTranscript}
                  />
                </div>
              )}
            </MenuGroup>
          )}
          {mira && <MenuGroup label={t('more_groups.mira')}>{mira}</MenuGroup>}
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
                <div className={presence ? wideTileClass : undefined}>
                  <ControlButton
                    icon={Settings2}
                    label={t('settings_title')}
                    opens="dialog"
                    onClick={onOpenSettings}
                  />
                </div>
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
