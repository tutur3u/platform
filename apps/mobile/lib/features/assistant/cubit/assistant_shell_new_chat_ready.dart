part of 'assistant_shell_cubit.dart';

/// Longest a new chat waits for the session before its send fails.
const assistantNewChatReadyWait = Duration(seconds: 20);

extension AssistantShellNewChatReady on AssistantShellCubit {
  /// Whether a new chat may be created now: the session has loaded for the
  /// current actor and no settings change is still being saved.
  bool get newChatReady =>
      !isClosed && sessionReady && !_settingsSelectionPending;

  /// Completes true once [newChatReady] holds, or false when [isCurrent]
  /// fails, the cubit closes or [timeout] passes first. Sends that create a
  /// chat wait here, so one started during the session load is created on
  /// the credits that load resolves instead of failing.
  Future<bool> whenNewChatReady({
    required bool Function() isCurrent,
    Duration timeout = assistantNewChatReadyWait,
  }) => _whenSettled(() => newChatReady, isCurrent, timeout);

  /// Completes true once no settings change is still being saved, on the
  /// same terms as [whenNewChatReady]. A chat that exists already stores its
  /// settings, so its sends wait only for the save, not the session.
  Future<bool> whenSettingsSaved({
    required bool Function() isCurrent,
    Duration timeout = assistantNewChatReadyWait,
  }) => _whenSettled(
    () => !isClosed && !_settingsSelectionPending,
    isCurrent,
    timeout,
  );

  Future<bool> _whenSettled(
    bool Function() ready,
    bool Function() isCurrent,
    Duration timeout,
  ) async {
    if (ready()) return isCurrent();
    if (isClosed || !isCurrent()) return false;
    final result = Completer<bool>();
    void check() {
      if (result.isCompleted) return;
      if (!isCurrent() || isClosed) {
        result.complete(false);
      } else if (ready()) {
        result.complete(true);
      }
    }

    void settle(bool value) {
      if (!result.isCompleted) result.complete(value);
    }

    final timer = Timer(timeout, () => settle(false));
    final subscription = stream.listen(
      (_) => check(),
      onDone: () => settle(false),
    );
    // A settings save can finish without a state change.
    unawaited(_pendingSelection?.done.then((_) => check()));
    try {
      return await result.future;
    } finally {
      timer.cancel();
      await subscription.cancel();
    }
  }
}
