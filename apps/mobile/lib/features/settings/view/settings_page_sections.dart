part of 'settings_page.dart';

class _AboutSection extends StatelessWidget {
  const _AboutSection({required this.packageInfo});

  final PackageInfo? packageInfo;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        SettingsSection(
          title: l10n.settingsSupportGroup,
          grouped: true,
          children: [
            SettingsTile(
              grouped: true,
              icon: LucideIcons.messageSquareText,
              title: l10n.feedbackTitle,
              onTap: () => context.push(Routes.settingsFeedback),
            ),
            SettingsTile(
              grouped: true,
              icon: LucideIcons.sparkles,
              title: l10n.settingsWhatsNew,
              subtitle: l10n.settingsWhatsNewDescription,
              wrapSupportingText: true,
              onTap: () => context.push(Routes.settingsWhatsNew),
            ),
            SettingsTile(
              grouped: true,
              icon: LucideIcons.compass,
              title: l10n.connectedOnboardingSettingsTitle,
              onTap: () => Navigator.of(context, rootNavigator: true).push(
                MaterialPageRoute<void>(
                  builder: (_) => const OnboardingPage(replay: true),
                ),
              ),
            ),
          ],
        ),
        const SizedBox(height: SettingsRowLayout.groupGap),
        SettingsSection(
          title: l10n.settingsAboutSectionTitle,
          grouped: true,
          children: [
            SettingsTile(
              grouped: true,
              icon: LucideIcons.fileText,
              title: l10n.settingsLicensesSectionTitle,
              subtitle: l10n.settingsLicenseViewerDescription,
              wrapSupportingText: true,
              onTap: () => showSettingsLicensePage(
                context: context,
                applicationName: packageInfo?.appName ?? 'Tuturuuu',
                applicationVersion: _formatVersionLabel(packageInfo),
              ),
            ),
            SettingsDiagnostics(version: _formatVersionLabel(packageInfo)),
          ],
        ),
      ],
    );
  }
}

class _InfrastructureSection extends StatelessWidget {
  const _InfrastructureSection();

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;

    return SettingsSection(
      title: '',
      grouped: true,
      children: [
        SettingsTile(
          grouped: true,
          icon: LucideIcons.shieldUser,
          title: l10n.adminAccountsTitle,
          subtitle: l10n.adminAccountsDescription,
          wrapSupportingText: true,
          onTap: () => context.push(Routes.settingsInternalAccounts),
        ),
        SettingsTile(
          grouped: true,
          icon: LucideIcons.download,
          title: l10n.settingsMobileVersions,
          subtitle: l10n.settingsMobileVersionsTileDescription,
          wrapSupportingText: true,
          onTap: () => context.push(Routes.settingsMobileVersions),
        ),
      ],
    );
  }
}

String _formatVersionLabel(PackageInfo? packageInfo) {
  if (packageInfo == null) {
    return '...';
  }

  final buildNumber = packageInfo.buildNumber.trim();
  if (buildNumber.isEmpty) {
    return packageInfo.version;
  }

  return '${packageInfo.version} ($buildNumber)';
}
