import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Top-level sections in Flutter Settings, ordered to mirror web Settings
/// (`apps/web/src/components/settings/settings-dialog-nav-*.ts`).
enum SettingsSectionId {
  profile,
  security,
  sessions,
  accounts,
  appearance,
  general,
  notifications,
  privacy,
  mira,
  apps,
  workspace,
  experiments,
  infrastructure,
  about,
}

/// Group identifier for collapsible sidebar groups and mobile section cards.
enum SettingsGroupId { profile, preferences, mira, apps, workspace, system }

@immutable
class SettingsSectionSpec {
  const SettingsSectionSpec({
    required this.id,
    required this.group,
    required this.route,
    required this.icon,
    required this.title,
    required this.description,
  });

  final SettingsSectionId id;
  final SettingsGroupId group;
  final String route;
  final IconData icon;
  final String title;
  final String description;
}

@immutable
class SettingsSectionGroupSpec {
  const SettingsSectionGroupSpec({
    required this.id,
    required this.title,
    required this.sections,
  });

  final SettingsGroupId id;
  final String title;
  final List<SettingsSectionSpec> sections;
}

/// Whether Mira AI settings should appear for the current actor and workspace.
bool isMiraSettingsAvailable(BuildContext context) {
  final auth = context.read<AuthCubit?>()?.state;
  final workspace = context.read<WorkspaceCubit?>()?.state;
  return auth != null &&
      auth.status == AuthStatus.authenticated &&
      !auth.isLoading &&
      auth.user != null &&
      workspace?.currentWorkspace != null;
}

/// Builds the ordered Settings section groups mirroring web Settings on
/// tuturuuu.com while keeping every mobile/desktop setting reachable.
List<SettingsSectionGroupSpec> buildSettingsSectionGroups(
  BuildContext context, {
  required bool showInfrastructure,
  bool includeMira = true,
}) {
  final l10n = context.l10n;
  final showMira = includeMira && isMiraSettingsAvailable(context);

  return [
    SettingsSectionGroupSpec(
      id: SettingsGroupId.profile,
      title: l10n.settingsUserGroupTitle,
      sections: [
        SettingsSectionSpec(
          id: SettingsSectionId.profile,
          group: SettingsGroupId.profile,
          route: Routes.settings,
          icon: LucideIcons.userRound,
          title: l10n.settingsProfile,
          description: l10n.settingsProfileSectionDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.security,
          group: SettingsGroupId.profile,
          route: Routes.settingsSession,
          icon: LucideIcons.shield,
          title: l10n.settingsSecurityTitle,
          description: l10n.settingsSecurityDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.sessions,
          group: SettingsGroupId.profile,
          route: Routes.settingsAccountSecurity,
          icon: LucideIcons.laptop,
          title: l10n.settingsSessionsTitle,
          description: l10n.settingsSessionsDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.accounts,
          group: SettingsGroupId.profile,
          route: Routes.settingsAccounts,
          icon: LucideIcons.users,
          title: l10n.settingsAccountsTitle,
          description: l10n.settingsAccountsDescription,
        ),
      ],
    ),
    SettingsSectionGroupSpec(
      id: SettingsGroupId.preferences,
      title: l10n.settingsPreferencesSectionTitle,
      sections: [
        SettingsSectionSpec(
          id: SettingsSectionId.appearance,
          group: SettingsGroupId.preferences,
          route: Routes.settingsAppearance,
          icon: LucideIcons.paintbrush,
          title: l10n.settingsAppearanceThemeTitle,
          description: l10n.settingsAppearanceThemeDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.notifications,
          group: SettingsGroupId.preferences,
          route: Routes.settingsNotifications,
          icon: LucideIcons.bell,
          title: l10n.settingsNotificationsTitle,
          description: l10n.settingsNotificationsDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.general,
          group: SettingsGroupId.preferences,
          route: Routes.settingsPreferences,
          icon: LucideIcons.slidersHorizontal,
          title: l10n.settingsGeneralGroup,
          description: l10n.settingsGeneralPreferencesDescription,
        ),
        SettingsSectionSpec(
          id: SettingsSectionId.privacy,
          group: SettingsGroupId.preferences,
          route: Routes.settingsPrivacy,
          icon: LucideIcons.lock,
          title: l10n.settingsPrivacyOfflineTitle,
          description: l10n.settingsPrivacyOfflineDescription,
        ),
      ],
    ),
    if (showMira)
      SettingsSectionGroupSpec(
        id: SettingsGroupId.mira,
        title: l10n.settingsMiraGroupTitle,
        sections: [
          SettingsSectionSpec(
            id: SettingsSectionId.mira,
            group: SettingsGroupId.mira,
            route: Routes.settingsAppPath('assistant'),
            icon: LucideIcons.sparkles,
            title: l10n.settingsMiraGroupTitle,
            description: l10n.settingsMiraDescription,
          ),
        ],
      ),
    SettingsSectionGroupSpec(
      id: SettingsGroupId.apps,
      title: l10n.settingsAppsGroup,
      sections: [
        SettingsSectionSpec(
          id: SettingsSectionId.apps,
          group: SettingsGroupId.apps,
          route: Routes.settingsApps,
          icon: LucideIcons.layoutGrid,
          title: l10n.settingsAppsGroup,
          description: l10n.settingsAppsDescription,
        ),
      ],
    ),
    SettingsSectionGroupSpec(
      id: SettingsGroupId.workspace,
      title: l10n.settingsCurrentWorkspaceGroupTitle,
      sections: [
        SettingsSectionSpec(
          id: SettingsSectionId.workspace,
          group: SettingsGroupId.workspace,
          route: Routes.settingsWorkspace,
          icon: LucideIcons.building2,
          title: l10n.settingsWorkspaceGeneralTitle,
          description: l10n.settingsWorkspaceGeneralDescription,
        ),
      ],
    ),
    SettingsSectionGroupSpec(
      id: SettingsGroupId.system,
      title: l10n.settingsSystemGroupTitle,
      sections: [
        SettingsSectionSpec(
          id: SettingsSectionId.experiments,
          group: SettingsGroupId.system,
          route: Routes.settingsExperiments,
          icon: LucideIcons.flaskConical,
          title: l10n.settingsExperimentsTitle,
          description: l10n.settingsExperimentsDescription,
        ),
        if (showInfrastructure)
          SettingsSectionSpec(
            id: SettingsSectionId.infrastructure,
            group: SettingsGroupId.system,
            route: Routes.settingsInfrastructure,
            icon: LucideIcons.server,
            title: l10n.settingsInfrastructureSectionTitle,
            description: l10n.settingsInfrastructureSectionDescription,
          ),
        SettingsSectionSpec(
          id: SettingsSectionId.about,
          group: SettingsGroupId.system,
          route: Routes.settingsAbout,
          icon: LucideIcons.info,
          title: l10n.settingsAboutSupportTitle,
          description: l10n.settingsAboutSupportDescription,
        ),
      ],
    ),
  ];
}

