import 'dart:async';

import 'package:flutter/foundation.dart';

/// Replay owns the entire drain, including durable acknowledgment cleanup.
/// A restart that wins admission holds subsequent drains until it fails or
/// returns control. No connectivity or lifecycle callback bypasses this gate.
class OfflineReplayGuard extends ChangeNotifier {
  OfflineReplayGuard({required this.hasPendingWrites});

  final bool Function() hasPendingWrites;
  Completer<void>? _pause;
  int _active = 0;

  bool get idle => _pause == null && _active == 0 && !hasPendingWrites();

  Future<void> replay(Future<void> Function() drain) async {
    while (_pause != null) {
      await _pause!.future;
    }
    _active++;
    scheduleMicrotask(notifyListeners);
    try {
      await drain();
    } finally {
      _active--;
      notifyListeners();
    }
  }

  Future<void> pauseWhile(Future<void> Function() restart) async {
    if (!idle) throw StateError('Replay is not idle');
    final pause = Completer<void>();
    _pause = pause;
    try {
      await restart();
    } finally {
      _pause = null;
      pause.complete();
      notifyListeners();
    }
  }
}
