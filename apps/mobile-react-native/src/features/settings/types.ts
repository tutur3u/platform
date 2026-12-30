import type {
  IconName,
  SorbetDensity,
  SorbetPreset,
  SorbetRadiusMode,
} from '../../ui';

export type SettingsDestination =
  | 'profile'
  | 'appearance'
  | 'language'
  | 'notifications'
  | 'general'
  | 'privacy'
  | 'apps'
  | 'workspace'
  | 'experiments'
  | 'about';

export interface SettingsSectionRow {
  id: SettingsDestination;
  title: string;
  description?: string;
  value?: string;
  icon: IconName;
  badge?: string;
}

export interface SettingsGroup {
  id: string;
  title: string;
  rows: readonly SettingsSectionRow[];
}

export type ThemeModePreference = 'system' | 'light' | 'dark';

export interface AppearancePreferences {
  themeMode: ThemeModePreference;
  sorbetEnabled: boolean;
  preset: SorbetPreset;
  radius: SorbetRadiusMode;
  density: SorbetDensity;
}

export type LanguagePreference = 'system' | 'en' | 'vi';
