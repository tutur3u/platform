import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/mobile_link_launcher.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/user_profile.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/profile/view/profile_account_actions.dart';
import 'package:mobile/features/profile/view/profile_link_row.dart';
import 'package:mobile/features/profile/view/profile_surface.dart';
import 'package:mobile/features/settings/data/account_deletion_repository.dart';
import 'package:mobile/features/settings/view/account_deletion_flow.dart';
import 'package:mobile/features/shell/view/account_presentation.dart';
import 'package:mobile/l10n/l10n.dart';

/// Opens account switching from the signed-in account's profile.
class ProfileAccountSwitchRow extends StatelessWidget {
  const ProfileAccountSwitchRow({this.profile, this.avatarUrl, super.key});

  final UserProfile? profile;
  final String? avatarUrl;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final active = context.select<AuthCubit, AccountIdentity?>(
      (cubit) => activeAccountIdentity(
        cubit.state,
        profile: profile,
        avatarUrl: avatarUrl,
      ),
    );
    return Semantics(
      label: l10n.authSwitchAccount,
      child: ProfileLinkRow(
        key: const ValueKey('profile-switch-account'),
        title: active?.name ?? l10n.authSwitchAccount,
        subtitle: active?.email,
        icon: LucideIcons.users,
        tone: AppTone.primary,
        leading: active == null
            ? null
            : AccountAvatar(identity: active, size: ProfileLinkRow.tileSize),
        onTap: () => unawaited(
          showProfileAccountSwitcher(
            context,
            profile: profile,
            avatarUrl: avatarUrl,
          ),
        ),
      ),
    );
  }
}

/// Shortcuts to the settings people reach for from their profile.
class ProfileLinkGroups extends StatelessWidget {
  const ProfileLinkGroups({super.key});

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    ProfileLinkRow link(
      String id,
      IconData icon,
      AppTone tone,
      String title,
      String route,
    ) => ProfileLinkRow(
      key: ValueKey('profile-link-$id'),
      icon: icon,
      tone: tone,
      title: title,
      onTap: () => context.push(route),
    );
    Widget card(List<Widget> rows) =>
        ProfileCard(dividerInset: ProfileLinkRow.dividerInset, children: rows);
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        card([
          link(
            'settings',
            LucideIcons.settings,
            AppTone.neutral,
            l10n.navSettings,
            Routes.settings,
          ),
          link(
            'appearance',
            LucideIcons.palette,
            AppTone.primary,
            l10n.settingsAppearance,
            Routes.settingsAppearance,
          ),
          link(
            'notifications',
            LucideIcons.bell,
            AppTone.warning,
            l10n.profileNotifications,
            Routes.settingsReminders,
          ),
        ]),
        const SizedBox(height: AppLayout.itemGap),
        card([
          link(
            'security',
            LucideIcons.shieldCheck,
            AppTone.success,
            l10n.profileSecurityDevices,
            Routes.settingsSession,
          ),
        ]),
        const SizedBox(height: AppLayout.itemGap),
        card([
          link(
            'help',
            LucideIcons.lifeBuoy,
            AppTone.info,
            l10n.profileHelpFeedback,
            Routes.settingsFeedback,
          ),
          link(
            'about',
            LucideIcons.info,
            AppTone.neutral,
            l10n.profileAbout,
            Routes.settingsAbout,
          ),
        ]),
      ],
    );
  }
}

/// Sign out, confirmed in a dialog, and Delete account, the same in-app
/// deletion as the Settings row.
class ProfileDangerGroup extends StatelessWidget {
  const ProfileDangerGroup({this.launch, this.repository, super.key});

  /// Test seam for the platform launcher.
  final MobileLinkLaunch? launch;

  /// Test seam for the deletion requests.
  final AccountDeletionRepository? repository;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return ProfileCard(
      dividerInset: ProfileLinkRow.dividerInset,
      children: [
        ProfileLinkRow(
          key: const ValueKey('profile-sign-out'),
          icon: LucideIcons.logOut,
          title: l10n.settingsSignOut,
          destructive: true,
          showChevron: false,
          onTap: () => unawaited(confirmProfileSignOut(context)),
        ),
        ProfileLinkRow(
          key: const ValueKey('profile-delete-account'),
          icon: LucideIcons.trash2,
          title: l10n.settingsDeleteAccount,
          destructive: true,
          showChevron: false,
          onTap: () => unawaited(
            startAccountDeletion(
              context,
              repository: repository,
              launch: launch,
            ),
          ),
        ),
      ],
    );
  }
}
