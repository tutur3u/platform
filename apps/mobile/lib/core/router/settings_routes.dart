import 'package:flutter/widgets.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/app_settings_routes.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/features/mobile_versions/view/mobile_version_settings_page.dart';
import 'package:mobile/features/product_feedback/product_feedback_page.dart';
import 'package:mobile/features/profile/view/profile_page.dart';
import 'package:mobile/features/reminders/reminder_settings_page.dart';
import 'package:mobile/features/security/account/account_security_page.dart';
import 'package:mobile/features/security/mfa_approval/view/mfa_request_page.dart';
import 'package:mobile/features/security/qr_login/view/qr_login_scanner_page.dart';
import 'package:mobile/features/settings/view/appearance/appearance_page.dart';
import 'package:mobile/features/settings/view/internal_accounts_page.dart';
import 'package:mobile/features/settings/view/offline_module_page.dart';
import 'package:mobile/features/settings/view/offline_page.dart';
import 'package:mobile/features/settings/view/release_notes_page.dart';
import 'package:mobile/features/settings/view/settings_page.dart';
import 'package:mobile/features/settings/view/settings_sidebar_nav.dart';
import 'package:mobile/features/settings/view/settings_workspace_members_page.dart';
import 'package:mobile/features/settings/view/settings_workspace_page.dart';
import 'package:mobile/features/settings/view/settings_workspace_roles_page.dart';
import 'package:mobile/features/settings/view/settings_workspace_secrets_page.dart';
import 'package:mobile/features/shell/view/manage_accounts_page.dart';

Widget _framed(Widget child) => SettingsShellFrame(child: child);

/// Account, device and workspace settings share the app shell and unified
/// Settings sidebar on wide screens.
List<RouteBase> settingsRoutes() => [
  GoRoute(
    path: Routes.settingsFeedback,
    builder: (_, _) => _framed(const ProductFeedbackPage()),
  ),
  GoRoute(path: Routes.profileEdit, redirect: (_, _) => Routes.settingsProfile),
  GoRoute(
    path: Routes.profileAccounts,
    redirect: (_, _) => Routes.settingsAccounts,
  ),
  GoRoute(
    path: Routes.settingsPreferences,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.preferences),
  ),
  GoRoute(
    path: Routes.settingsNotifications,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.notifications),
  ),
  GoRoute(
    path: Routes.settingsPrivacy,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.privacy),
  ),
  ...appSettingsRoutes(),
  GoRoute(
    path: Routes.settingsAppearance,
    builder: (_, state) => _framed(
      AppearancePage(
        highlight: AppearanceThemeId.values
            .where((id) => id.name == state.uri.queryParameters['highlight'])
            .firstOrNull,
      ),
    ),
  ),
  GoRoute(
    path: Routes.settingsExperiments,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.experiments),
  ),
  GoRoute(
    path: Routes.settingsInfrastructure,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.infrastructure),
  ),
  GoRoute(
    path: Routes.settingsAbout,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.about),
  ),
  GoRoute(
    path: Routes.settingsWhatsNew,
    builder: (_, _) => _framed(const ReleaseNotesPage()),
  ),
  GoRoute(
    path: Routes.settingsReminders,
    builder: (_, _) => _framed(const ReminderSettingsPage()),
  ),
  GoRoute(
    path: Routes.settingsSession,
    builder: (_, _) =>
        const SettingsPage(section: SettingsSectionDestination.session),
  ),
  GoRoute(
    path: Routes.settingsAccountSecurity,
    builder: (_, _) => _framed(const AccountSecurityPage()),
  ),
  GoRoute(
    path: Routes.settingsMfaApproval,
    builder: (_, state) => _framed(
      MfaRequestPage(
        challengeId: state.uri.queryParameters['challengeId'] ?? '',
        userId: state.uri.queryParameters['userId'] ?? '',
      ),
    ),
  ),
  GoRoute(
    path: Routes.settingsQrLoginScan,
    builder: (_, _) => _framed(const QrLoginScannerPage()),
  ),
  GoRoute(
    path: Routes.settingsWorkspace,
    builder: (_, _) => _framed(const SettingsWorkspacePage()),
  ),
  GoRoute(
    path: Routes.settingsWorkspaceSecrets,
    builder: (_, _) => _framed(const SettingsWorkspaceSecretsPage()),
  ),
  GoRoute(
    path: Routes.settingsWorkspaceMembers,
    builder: (_, _) => _framed(const SettingsWorkspaceMembersPage()),
  ),
  GoRoute(
    path: Routes.settingsWorkspaceRoles,
    builder: (_, _) => _framed(const SettingsWorkspaceRolesPage()),
  ),
  GoRoute(
    path: Routes.settingsMobileVersions,
    builder: (_, _) => _framed(const MobileVersionSettingsPage()),
  ),
  GoRoute(
    path: Routes.settingsProfile,
    builder: (_, _) => _framed(const ProfilePage()),
  ),
  GoRoute(
    path: Routes.settingsAccounts,
    builder: (_, _) => _framed(const ManageAccountsPage()),
  ),
  GoRoute(
    path: Routes.settingsInternalAccounts,
    builder: (_, _) => _framed(const InternalAccountsPage(embedded: true)),
  ),
  GoRoute(
    path: Routes.settingsOffline,
    builder: (_, _) => _framed(const OfflinePage(embedded: true)),
  ),
  GoRoute(
    path: Routes.settingsOfflineModule,
    redirect: (_, state) =>
        const {
          'finance',
          'inventory',
          'tasks',
          'calendar',
        }.contains(state.pathParameters['moduleId'])
        ? null
        : Routes.settingsOffline,
    builder: (_, state) => _framed(
      OfflineModulePage(
        moduleId: state.pathParameters['moduleId']!,
        embedded: true,
      ),
    ),
  ),
];