/// Maps any `/settings` location (including nested detail routes) to the
/// sidebar section that owns it.
SettingsSectionId settingsSectionForLocation(String location) {
  final normalized = Routes.normalizeLocation(
    Uri.tryParse(location)?.path ?? location,
  );
  if (normalized == Routes.settings || normalized == Routes.settingsProfile) {
    return SettingsSectionId.profile;
  }
  if (normalized == Routes.settingsAccountSecurity) {
    return SettingsSectionId.sessions;
  }
  if (normalized == Routes.settingsSession ||
      normalized.startsWith('${Routes.settingsSession}/')) {
    return SettingsSectionId.security;
  }
  if (normalized == Routes.settingsAccounts) {
    return SettingsSectionId.accounts;
  }
  if (normalized == Routes.settingsAppearance) {
    return SettingsSectionId.appearance;
  }
  if (normalized == Routes.settingsPreferences) {
    return SettingsSectionId.general;
  }
  if (normalized == Routes.settingsNotifications ||
      normalized == Routes.settingsReminders) {
    return SettingsSectionId.notifications;
  }
  if (normalized == Routes.settingsPrivacy ||
      normalized == Routes.settingsOffline ||
      normalized.startsWith('${Routes.settingsOffline}/')) {
    return SettingsSectionId.privacy;
  }
  if (normalized == Routes.settingsAppPath('assistant')) {
    return SettingsSectionId.mira;
  }
  if (normalized == Routes.settingsApps ||
      normalized.startsWith('${Routes.settingsApps}/')) {
    return SettingsSectionId.apps;
  }
  if (normalized == Routes.settingsWorkspace ||
      normalized.startsWith('${Routes.settingsWorkspace}/')) {
    return SettingsSectionId.workspace;
  }
  if (normalized == Routes.settingsExperiments) {
    return SettingsSectionId.experiments;
  }
  if (normalized == Routes.settingsInfrastructure ||
      normalized.startsWith('${Routes.settingsInfrastructure}/') ||
      normalized == Routes.settingsMobileVersions) {
    return SettingsSectionId.infrastructure;
  }
  if (normalized == Routes.settingsAbout ||
      normalized == Routes.settingsFeedback ||
      normalized == Routes.settingsWhatsNew) {
    return SettingsSectionId.about;
  }
  return SettingsSectionId.profile;
}

/// Parent section route for nested Settings child pages (used by desktop
/// sidebar Back before exiting Settings). Returns `null` for top-level
/// Settings sections.
String? parentSettingsSectionRoute(String location) {
  final normalized = Routes.normalizeLocation(
    Uri.tryParse(location)?.path ?? location,
  );
  if (normalized == Routes.settingsProfile) return Routes.settings;
  if (normalized == Routes.settingsReminders) {
    return Routes.settingsNotifications;
  }
  if (normalized == Routes.settingsOffline) return Routes.settingsPrivacy;
  if (normalized.startsWith('${Routes.settingsOffline}/')) {
    return Routes.settingsOffline;
  }
  if (normalized.startsWith('${Routes.settingsApps}/') &&
      normalized != Routes.settingsAppPath('assistant')) {
    return Routes.settingsApps;
  }
  if (normalized.startsWith('${Routes.settingsWorkspace}/')) {
    return Routes.settingsWorkspace;
  }
  if (normalized == Routes.settingsMfaApproval ||
      normalized == Routes.settingsQrLoginScan) {
    return Routes.settingsSession;
  }
  if (normalized == Routes.settingsInternalAccounts ||
      normalized == Routes.settingsMobileVersions) {
    return Routes.settingsInfrastructure;
  }
  if (normalized == Routes.settingsFeedback ||
      normalized == Routes.settingsWhatsNew) {
    return Routes.settingsAbout;
  }
  return null;
}
