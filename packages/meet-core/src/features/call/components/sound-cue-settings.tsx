'use client';
import { Bell } from '@tuturuuu/icons';
import { SettingItemTab } from '@tuturuuu/ui/custom/settings-item-tab';
import { SettingsSection } from '@tuturuuu/ui/custom/settings-section';
import { Label } from '@tuturuuu/ui/label';
import { Switch } from '@tuturuuu/ui/switch';
import { useTranslations } from 'next-intl';
import type { ReactNode } from 'react';
import { useCallSoundPrefs } from '../hooks/use-call-sound-prefs';
import { CALL_SOUND_CUES, LARGE_ROOM_PARTICIPANTS } from '../lib/call-sounds';

function ToggleRow({
  id,
  label,
  description,
  checked,
  disabled,
  onChange,
  icon,
}: {
  id: string;
  label: string;
  description?: string;
  checked: boolean;
  disabled?: boolean;
  onChange: (value: boolean) => void;
  icon?: ReactNode;
}) {
  return (
    <SettingItemTab
      layout="compact"
      icon={icon}
      title={<Label htmlFor={id}>{label}</Label>}
      description={description}
    >
      <Switch
        id={id}
        checked={checked}
        disabled={disabled}
        onCheckedChange={onChange}
      />
    </SettingItemTab>
  );
}

/** Master and per-event switches for in-call sound cues, kept per device. */
export function SoundCueSettings() {
  const t = useTranslations('meet.call');
  const { prefs, setEnabled, setCue, setLargeRoomPresence } =
    useCallSoundPrefs();
  const off = !prefs.enabled;
  return (
    <SettingsSection title={t('notification_sounds')}>
      <ToggleRow
        id="meet-notification-sounds"
        icon={<Bell className="size-4" />}
        label={t('sound_cues_all')}
        checked={prefs.enabled}
        onChange={setEnabled}
      />
      {CALL_SOUND_CUES.map((cue) => (
        <ToggleRow
          key={cue}
          id={`meet-sound-cue-${cue}`}
          label={t(`sound_cue_${cue}`)}
          checked={prefs.cues[cue]}
          disabled={off}
          onChange={(value) => setCue(cue, value)}
        />
      ))}
      <ToggleRow
        id="meet-sound-cue-large-rooms"
        label={t('sound_cue_large_rooms')}
        description={t('sound_cue_large_rooms_hint', {
          count: LARGE_ROOM_PARTICIPANTS,
        })}
        checked={prefs.largeRoomPresence}
        disabled={off || (!prefs.cues.join && !prefs.cues.leave)}
        onChange={setLargeRoomPresence}
      />
    </SettingsSection>
  );
}
