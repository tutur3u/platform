import 'dart:async';

import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Declarative descriptor for an opt-in experiment rendered in
/// Settings -> Experiments.
///
/// Feature owners append entries to [experimentSettingsRegistry] so each
/// experiment automatically gets a consistent single-column switch row and
/// appears in Settings search. Provide [tileBuilder] only when an experiment
/// requires custom controls beyond a standard toggle.
class SettingsExperimentEntry {
  const SettingsExperimentEntry({
    required this.id,
    required this.icon,
    required this.titleBuilder,
    required this.descriptionBuilder,
    required this.isEnabled,
    required this.onChanged,
    this.badgeBuilder,
    this.visible,
    this.keywords,
    this.tileBuilder,
  });

  /// Stable identifier used for widget keys (`settings-experiment-$id`) and
  /// search entries.
  final String id;
  final IconData icon;
  final String Function(BuildContext context) titleBuilder;
  final String Function(BuildContext context) descriptionBuilder;
  final String? Function(BuildContext context)? badgeBuilder;
  final bool Function(BuildContext context) isEnabled;
  final FutureOr<void> Function(BuildContext context, bool enabled) onChanged;
  final bool Function(BuildContext context)? visible;
  final List<String> Function(AppLocalizations l10n)? keywords;
  final Widget Function(BuildContext context)? tileBuilder;
}

/// Registered opt-in experiments shown in Settings -> Experiments.
final List<SettingsExperimentEntry> experimentSettingsRegistry =
    <SettingsExperimentEntry>[
      SettingsExperimentEntry(
        id: 'lumen',
        icon: LucideIcons.sparkles,
        titleBuilder: (context) => context.l10n.lumenTitle,
        descriptionBuilder: (context) =>
            context.l10n.lumenExperimentDescription,
        badgeBuilder: (context) => context.l10n.settingsExperimentsBadge,
        visible: (context) => context.read<LumenExperimentCubit?>() != null,
        isEnabled: (context) => context.select<LumenExperimentCubit?, bool>(
          (cubit) => cubit?.state.enabled ?? false,
        ),
        onChanged: (context, enabled) =>
            context.read<LumenExperimentCubit?>()?.setEnabled(enabled),
        keywords: (l10n) => [
          l10n.lumenTitle,
          l10n.lumenExperimentDescription,
          'lumen',
          'local-first',
          'knowledge graph',
        ],
      ),
    ];
