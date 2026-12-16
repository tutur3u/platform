import 'dart:async';

import 'package:flutter/widgets.dart';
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
    <SettingsExperimentEntry>[];
