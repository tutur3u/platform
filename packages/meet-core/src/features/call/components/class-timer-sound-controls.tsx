'use client';

import { Volume2, VolumeX } from '@tuturuuu/icons';
import { type ClassTimer, classTimerSoundsOn } from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Switch } from '@tuturuuu/ui/switch';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { cn } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { useId } from 'react';
import { useClassTimerSoundMute } from '../hooks/use-class-timer-sound-mute';

/**
 * This viewer's mute for the room timer's sounds, on the timer itself. It
 * shows only while the host has Timer sounds on, and is kept per device.
 */
export function ClassTimerSoundMuteButton({
  timer,
  className,
}: {
  timer: Pick<ClassTimer, 'sounds'>;
  className?: string;
}) {
  const t = useTranslations('meet.call');
  const { muted, setMuted } = useClassTimerSoundMute();
  if (!classTimerSoundsOn(timer)) return null;
  const label = t(
    muted ? 'class_timer_sounds_unmute' : 'class_timer_sounds_mute'
  );
  const Icon = muted ? VolumeX : Volume2;
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          type="button"
          size="icon"
          variant="ghost"
          aria-label={label}
          aria-pressed={muted}
          className={cn('size-8 shrink-0 pointer-coarse:size-11', className)}
          data-slot="class-timer-sound-mute"
          onClick={() => setMuted(!muted)}
        >
          <Icon aria-hidden="true" className="size-4" />
        </Button>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}

/**
 * The host's Timer sounds switch on the Timer page. Before a timer runs it
 * sets the next timer's sounds; while one runs, the host turns them on or
 * off for the room. Co-hosts set it only when they start a timer.
 */
export function ClassTimerSoundSetting({
  checked,
  disabled,
  onCheckedChange,
}: {
  checked: boolean;
  disabled?: boolean;
  onCheckedChange: (checked: boolean) => void;
}) {
  const t = useTranslations('meet.call');
  const id = useId();
  return (
    <div className="flex items-center justify-between gap-3">
      <label className="font-medium text-sm" htmlFor={id}>
        {t('class_timer_sounds')}
      </label>
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onCheckedChange}
      />
    </div>
  );
}
