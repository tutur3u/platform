'use client';

import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { Label } from '@tuturuuu/ui/label';
import { useTranslations } from 'next-intl';
import { useId, useState } from 'react';
import type { BandwidthMode } from '../lib/bandwidth';
import { useLargeRoomLabels } from '../lib/large-room-labels';
import { MeetSettingSelect } from './meet-setting-select';

const MODES: readonly BandwidthMode[] = ['auto', 'saver', 'quality'];

/**
 * Bandwidth: balanced, data saver or higher quality video. The choice belongs
 * to one call, so there is nothing to set without one.
 */
export function BandwidthSetting({
  room,
}: {
  room?: {
    getBandwidthMode: () => BandwidthMode;
    setBandwidthMode: (mode: BandwidthMode) => void;
  };
}) {
  const t = useTranslations('meet.call');
  const labels = useLargeRoomLabels();
  const reasons = useTranslations('meet.settings.reasons');
  const id = useId();
  const [mode, setMode] = useState<BandwidthMode>(
    () => room?.getBandwidthMode() ?? 'auto'
  );
  return (
    <SettingItemTab
      title={<Label htmlFor={id}>{t('bandwidth')}</Label>}
      description={
        <span id={`${id}-hint`}>
          {labels('settings_large_room_hint')}
          {!room && ` ${reasons('in_meeting')}`}
        </span>
      }
      controlWidth="md"
    >
      <MeetSettingSelect
        id={id}
        ariaDescribedBy={`${id}-hint`}
        disabled={!room}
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
          room?.setBandwidthMode(next);
        }}
      />
    </SettingItemTab>
  );
}
