import 'dart:async';

import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';

/// Bundles Lumen's app-wide cubits so `App` stays concise while exposing
/// [experiment] above the root navigator (for the desktop apps picker and
/// router redirects) and [workspace] to every Lumen route.
class LumenRuntime {
  LumenRuntime._({required this.experiment, required this.workspace});

  factory LumenRuntime.create() {
    final experiment = LumenExperimentCubit();
    unawaited(experiment.load());
    return LumenRuntime._(
      experiment: experiment,
      workspace: LumenWorkspaceCubit(),
    );
  }

  final LumenExperimentCubit experiment;
  final LumenWorkspaceCubit workspace;

  List<BlocProvider<dynamic>> get providers => [
    BlocProvider<LumenExperimentCubit>.value(value: experiment),
    BlocProvider<LumenWorkspaceCubit>.value(value: workspace),
  ];

  Future<void> close() => Future.wait([experiment.close(), workspace.close()]);
}
