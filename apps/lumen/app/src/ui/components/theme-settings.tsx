import { Trash2 } from '@tuturuuu/icons/lucide';
import { Button } from '@tuturuuu/ui/button';
import { Input } from '@tuturuuu/ui/input';
import { useState } from 'react';
import { useI18n } from '../i18n';
import { TEXT_SIZES } from '../reading';
import {
  applyLook, BUILT_IN_PROFILES, currentLook, deleteProfile, DESIGNS, type Look, matchingProfile,
  MAX_PROFILE_NAME, MAX_SAVED_PROFILES, PALETTES, savedProfiles, saveProfile, storedPalette, THEMES, type ThemeProfile,
} from '../theme';
import { SettingsRow, SettingsSection } from './settings-section';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './single-line-select';

function Choice<T extends string>({ label, value, values, name, onChange }: {
  label: string; value: T; values: readonly T[]; name: (value: T) => string; onChange: (value: T) => void;
}) {
  return (
    <SettingsRow label={label}>
      <Select value={value} onValueChange={(next) => onChange(next as T)}>
        <SelectTrigger className="w-44" aria-label={label}><SelectValue /></SelectTrigger>
        <SelectContent>
          {values.map((item) => <SelectItem key={item} value={item}>{name(item)}</SelectItem>)}
        </SelectContent>
      </Select>
    </SettingsRow>
  );
}

/** Whole looks to switch between, then the four settings a look is made of. */
export function ThemeSettings() {
  const { t } = useI18n();
  const [look, setLook] = useState(currentLook);
  const [saved, setSaved] = useState(savedProfiles);
  const [name, setName] = useState('');
  const active = matchingProfile(look, saved);
  const change = (next: Look) => {
    applyLook(next);
    setLook(next);
  };
  const tile = (profile: ThemeProfile, label: string) => (
    <li key={profile.id} className="relative min-w-0">
      <button
        type="button"
        className="theme-profile"
        aria-pressed={active?.id === profile.id}
        onClick={() => change({ design: profile.design, palette: profile.palette, theme: profile.theme, textSize: profile.textSize })}
      >
        <span
          className="theme-swatch"
          aria-hidden="true"
          data-swatch-design={profile.design}
          data-swatch-palette={profile.palette}
          data-swatch-theme={profile.theme}
        ><i /><i /><i /></span>
        <span className="block truncate font-medium text-sm" title={label}>{label}</span>
        <span className="block truncate text-muted-foreground text-xs">{t(`design.${profile.design}`)} · {t(`preset.${profile.palette}`)}</span>
      </button>
      {profile.name && (
        <Button
          variant="ghost" size="icon" className="absolute top-1 right-1 size-8"
          aria-label={t('profiles.delete', { name: label })}
          onClick={() => setSaved(deleteProfile(profile.id))}
        ><Trash2 aria-hidden="true" /></Button>
      )}
    </li>
  );

  return (
    <>
      <SettingsSection title={t('profiles.title')}>
        <ul className="theme-profiles">
          {BUILT_IN_PROFILES.map((profile) => tile(profile, t(`profile.${profile.id}`)))}
          {saved.map((profile) => tile(profile, profile.name!))}
        </ul>
        {!active && saved.length < MAX_SAVED_PROFILES && (
          <form className="flex flex-wrap items-center gap-2 p-4" onSubmit={(event) => {
            event.preventDefault();
            if (!name.trim()) return;
            setSaved(saveProfile(name, look));
            setName('');
          }}>
            <Input
              className="min-w-40 flex-1" value={name} maxLength={MAX_PROFILE_NAME}
              aria-label={t('profiles.name')} placeholder={t('profiles.name')}
              onChange={(event) => setName(event.target.value)}
            />
            <Button type="submit" disabled={!name.trim()}>{t('profiles.save')}</Button>
          </form>
        )}
      </SettingsSection>
      <SettingsSection title={t('settings.appearance')}>
        <Choice label={t('settings.design')} value={look.design} values={DESIGNS} name={(item) => t(`design.${item}`)}
          onChange={(design) => change({ ...look, design, palette: storedPalette(design) })} />
        <Choice label={t('settings.preset')} value={look.palette} values={PALETTES[look.design]} name={(item) => t(`preset.${item}`)}
          onChange={(palette) => change({ ...look, palette })} />
        <Choice label={t('settings.theme')} value={look.theme} values={THEMES} name={(item) => t(`theme.${item}`)}
          onChange={(theme) => change({ ...look, theme })} />
        <Choice label={t('settings.textSize')} value={look.textSize} values={TEXT_SIZES} name={(item) => `${item}%`}
          onChange={(textSize) => change({ ...look, textSize })} />
      </SettingsSection>
    </>
  );
}
