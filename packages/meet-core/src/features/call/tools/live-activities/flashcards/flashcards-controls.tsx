'use client';

import {
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  LocateFixed,
} from '@tuturuuu/icons';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { type ReactNode, useId } from 'react';
import { ToolAction, ToolIconAction } from '../../tool-ui';

/**
 * The deck at a glance: one segment per card, the current one solid and the
 * ones this person knows tinted. Decorative; the panel says it in words.
 */
export function DeckStrip({
  ids,
  position,
  known,
}: {
  ids: readonly string[];
  position: number;
  known: readonly string[];
}) {
  return (
    <div aria-hidden="true" className="mx-auto flex w-full max-w-2xl gap-1">
      {ids.map((id, at) => (
        <span
          key={id}
          className={cn(
            'h-1.5 min-w-0 flex-1 rounded-full',
            at === position
              ? 'bg-primary'
              : known.includes(id)
                ? 'bg-primary/40'
                : 'bg-muted'
          )}
        />
      ))}
    </div>
  );
}

/** Previous and next around whatever sits in the middle. */
export function DeckNav({
  position,
  total,
  onGo,
  children,
}: {
  position: number;
  total: number;
  onGo: (next: number) => void;
  children?: ReactNode;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  return (
    <div className="flex flex-wrap items-center justify-center gap-2">
      <ToolIconAction
        icon={ChevronLeft}
        label={t('previous')}
        disabled={position === 0}
        onClick={() => onGo(position - 1)}
      />
      {children}
      <ToolIconAction
        icon={ChevronRight}
        label={t('next')}
        disabled={position >= total - 1}
        onClick={() => onGo(position + 1)}
      />
    </div>
  );
}

/** The host's reveal: what the room sees of the card on show. */
export function RevealAction({
  front,
  flipped,
  onReveal,
}: {
  front: string;
  flipped: boolean;
  onReveal: () => void;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  return (
    <ToolAction
      icon={flipped ? EyeOff : Eye}
      label={t(flipped ? 'hide' : 'reveal')}
      // The name starts with the visible label and says which card.
      aria-label={`${t(flipped ? 'hide' : 'reveal')}: ${front}`}
      variant={flipped ? 'outline' : 'default'}
      aria-pressed={flipped}
      onClick={onReveal}
    />
  );
}

/** Takes a self-studying person back to the card the host is showing. */
export function FollowHostAction({ onFollow }: { onFollow: () => void }) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  return (
    <ToolAction
      icon={LocateFixed}
      label={t('follow_host')}
      onClick={onFollow}
    />
  );
}

/** Managers open or close self-study for the whole room. */
export function SelfStudySwitch({
  open,
  onChange,
}: {
  open: boolean;
  onChange: (open: boolean) => void;
}) {
  const t = useTranslations('meet.call.live_activities.flashcards');
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3 rounded-2xl border px-4 py-3">
      <div className="grid min-w-0 gap-0.5">
        <Label htmlFor={id}>{t('self_study')}</Label>
        <p className="text-muted-foreground text-xs" id={`${id}-hint`}>
          {t('self_study_hint')}
        </p>
      </div>
      <Switch
        aria-describedby={`${id}-hint`}
        checked={open}
        id={id}
        onCheckedChange={onChange}
      />
    </div>
  );
}
