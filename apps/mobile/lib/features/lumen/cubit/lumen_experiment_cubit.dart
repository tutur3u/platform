import 'dart:async';

import 'package:bloc/bloc.dart';
import 'package:equatable/equatable.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// SharedPreferences key controlling the Lumen Experiment opt-in.
/// Always defaults to `false` (off).
const String lumenExperimentPreferenceKey = 'experiment_lumen_enabled';

class LumenExperimentState extends Equatable {
  const LumenExperimentState({this.enabled = false, this.loaded = false});

  final bool enabled;
  final bool loaded;

  LumenExperimentState copyWith({bool? enabled, bool? loaded}) =>
      LumenExperimentState(
        enabled: enabled ?? this.enabled,
        loaded: loaded ?? this.loaded,
      );

  @override
  List<Object?> get props => [enabled, loaded];
}

/// App-wide cubit owning the Lumen Experiment toggle.
///
/// Provided above the router in `App` so both the desktop apps-picker dialog
/// (root navigator) and `AppRouter` redirects observe changes reactively.
class LumenExperimentCubit extends Cubit<LumenExperimentState> {
  LumenExperimentCubit({
    Future<SharedPreferences> Function()? preferencesLoader,
    bool initialEnabled = false,
    bool initiallyLoaded = false,
  }) : _preferencesLoader = preferencesLoader ?? SharedPreferences.getInstance,
       super(
         LumenExperimentState(enabled: initialEnabled, loaded: initiallyLoaded),
       );

  final Future<SharedPreferences> Function() _preferencesLoader;

  Future<void> load() async {
    try {
      final prefs = await _preferencesLoader();
      final enabled = prefs.getBool(lumenExperimentPreferenceKey) ?? false;
      if (!isClosed) {
        emit(LumenExperimentState(enabled: enabled, loaded: true));
      }
    } on Exception {
      if (!isClosed) {
        emit(const LumenExperimentState(loaded: true));
      }
    }
  }

  Future<void> setEnabled(bool value) async {
    if (state.enabled == value && state.loaded) {
      return;
    }
    if (!isClosed) {
      emit(LumenExperimentState(enabled: value, loaded: true));
    }
    try {
      final prefs = await _preferencesLoader();
      await prefs.setBool(lumenExperimentPreferenceKey, value);
    } on Exception {
      // Keep the in-memory toggle responsive even if storage fails transiently.
    }
  }
}
