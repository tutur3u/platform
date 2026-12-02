'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { BandwidthMode } from '../lib/bandwidth';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { MeetSettingSelect } from './meet-setting-select';

const MODES: readonly BandwidthMode[] = ['auto', 'saver', 'quality'];

/** Bandwidth: balanced, data saver or higher quality video. */
export function BandwidthSetting({
  room,
}: {
  room: {
    getBandwidthMode: () => BandwidthMode;
    setBandwidthMode: (mode: BandwidthMode) => void;
  };
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const id = useId();
  const [mode, setMode] = useState(room.getBandwidthMode);
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('bandwidth')}</Label>}
      description={labels('settings_large_room_hint')}
      controlWidth="md"
    >
      <MeetSettingSelect
        id={id}
        value={mode}
        placeholder={t('bandwidth_auto')}
        options={MODES.map((entry) => ({
          value: entry,
          label: t(`bandwidth_${entry}`),
          description: t(`bandwidth_${entry}_description`),
        }))}
        onValueChange={(value) => {
          const next = MODES.find((entry) => entry === value);
          if (!next) return;
          setMode(next);
          room.setBandwidthMode(next);
        }}
      />
    </SettingItemTab>
  );
}
