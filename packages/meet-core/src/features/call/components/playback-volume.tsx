'use client';

import { ChevronRight } from '@tuturuuu/icons';
import type { MeetRealtimePresence } from '@tuturuuu/realtime/meet';
import {
  Collapsible,
  CollapsibleContent,
  CollapsibleTrigger,
} from '@tuturuuu/ui/collapsible';
import { useTranslations } from 'next-intl';
import { createContext, type ReactNode, useContext, useState } from 'react';

export const MIRA_VOLUME_ID = 'mira';
const PlaybackVolumeContext = createContext({
  master: 100,
  levels: {} as Record<string, number>,
  setMaster: (_value: number) => {},
  setLevel: (_id: string, _value: number) => {},
});
export function clampVolume(value: number) {
  return Number.isFinite(value) ? Math.min(100, Math.max(0, value)) : 100;
}
export function PlaybackVolumeProvider({ children }: { children: ReactNode }) {
  const [master, setMaster] = useState(100);
  const [levels, setLevels] = useState<Record<string, number>>({});
  return (
    <PlaybackVolumeContext
      value={{
        master,
        levels,
        setMaster: (value) => setMaster(clampVolume(value)),
        setLevel: (id, value) =>
          setLevels((previous) => ({ ...previous, [id]: clampVolume(value) })),
      }}
    >
      {children}
    </PlaybackVolumeContext>
  );
}
export function usePlaybackVolume(id?: string) {
  const { master, levels } = useContext(PlaybackVolumeContext);
  return (master / 100) * (id ? (levels[id] ?? 100) / 100 : 1);
}
function VolumeSlider({
  label,
  value,
  onChange,
}: {
  label: string;
  value: number;
  onChange: (value: number) => void;
}) {
  return (
    <div className="space-y-1">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="min-w-0 truncate">{label}</span>
        <span className="text-muted-foreground tabular-nums">{value}%</span>
      </div>
      <input
        type="range"
        aria-label={label}
        min={0}
        max={100}
        step={1}
        value={value}
        className="h-5 w-full cursor-pointer accent-primary pointer-coarse:h-8"
        onChange={(event) => onChange(Number(event.target.value))}
      />
    </div>
  );
}
/**
 * What this person hears, inside the call header's audio popover: a master
 * slider, then Mira and each other person behind one disclosure so a large
 * room does not push audio protection out of view.
 */
export function PlaybackVolumeSection({
  participants,
  selfUserId,
}: {
  participants: MeetRealtimePresence[];
  selfUserId: string | null;
}) {
  const t = useTranslations('meet.call');
  const volume = useContext(PlaybackVolumeContext);
  const others = participants.filter((person) => person.userId !== selfUserId);
  return (
    <section aria-label={t('playback_volume')} className="space-y-2">
      <VolumeSlider
        label={t('master_volume')}
        value={volume.master}
        onChange={volume.setMaster}
      />
      <Collapsible>
        <CollapsibleTrigger asChild>
          <button
            type="button"
            className="group flex min-h-8 w-full items-center gap-2 rounded-md text-muted-foreground text-xs outline-hidden hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11"
          >
            <ChevronRight
              aria-hidden
              className="size-3.5 transition-transform group-data-[state=open]:rotate-90 motion-reduce:transition-none"
            />
            <span className="flex-1 text-left">{t('individual_volumes')}</span>
            <span className="tabular-nums">{others.length + 1}</span>
          </button>
        </CollapsibleTrigger>
        <CollapsibleContent className="space-y-3 pt-2 pb-1">
          <VolumeSlider
            label={t('mira_volume')}
            value={volume.levels[MIRA_VOLUME_ID] ?? 100}
            onChange={(next) => volume.setLevel(MIRA_VOLUME_ID, next)}
          />
          {others.map((person) => (
            <VolumeSlider
              key={person.userId}
              label={t('participant_volume', { name: person.displayName })}
              value={volume.levels[person.userId] ?? 100}
              onChange={(next) => volume.setLevel(person.userId, next)}
            />
          ))}
        </CollapsibleContent>
      </Collapsible>
    </section>
  );
}
