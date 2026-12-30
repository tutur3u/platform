import { getMessages, type Locale } from '../../l10n';
import type { SettingsGroup } from './types';

export function buildDefaultSettingsGroups(
  locale: Locale,
  workspaceName: string | null | undefined,
  languageLabel: string | undefined,
  appearanceIsNew: boolean
): readonly SettingsGroup[] {
  const m = getMessages(locale);
  return [
    {
      id: 'profile',
      title: m.settingsUserGroupTitle,
      rows: [
        {
          id: 'profile',
          title: m.settingsProfile,
          description: m.settingsProfileSectionDescription,
          icon: 'person-outline',
        },
      ],
    },
    {
      id: 'preferences',
      title: m.settingsPreferencesSectionTitle,
      rows: [
        {
          id: 'appearance',
          title: m.settingsAppearanceThemeTitle,
          description: m.settingsAppearanceThemeDescription,
          icon: 'color-palette-outline',
          badge: appearanceIsNew ? m.appearanceNew : undefined,
        },
        {
          id: 'language',
          title: m.settingsLanguage,
          description: m.settingsLanguageDescription,
          value: languageLabel,
          icon: 'globe-outline',
        },
        {
          id: 'notifications',
          title: m.settingsNotificationsTitle,
          description: m.settingsNotificationsDescription,
          icon: 'notifications-outline',
        },
        {
          id: 'general',
          title: m.settingsGeneralGroup,
          description: m.settingsGeneralPreferencesDescription,
          icon: 'options-outline',
        },
        {
          id: 'privacy',
          title: m.settingsPrivacyOfflineTitle,
          description: m.settingsPrivacyOfflineDescription,
          icon: 'shield-checkmark-outline',
        },
      ],
    },
    {
      id: 'apps',
      title: m.settingsAppsGroup,
      rows: [
        {
          id: 'apps',
          title: m.settingsAppsGroup,
          description: m.settingsAppsDescription,
          icon: 'grid-outline',
        },
      ],
    },
    {
      id: 'workspace',
      title: m.settingsCurrentWorkspaceGroupTitle,
      rows: [
        {
          id: 'workspace',
          title: m.settingsWorkspaceGeneralTitle,
          description: workspaceName ?? m.settingsNoWorkspaceSelected,
          icon: 'business-outline',
        },
      ],
    },
    {
      id: 'system',
      title: m.settingsSystemGroupTitle,
      rows: [
        {
          id: 'experiments',
          title: m.settingsExperimentsTitle,
          description: m.settingsExperimentsDescription,
          icon: 'flask-outline',
        },
        {
          id: 'about',
          title: m.settingsAboutSupportTitle,
          description: m.settingsAboutSupportDescription,
          icon: 'information-circle-outline',
        },
      ],
    },
  ];
}
