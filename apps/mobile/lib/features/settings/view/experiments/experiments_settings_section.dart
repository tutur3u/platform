import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_registry.dart';
import 'package:mobile/features/settings/view/settings_widgets.dart';
import 'package:mobile/l10n/l10n.dart';

/// Single-column Experiments settings body backed by
/// [experimentSettingsRegistry].
class ExperimentsSettingsSection extends StatelessWidget {
  const ExperimentsSettingsSection({this.entries, super.key});

  /// Optional override for tests; defaults to [experimentSettingsRegistry].
  final List<SettingsExperimentEntry>? entries;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final source = entries ?? experimentSettingsRegistry;
    final visibleEntries = source
        .where((entry) => entry.visible?.call(context) ?? true)
        .toList(growable: false);

    if (visibleEntries.isEmpty) {
      return SettingsGroup(
        key: const ValueKey('settings-experiments-empty'),
        children: [
          SettingsTile(
            grouped: true,
            showChevron: false,
            icon: LucideIcons.flaskConical,
            title: l10n.settingsExperimentsEmptyTitle,
            subtitle: l10n.settingsExperimentsEmptyDescription,
            wrapSupportingText: true,
          ),
        ],
      );
    }

    return SettingsGroup(
      key: const ValueKey('settings-experiments-group'),
      children: [
        for (final entry in visibleEntries)
          entry.tileBuilder?.call(context) ??
              _ExperimentToggleRow(entry: entry),
      ],
    );
  }
}

class _ExperimentToggleRow extends StatelessWidget {
  const _ExperimentToggleRow({required this.entry});

  final SettingsExperimentEntry entry;

  @override
  Widget build(BuildContext context) {
    final enabled = entry.isEnabled(context);
    final title = entry.titleBuilder(context);
    final description = entry.descriptionBuilder(context);
    final badge = entry.badgeBuilder?.call(context);

    void toggle() {
      unawaited(AppHaptics.selection());
      unawaited(Future<void>.sync(() => entry.onChanged(context, !enabled)));
    }

    return Semantics(
      toggled: enabled,
      child: SettingsTile(
        key: ValueKey('settings-experiment-${entry.id}'),
        grouped: true,
        icon: entry.icon,
        title: title,
        subtitle: description,
        badge: badge,
        wrapSupportingText: true,
        showChevron: false,
        trailingWidth: 60,
        trailing: ExcludeFocus(
          child: ExcludeSemantics(
            child: IgnorePointer(
              child: AppSwitch(value: enabled, onChanged: (_) {}),
            ),
          ),
        ),
        onTap: toggle,
      ),
    );
  }
}
