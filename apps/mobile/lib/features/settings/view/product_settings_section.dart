import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/data/repositories/time_tracker_repository.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/settings/view/product_settings_registry.dart';
import 'package:mobile/features/settings/view/settings_widgets.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Settings > Apps: one row per app, each with a summary of current values.
class ProductSettingsSection extends StatefulWidget {
  const ProductSettingsSection({
    this.timeTrackerRepository,
    this.showCaption = true,
    super.key,
  });

  final ITimeTrackerRepository? timeTrackerRepository;
  final bool showCaption;

  @override
  State<ProductSettingsSection> createState() => _ProductSettingsSectionState();
}

class _ProductSettingsSectionState extends State<ProductSettingsSection> {
  late final ITimeTrackerRepository _timer =
      widget.timeTrackerRepository ?? TimeTrackerRepository();
  var _summaries = const AppSettingsSummaries();

  @override
  void initState() {
    super.initState();
    unawaited(_load());
  }

  Future<void> _load() async {
    try {
      final pomodoro = await _timer.loadPomodoroSettings();
      if (!mounted) return;
      setState(() => _summaries = AppSettingsSummaries(pomodoro: pomodoro));
    } on Exception {
      // Rows stay reachable without a summary.
    }
  }

  Future<void> _open(ProductSettingsEntry entry) async {
    await entry.open(context);
    // Values may have changed on the sub-screen.
    if (mounted) await _load();
  }

  @override
  Widget build(BuildContext context) {
    context
      ..watch<AuthCubit>()
      ..watch<WorkspaceCubit>();
    final entries = productSettingsRegistry
        .where((entry) => entry.visible(context))
        .toList();
    if (entries.isEmpty) return const SizedBox.shrink();
    return SettingsCompactSection(
      title: widget.showCaption ? context.l10n.settingsAppsGroup : '',
      children: [
        for (final entry in entries)
          SettingsTile(
            key: ValueKey(entry.id),
            icon: entry.icon,
            title: entry.title(context),
            value: entry.summary?.call(context, _summaries),
            grouped: true,
            onTap: () => unawaited(_open(entry)),
          ),
      ],
    );
  }
}
