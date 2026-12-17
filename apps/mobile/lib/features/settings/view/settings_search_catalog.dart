import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/desktop_update/desktop_update_settings.dart';
import 'package:mobile/features/onboarding/view/onboarding_page.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_registry.dart';
import 'package:mobile/features/settings/view/product_settings_registry.dart';
import 'package:mobile/features/settings/view/settings_search.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Builds the full searchable Settings index shared by mobile root search and
/// desktop sidebar-framed search across all sections.
List<SettingsSearchEntry> buildSettingsSearchEntries(
  BuildContext context, {
  required bool showInfrastructure,
  required void Function(String location, {String? focusGroup}) onOpenRoute,
  VoidCallback? onOpenLanguage,
  VoidCallback? onOpenHaptics,
  VoidCallback? onOpenLicenses,
}) {
  final l10n = context.l10n;

  SettingsSearchEntry route(
    String id,
    IconData icon,
    String title,
    String section,
    String location, {
    String? focusGroup,
    List<String> terms = const [],
  }) => SettingsSearchEntry(
    id: id,
    icon: icon,
    title: title,
    section: section,
    terms: terms,
    onOpen: () => onOpenRoute(location, focusGroup: focusGroup),
  );

  final profileGroup = l10n.settingsUserGroupTitle;
  final general = l10n.settingsGeneralGroup;
  final notifications = l10n.settingsNotificationsTitle;
  final privacy = l10n.settingsPrivacyOfflineTitle;
  final workspace = l10n.settingsCurrentWorkspaceGroupTitle;
  final about = l10n.settingsAboutSupportTitle;

  final visibleExperiments = experimentSettingsRegistry.where(
    (entry) => entry.visible?.call(context) ?? true,
  );

  return [
    route(
      'profile',
      LucideIcons.userRound,
      l10n.settingsProfileEdit,
      profileGroup,
      Routes.settingsProfile,
      terms: [
        l10n.settingsProfile,
        l10n.profileDisplayName,
        l10n.profileFullName,
        l10n.profileEmail,
        l10n.profileAvatarSectionTitle,
      ],
    ),
    route(
      'session',
      LucideIcons.shield,
      l10n.settingsSecurityTitle,
      profileGroup,
      Routes.settingsSession,
      terms: [
        l10n.settingsDangerSectionTitle,
        l10n.authLogOut,
        l10n.securitySessionsTitle,
        l10n.appLockSettingsTitle,
      ],
    ),
    route(
      'sessions-devices',
      LucideIcons.laptop,
      l10n.settingsSessionsTitle,
      profileGroup,
      Routes.settingsAccountSecurity,
      terms: [l10n.securitySessionsTitle],
    ),
    route(
      'accounts',
      LucideIcons.users,
      l10n.settingsAccountsTitle,
      profileGroup,
      Routes.settingsAccounts,
      terms: [l10n.authManageAccounts, l10n.settingsProfileEdit],
    ),
    route(
      'appearance',
      LucideIcons.paintbrush,
      l10n.settingsAppearanceThemeTitle,
      l10n.settingsPreferencesSectionTitle,
      Routes.settingsAppearance,
      terms: [l10n.settingsAppearance],
    ),
    route(
      'push-notifications',
      LucideIcons.bell,
      l10n.settingsPushNotifications,
      notifications,
      Routes.settingsNotifications,
      focusGroup: 'notifications',
      terms: [l10n.notificationsTitle],
    ),
    route(
      'reminders',
      LucideIcons.bellRing,
      l10n.remindersTitle,
      notifications,
      Routes.settingsReminders,
      terms: [l10n.notificationsTitle],
    ),
    if (onOpenLanguage != null)
      SettingsSearchEntry(
        id: 'language',
        icon: LucideIcons.globe,
        title: l10n.settingsLanguage,
        section: general,
        onOpen: onOpenLanguage,
      )
    else
      route(
        'language',
        LucideIcons.globe,
        l10n.settingsLanguage,
        general,
        Routes.settingsPreferences,
        focusGroup: 'language',
      ),
    route(
      'timezone',
      LucideIcons.earth,
      l10n.settingsTimezone,
      general,
      Routes.settingsPreferences,
      focusGroup: 'time-zone',
      terms: [l10n.settingsTimeZoneGroup],
    ),
    route(
      'workspace-timezone',
      LucideIcons.clock,
      l10n.settingsWorkspaceTimezone,
      general,
      Routes.settingsPreferences,
      focusGroup: 'time-zone',
      terms: [l10n.settingsTimeZoneGroup],
    ),
    if (onOpenHaptics != null)
      SettingsSearchEntry(
        id: 'haptics',
        icon: LucideIcons.vibrate,
        title: l10n.settingsHaptics,
        section: general,
        onOpen: onOpenHaptics,
      )
    else
      route(
        'haptics',
        LucideIcons.vibrate,
        l10n.settingsHaptics,
        general,
        Routes.settingsPreferences,
        focusGroup: 'interaction',
      ),
    route(
      'link-browser',
      LucideIcons.squareArrowOutUpRight,
      l10n.settingsLinkBrowser,
      general,
      Routes.settingsPreferences,
      focusGroup: 'interaction',
      terms: [
        l10n.settingsSearchBrowserTerm,
        l10n.settingsLinkBrowserBuiltIn,
        l10n.settingsLinkBrowserExternal,
      ],
    ),
    if (DesktopUpdateSettings.available(context))
      route(
        'desktop-updates',
        LucideIcons.monitorDown,
        l10n.desktopUpdateTitle,
        general,
        Routes.settingsPreferences,
        focusGroup: 'desktop-updates',
        terms: [
          l10n.desktopUpdateAutoDownload,
          if (DesktopUpdateSettings.autoInstall(context))
            l10n.desktopUpdateAutoInstall,
        ],
      ),
    route(
      'offline',
      LucideIcons.hardDriveDownload,
      l10n.offlineSectionTitle,
      privacy,
      Routes.settingsOffline,
      terms: [
        l10n.settingsAppOfflineData,
        l10n.navTasks,
        l10n.navCalendar,
        l10n.navFinance,
        l10n.inventoryTitle,
      ],
    ),
    route(
      'offline-mode',
      LucideIcons.cloudOff,
      l10n.guestOffline,
      privacy,
      Routes.settingsPrivacy,
      focusGroup: 'offline',
      terms: [l10n.guestStart],
    ),
    if (context.read<AuthCubit?>()?.state.status == AuthStatus.authenticated &&
        (context.read<WorkspaceCubit?>()?.state.hasWorkspace ?? false))
      route(
        'sync-device-records',
        LucideIcons.cloudUpload,
        l10n.guestSyncTitle,
        privacy,
        Routes.settingsPrivacy,
        focusGroup: 'offline',
      ),
    route(
      'telemetry',
      LucideIcons.shield,
      l10n.settingsShareTelemetry,
      privacy,
      Routes.settingsPrivacy,
      focusGroup: 'privacy',
    ),
    route(
      'blocked-people',
      LucideIcons.ban,
      l10n.chatSafetyBlockedPeople,
      privacy,
      Routes.settingsPrivacy,
      focusGroup: 'privacy',
      terms: [l10n.chatSafetyUnblock],
    ),
    for (final app in productSettingsRegistry.where(
      (app) => app.visible(context),
    )) ...[
      SettingsSearchEntry(
        id: 'app-${app.id}',
        icon: app.icon,
        title: app.title(context),
        section: app.id == 'assistant'
            ? l10n.settingsMiraGroupTitle
            : l10n.settingsAppsGroup,
        onOpen: () => unawaited(app.open(context)),
      ),
      for (final (index, keyword) in app.keywords(l10n).indexed)
        SettingsSearchEntry(
          id: 'app-${app.id}-$index',
          icon: app.icon,
          title: keyword,
          section: app.id == 'assistant'
              ? '${l10n.settingsMiraGroupTitle} · ${app.title(context)}'
              : '${l10n.settingsAppsGroup} · ${app.title(context)}',
          onOpen: () => unawaited(app.open(context)),
        ),
    ],
    route(
      'workspace',
      LucideIcons.building2,
      l10n.settingsNavWorkspace,
      workspace,
      Routes.settingsWorkspace,
      terms: [
        l10n.settingsWorkspaceGeneralTitle,
        l10n.settingsWorkspaceMembersTitle,
        l10n.settingsWorkspaceRolesTitle,
        l10n.settingsWorkspaceSecretsTitle,
        l10n.settingsWorkspaceDefaultCurrencyTitle,
        l10n.workspaceHiddenTitle,
      ],
    ),
    route(
      'experiments',
      LucideIcons.flaskConical,
      l10n.settingsExperimentsTitle,
      l10n.settingsSystemGroupTitle,
      Routes.settingsExperiments,
      terms: [
        l10n.settingsExperimentsDescription,
        for (final experiment in visibleExperiments) ...[
          experiment.id,
          experiment.titleBuilder(context),
          ...?experiment.keywords?.call(l10n),
        ],
      ],
    ),
    if (showInfrastructure)
      route(
        'infrastructure',
        LucideIcons.server,
        l10n.settingsInfrastructureSectionTitle,
        l10n.settingsSystemGroupTitle,
        Routes.settingsInfrastructure,
        terms: [l10n.adminAccountsTitle, l10n.settingsMobileVersions],
      ),
    route(
      'feedback',
      LucideIcons.messageSquareText,
      l10n.feedbackTitle,
      about,
      Routes.settingsFeedback,
    ),
    route(
      'whats-new',
      LucideIcons.sparkles,
      l10n.settingsWhatsNew,
      about,
      Routes.settingsWhatsNew,
    ),
    SettingsSearchEntry(
      id: 'onboarding',
      icon: LucideIcons.compass,
      title: l10n.connectedOnboardingSettingsTitle,
      section: about,
      onOpen: () => unawaited(
        Navigator.of(context, rootNavigator: true).push(
          MaterialPageRoute<void>(
            builder: (_) => const OnboardingPage(replay: true),
          ),
        ),
      ),
    ),
    if (onOpenLicenses != null)
      SettingsSearchEntry(
        id: 'licenses',
        icon: LucideIcons.fileText,
        title: l10n.settingsLicensesSectionTitle,
        section: about,
        onOpen: onOpenLicenses,
      )
    else
      route(
        'licenses',
        LucideIcons.fileText,
        l10n.settingsLicensesSectionTitle,
        about,
        Routes.settingsAbout,
      ),
    route(
      'about',
      LucideIcons.info,
      l10n.settingsAboutSupportTitle,
      about,
      Routes.settingsAbout,
      terms: [l10n.settingsAboutSectionTitle],
    ),
  ];
}
