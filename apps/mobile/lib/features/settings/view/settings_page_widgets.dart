part of 'settings_page.dart';

/// Compact/mobile Settings section list page: grouped section rows mirroring
/// web Settings order and copy. Tapping any section pushes its single-column
/// detail page.
class _SettingsMobileSectionList extends StatelessWidget {
  const _SettingsMobileSectionList({
    required this.showInfrastructure,
    required this.appearanceIsNew,
    required this.onOpenAppearance,
    required this.anchors,
  });

  final bool showInfrastructure;
  final bool appearanceIsNew;
  final VoidCallback onOpenAppearance;
  final GlobalKey Function(String id) anchors;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final workspaceName = context.select<WorkspaceCubit, String?>(
      (cubit) => cubit.state.currentWorkspace?.name,
    );
    final groups = buildSettingsSectionGroups(
      context,
      showInfrastructure: showInfrastructure,
    );

    Widget buildSectionTile(SettingsSectionSpec section) {
      return switch (section.id) {
        SettingsSectionId.profile => const SettingsProfileRow(
          key: ValueKey('settings-profile-row'),
        ),
        SettingsSectionId.appearance => SettingsTile(
          key: const ValueKey('settings-appearance-row'),
          grouped: true,
          icon: section.icon,
          title: section.title,
          subtitle: section.description,
          wrapSupportingText: true,
          badge: appearanceIsNew ? l10n.appearanceNew : null,
          onTap: onOpenAppearance,
        ),
        SettingsSectionId.workspace => SettingsTile(
          key: const ValueKey('settings-workspace-row'),
          grouped: true,
          icon: section.icon,
          title: section.title,
          subtitle: workspaceName ?? l10n.settingsNoWorkspaceSelected,
          wrapSupportingText: true,
          onTap: () => unawaited(context.push(section.route)),
        ),
        _ => SettingsTile(
          key: ValueKey('settings-section-${section.id.name}'),
          grouped: true,
          icon: section.icon,
          title: section.title,
          subtitle: section.description,
          wrapSupportingText: true,
          onTap: () => unawaited(context.push(section.route)),
        ),
      };
    }

    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        for (var index = 0; index < groups.length; index++) ...[
          if (index > 0) const SizedBox(height: SettingsRowLayout.groupGap),
          StaggeredEntry(
            index: index,
            playOnceKey: 'settings-mobile-group-${groups[index].id.name}',
            child: SettingsCompactSection(
              key: anchors('group-${groups[index].id.name}'),
              title: groups[index].title,
              children: [
                for (final section in groups[index].sections)
                  buildSectionTile(section),
              ],
            ),
          ),
        ],
      ],
    );
  }
}
