'use client';
import {
  AppWindow,
  Check,
  Clapperboard,
  MonitorX,
  PictureInPicture2,
  Volume2,
  VolumeX,
} from '@tuturuuu/icons';
import { Button } from '@tuturuuu/ui/button';
import { FloatingBar, FloatingBarSeparator } from '@tuturuuu/ui/floating-bar';
import { Tooltip, TooltipContent, TooltipTrigger } from '@tuturuuu/ui/tooltip';
import { useTranslations } from 'next-intl';
import type { ComponentType } from 'react';
import type { ScreenShareOptions } from '../hooks/use-screen-share-options';

function BarButton({
  icon: Icon,
  label,
  hint,
  pressed,
  disabled,
  onClick,
}: {
  icon: ComponentType<{ className?: string }>;
  /** Hidden where the bar is narrow; the icon stays. */
  label: string;
  hint: string;
  pressed?: boolean;
  disabled?: boolean;
  onClick: () => void;
}) {
  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <Button
          aria-label={hint}
          aria-pressed={pressed}
          disabled={disabled}
          onClick={onClick}
          size="sm"
          type="button"
          variant={pressed ? 'outline' : 'ghost'}
        >
          <Icon aria-hidden="true" className="size-4" />
          <span className="hidden lg:inline">{label}</span>
          {pressed && <Check aria-hidden="true" className="size-3.5" />}
        </Button>
      </TooltipTrigger>
      <TooltipContent className="max-w-xs" side="bottom">
        {hint}
      </TooltipContent>
    </Tooltip>
  );
}

/** What this person can change or stop while sharing a screen, over the stage. */
export function ShareBar({
  options,
  busy,
  onSwitch,
  onStop,
  onOpenWindow,
}: {
  options: ScreenShareOptions;
  /** The picker is open, or a choice is being sent. */
  busy: boolean;
  onSwitch: () => void;
  onStop: () => void;
  /** Only where the browser has such a window and it is closed. */
  onOpenWindow?: () => void;
}) {
  const t = useTranslations('meet.call');
  const { sound, silentReason, smooth, toggleSound, toggleSmooth } = options;
  const why = silentReason
    ? ` ${t(`screen_audio_reason_${silentReason}`)}`
    : '';
  return (
    <FloatingBar
      aria-label={t('share_controls')}
      className="absolute top-3 left-3 z-20 max-w-[calc(100%-1.5rem)]"
    >
      <BarButton
        // Sound that was left out can come only with a new choice.
        disabled={sound === 'none' && busy}
        hint={
          sound === 'none'
            ? `${t('share_sound_add')}.${why}`
            : t(sound === 'on' ? 'share_sound_off' : 'share_sound_on')
        }
        icon={sound === 'on' ? Volume2 : VolumeX}
        label={t('share_sound')}
        onClick={sound === 'none' ? onSwitch : toggleSound}
      />
      <BarButton
        hint={t('share_optimize_hint')}
        icon={Clapperboard}
        label={t('share_optimize')}
        onClick={toggleSmooth}
        pressed={smooth}
      />
      <BarButton
        disabled={busy}
        hint={t('share_switch_hint')}
        icon={AppWindow}
        label={t('share_switch')}
        onClick={onSwitch}
      />
      {onOpenWindow && (
        <BarButton
          hint={t('share_window_open')}
          icon={PictureInPicture2}
          label={t('share_window')}
          onClick={onOpenWindow}
        />
      )}
      <FloatingBarSeparator />
      <Button onClick={onStop} size="sm" type="button">
        <MonitorX aria-hidden="true" className="size-4" />
        {t('stop_sharing')}
      </Button>
    </FloatingBar>
  );
}
