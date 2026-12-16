part of 'settings_page.dart';

/// Single-column General preferences: language, time zones, interaction,
/// link browser, and desktop updates.
class _GeneralPreferencesSection extends StatelessWidget {
  const _GeneralPreferencesSection({
    required this.permissionsRepository,
    required this.permissionsRevision,
    required this.languageLabel,
    required this.onChangeLanguage,
    required this.hapticsEnabled,
    required this.onToggleHaptics,
    required this.anchors,
  });

  final WorkspacePermissionsRepository permissionsRepository;
  final int permissionsRevision;
  final String languageLabel;
  final VoidCallback onChangeLanguage;
  final bool hapticsEnabled;
  final VoidCallback onToggleHaptics;
  final GlobalKey Function(String id) anchors;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final auth = context.watch<AuthCubit?>();
    final userId = auth == null ? currentCacheUserId() : auth.state.user?.id;
    final workspaceId = context.select<WorkspaceCubit, String?>(
      (cubit) => cubit.state.currentWorkspace?.id,
    );

    final language = SettingsTile(
      key: const ValueKey('settings-language-row'),
      grouped: true,
      icon: LucideIcons.globe,
      title: l10n.settingsLanguage,
      value: languageLabel,
      onTap: onChangeLanguage,
    );
    final personalZone = TimezoneSettingsTile(
      userId: userId,
      workspaceId: workspaceId,
      grouped: true,
    );
    final workspaceZone = workspaceId == null
        ? null
        : WorkspaceTimezoneSettingsTile(
            userId: userId,
            workspaceId: workspaceId,
            permissionsRepository: permissionsRepository,
            refreshRevision: permissionsRevision,
            grouped: true,
          );
    final haptics = SettingsTile(
      key: const ValueKey('settings-haptics-row'),
      grouped: true,
      icon: LucideIcons.vibrate,
      title: l10n.settingsHaptics,
      trailingValue: hapticsEnabled ? l10n.commonOn : l10n.commonOff,
      onTap: onToggleHaptics,
    );

    final groups = <(String, String, List<Widget>)>[
      ('language', '', [language]),
      (
        'time-zone',
        l10n.settingsTimeZoneGroup,
        [personalZone, if (workspaceZone != null) workspaceZone],
      ),
      (
        'interaction',
        l10n.settingsAppPreferences,
        [haptics, const LinkBrowserSettingsTile()],
      ),
      if (DesktopUpdateSettings.available(context))
        (
          'desktop-updates',
          l10n.desktopUpdateTitle,
          [const DesktopUpdateSettings()],
        ),
    ];

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < groups.length; index++) ...[
          if (index > 0) const SizedBox(height: SettingsRowLayout.groupGap),
          SettingsCompactSection(
            key: anchors(groups[index].$1),
            title: groups[index].$2,
            children: groups[index].$3,
          ),
        ],
      ],
    );
  }
}

/// Single-column Notifications section: push notifications, reminders, and
/// Mastermind Inbox alerts when visible.
class _NotificationsSection extends StatelessWidget {
  const _NotificationsSection({required this.anchors});

  final GlobalKey Function(String id) anchors;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final auth = context.watch<AuthCubit?>();
    final userId = auth == null ? currentCacheUserId() : auth.state.user?.id;
    final canOpenMastermind =
        context.watch<MastermindAccessCubit?>()?.state.visible ?? false;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SettingsCompactSection(
          key: anchors('notifications'),
          title: l10n.settingsNotificationsTitle,
          children: [
            const PushSettingsTile(),
            SettingsTile(
              key: const ValueKey('settings-reminders-row'),
              grouped: true,
              icon: LucideIcons.bellRing,
              title: l10n.remindersTitle,
              onTap: () => context.push(Routes.settingsReminders),
            ),
          ],
        ),
        if (canOpenMastermind && userId != null) ...[
          const SizedBox(height: SettingsRowLayout.groupGap),
          SettingsCompactSection(
            key: anchors('mastermind-alerts'),
            title: l10n.settingsMastermindPushTitle,
            children: [
              MastermindPushSettings(key: ValueKey(userId), userId: userId),
            ],
          ),
        ],
      ],
    );
  }
}

/// Single-column Privacy & Offline section: offline storage, offline mode,
/// guest sync, telemetry, Mira AI consent, and blocked people.
class _PrivacyOfflineSection extends StatelessWidget {
  const _PrivacyOfflineSection({required this.anchors});

  final GlobalKey Function(String id) anchors;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final auth = context.watch<AuthCubit?>();
    final userId = auth == null ? currentCacheUserId() : auth.state.user?.id;
    final workspaceId = context.select<WorkspaceCubit, String?>(
      (cubit) => cubit.state.currentWorkspace?.id,
    );
    final miraConsent = context.watch<MiraAiConsentProvision?>()?.controller;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SettingsCompactSection(
          key: anchors('offline'),
          title: l10n.offlineSectionTitle,
          children: [
            SettingsTile(
              key: const ValueKey('settings-offline-row'),
              grouped: true,
              icon: LucideIcons.hardDriveDownload,
              title: l10n.offlineSectionTitle,
              subtitle: l10n.settingsAppOfflineDataDescription,
              wrapSupportingText: true,
              onTap: () => context.push(Routes.settingsOffline),
            ),
            SettingsTile(
              grouped: true,
              icon: LucideIcons.cloudOff,
              title: l10n.guestOffline,
              onTap: () => scheduleOfflineLaunch(context),
            ),
            if (auth?.state.status == AuthStatus.authenticated &&
                workspaceId != null)
              SettingsTile(
                grouped: true,
                icon: LucideIcons.cloudUpload,
                title: l10n.guestSyncTitle,
                onTap: () => showGuestSync(context),
              ),
          ],
        ),
        const SizedBox(height: SettingsRowLayout.groupGap),
        SettingsCompactSection(
          key: anchors('privacy'),
          title: l10n.settingsPrivacy,
          children: [
            const TelemetrySettingsTile(),
            if (miraConsent != null && userId != null)
              MiraAiConsentSettingsTile(
                key: ValueKey(('mira-ai-consent', userId)),
                controller: miraConsent,
              ),
            if (workspaceId != null)
              BlockedPeopleSettingsTile(workspaceId: workspaceId),
          ],
        ),
      ],
    );
  }
}
