'use client';
import {
  HandHeart,
  Heart,
  Laugh,
  PartyPopper,
  Plus,
  Smile,
  Sparkles,
  ThumbsUp,
} from '@tuturuuu/icons';
import { type MeetReaction, toReactionEmoji } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import dynamic from 'next/dynamic';
import { useTranslations } from 'next-intl';
import { type ComponentType, useState } from 'react';
import {
  readRecentReactionEmoji,
  rememberRecentReactionEmoji,
} from '../reactions/recent-reactions';
import { EmojiBrowserSkeleton } from '../reactions/emoji-browser-skeleton';
import { CallPanelBoundary } from './call-panel-boundary';
import { controlButtonClass } from './control-bar';
import { useCloseCallOverflow } from './control-button';

const EmojiBrowser = dynamic(() => import('../reactions/emoji-browser'), {
  loading: function EmojiBrowserLoading() {
    const t = useTranslations('meet.call');
    return (
      <EmojiBrowserSkeleton
        srLabel={t('reaction_loading')}
        className="h-72 w-[min(18rem,calc(100vw-2.5rem))]"
      />
    );
  },
});

/** One icon and token tone per reaction, shared by the picker and the overlay. */
export const REACTION_ICONS: Record<
  MeetReaction,
  { icon: ComponentType<{ className?: string }>; tone: string }
> = {
  like: { icon: ThumbsUp, tone: 'text-dynamic-blue' },
  heart: { icon: Heart, tone: 'text-dynamic-red' },
  clap: { icon: HandHeart, tone: 'text-dynamic-pink' },
  laugh: { icon: Laugh, tone: 'text-dynamic-yellow' },
  wow: { icon: Sparkles, tone: 'text-dynamic-purple' },
  celebrate: { icon: PartyPopper, tone: 'text-dynamic-orange' },
};
export const REACTIONS = Object.keys(REACTION_ICONS) as MeetReaction[];

export function ReactionIcon({
  reaction,
  className,
}: {
  reaction: MeetReaction;
  className?: string;
}) {
  const { icon: Icon, tone } = REACTION_ICONS[reaction];
  return <Icon className={cn(tone, className)} />;
}

/**
 * The six reactions as icon buttons, the person's recent custom emoji and a
 * "+" that opens the full emoji set. Any pick sends the reaction and closes
 * the menu it sits in. Buttons share the row's width and wrap onto a second
 * line before any would be clipped or scroll sideways.
 */
export function ReactionPicker({
  react,
  reactEmoji,
  onPicked,
}: {
  react: (reaction: MeetReaction) => void;
  /** Sends a custom emoji; omitted where the room does not accept them. */
  reactEmoji?: (emoji: string) => void;
  onPicked?: () => void;
}) {
  const t = useTranslations('meet.call');
  const closeOverflow = useCloseCallOverflow();
  const [recent, setRecent] = useState(readRecentReactionEmoji);
  const [browsing, setBrowsing] = useState(false);
  const done = () => (onPicked ?? closeOverflow)?.();
  const sendEmoji = (picked: string) => {
    const emoji = toReactionEmoji(picked);
    if (!reactEmoji || !emoji) return;
    reactEmoji(emoji);
    setRecent(rememberRecentReactionEmoji(emoji));
    setBrowsing(false);
    done();
  };
  return (
    <div className="grid min-w-0 gap-1">
      <fieldset className="flex w-full min-w-0 flex-wrap items-center justify-between gap-1 border-0 p-0">
        <legend className="sr-only">{t('reactions')}</legend>
        {REACTIONS.map((reaction) => (
          <Button
            key={reaction}
            type="button"
            size="icon"
            variant="ghost"
            shape="pill"
            className="size-10 shrink-0"
            aria-label={t(`reaction_${reaction}`)}
            title={t(`reaction_${reaction}`)}
            onClick={() => {
              react(reaction);
              done();
            }}
          >
            <ReactionIcon reaction={reaction} className="size-5" />
          </Button>
        ))}
        {reactEmoji && (
          <>
            {recent.map((emoji) => (
              <Button
                key={emoji}
                type="button"
                size="icon"
                variant="ghost"
                shape="pill"
                className="size-10 shrink-0"
                aria-label={t('reaction_custom', { emoji })}
                onClick={() => sendEmoji(emoji)}
              >
                <span className="text-xl">{emoji}</span>
              </Button>
            ))}
            <Button
              type="button"
              size="icon"
              variant={browsing ? 'secondary' : 'ghost'}
              shape="pill"
              className="size-10 shrink-0"
              aria-label={t('reaction_more')}
              title={t('reaction_more')}
              aria-expanded={browsing}
              onClick={() => setBrowsing((open) => !open)}
            >
              <Plus className="size-5" />
            </Button>
          </>
        )}
      </fieldset>
      {reactEmoji && browsing && (
        <CallPanelBoundary>
          <EmojiBrowser onPick={sendEmoji} />
        </CallPanelBoundary>
      )}
    </div>
  );
}

/** Root-bar reactions entry: one round control that opens the picker above it. */
export function CallReactionsMenu({
  react,
  reactEmoji,
}: {
  react: (reaction: MeetReaction) => void;
  reactEmoji?: (emoji: string) => void;
}) {
  const t = useTranslations('meet.call');
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <Tooltip>
        <TooltipTrigger asChild>
          <PopoverTrigger asChild>
            <Button
              aria-label={t('reactions')}
              className={controlButtonClass}
              size="icon"
              type="button"
              variant="ghost"
            >
              <Smile className="size-5" />
            </Button>
          </PopoverTrigger>
        </TooltipTrigger>
        <TooltipContent>{t('reactions')}</TooltipContent>
      </Tooltip>
      <PopoverContent
        aria-label={t('reactions')}
        className="w-auto max-w-[calc(100vw-1.5rem)] rounded-3xl p-1 has-[[data-emoji-browser]]:rounded-2xl"
        collisionPadding={12}
        side="top"
        sideOffset={8}
      >
        <ReactionPicker
          react={react}
          reactEmoji={reactEmoji}
          onPicked={() => setOpen(false)}
        />
      </PopoverContent>
    </Popover>
  );
}
