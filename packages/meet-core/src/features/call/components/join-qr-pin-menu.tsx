'use client';

import { Ellipsis, EyeOff, Pin, PinOff } from '@tuturuuu/icons';
import {
  MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES,
  MEET_JOIN_QR_PIN_PRESETS_MINUTES,
  type MeetJoinQrPlacement,
  type MeetRoomSettings,
} from '@tuturuuu/realtime/meet';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { Label } from '@tuturuuu/ui/label';
import { Popover, PopoverContent, PopoverTrigger } from '@tuturuuu/ui/popover';
import { ToggleGroup, ToggleGroupItem } from '@tuturuuu/ui/toggle-group';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { JoinQrPatch } from './join-qr-controls';
import { JoinQrPlacementPicker } from './join-qr-placement-picker';

const ALWAYS = 'always';
const CUSTOM = 'custom';

const isPreset = (minutes: number) =>
  (MEET_JOIN_QR_PIN_PRESETS_MINUTES as readonly number[]).includes(minutes);

/** The custom auto-hide length, in whole minutes, or null when invalid. */
export function customPinMinutes(value: string) {
  const minutes = Number(value);
  return Number.isInteger(minutes) &&
    minutes >= 1 &&
    minutes <= MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES
    ? minutes
    : null;
}

/**
 * The pin form for hosts and co-hosts: where the QR sits and how long it
 * stays. Nothing reaches the room until Pin (or Update), so each change is
 * one settings message; every client then counts down to the same room time.
 */
export function JoinQrPinForm({
  settings,
  onChange,
  onDone,
}: {
  settings: MeetRoomSettings;
  onChange: (patch: JoinQrPatch) => void;
  onDone?: () => void;
}) {
  const t = useTranslations('meet.call.join_qr');
  const customId = useId();
  const pinned = !!settings.joinQrPinned;
  const saved = settings.joinQrAutoHide ?? null;
  const [placement, setPlacement] = useState<MeetJoinQrPlacement>(
    settings.joinQrPlacement ?? 'bottom-right'
  );
  const [duration, setDuration] = useState(
    saved === null ? ALWAYS : isPreset(saved) ? `${saved}` : CUSTOM
  );
  const [custom, setCustom] = useState(
    saved !== null && !isPreset(saved) ? `${saved}` : '30'
  );
  const customMinutes = customPinMinutes(custom);
  const autoHide =
    duration === ALWAYS
      ? null
      : duration === CUSTOM
        ? customMinutes
        : Number(duration);
  const send = (patch: JoinQrPatch) => {
    onChange(patch);
    onDone?.();
  };
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (duration === CUSTOM && customMinutes === null) return;
        send({
          joinQrPinned: true,
          joinQrHidden: false,
          joinQrPlacement: placement,
          joinQrAutoHide: autoHide,
        });
      }}
    >
      <JoinQrPlacementPicker value={placement} onChange={setPlacement} />
      <div className="grid gap-2">
        <p className="font-medium text-sm" id={`${customId}-duration`}>
          {t('duration')}
        </p>
        <ToggleGroup
          aria-labelledby={`${customId}-duration`}
          className="grid w-full grid-cols-5"
          onValueChange={(next) => next && setDuration(next)}
          size="sm"
          type="single"
          value={duration}
          variant="outline"
        >
          <ToggleGroupItem className="px-1 text-xs" value={ALWAYS}>
            {t('duration_always')}
          </ToggleGroupItem>
          {MEET_JOIN_QR_PIN_PRESETS_MINUTES.map((minutes) => (
            <ToggleGroupItem
              key={minutes}
              className="px-1 text-xs"
              value={`${minutes}`}
            >
              {t('minutes_short', { minutes })}
            </ToggleGroupItem>
          ))}
          <ToggleGroupItem className="px-1 text-xs" value={CUSTOM}>
            {t('duration_custom')}
          </ToggleGroupItem>
        </ToggleGroup>
        {duration === CUSTOM && (
          <div className="grid gap-1.5">
            <Label htmlFor={customId}>{t('custom_minutes')}</Label>
            <Input
              aria-invalid={customMinutes === null}
              id={customId}
              inputMode="numeric"
              max={MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES}
              min={1}
              onChange={(event) => setCustom(event.target.value)}
              placeholder={t('custom_placeholder', {
                max: MEET_JOIN_QR_AUTO_HIDE_MAX_MINUTES,
              })}
              type="number"
              value={custom}
            />
          </div>
        )}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          className="flex-1"
          disabled={duration === CUSTOM && customMinutes === null}
          size="sm"
          type="submit"
        >
          <Pin className="size-4" />
          {t(pinned ? 'pin_update' : 'pin')}
        </Button>
        {pinned && (
          <Button
            onClick={() => send({ joinQrPinned: false })}
            size="sm"
            type="button"
            variant="outline"
          >
            <PinOff className="size-4" />
            {t('unpin')}
          </Button>
        )}
        <Button
          onClick={() => send({ joinQrHidden: true, joinQrPinned: false })}
          size="sm"
          type="button"
          variant="ghost"
        >
          <EyeOff className="size-4" />
          {t('hide_all')}
        </Button>
      </div>
    </form>
  );
}

/** The QR options of a room that keeps the pinned QR: the pin form. */
export function JoinQrPinMenu({
  settings,
  onChange,
}: {
  settings: MeetRoomSettings;
  onChange: (patch: JoinQrPatch) => void;
}) {
  const t = useTranslations('meet.call.join_qr');
  const [open, setOpen] = useState(false);
  return (
    <Popover open={open} onOpenChange={setOpen}>
      <PopoverTrigger asChild>
        <Button
          aria-label={t('options')}
          className="size-7 shrink-0 rounded-full pointer-coarse:size-11"
          size="icon"
          type="button"
          variant="ghost"
        >
          <Ellipsis className="size-4" />
        </Button>
      </PopoverTrigger>
      <PopoverContent align="end" className="grid w-80 gap-3 p-4">
        <p className="font-semibold text-sm">{t('pin_title')}</p>
        {/* Remounts on open, so the form starts from the room's settings. */}
        {open && (
          <JoinQrPinForm
            settings={settings}
            onChange={onChange}
            onDone={() => setOpen(false)}
          />
        )}
      </PopoverContent>
    </Popover>
  );
}
