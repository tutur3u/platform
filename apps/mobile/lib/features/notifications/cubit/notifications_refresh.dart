part of 'notifications_cubit.dart';

/// Reads the cubit can recover from: request failures, and a revalidating
/// read invalidated mid-flight. Programming errors still surface.
bool _isRecoverableRead(Object error) =>
    error is Exception || error is CacheReadInvalidatedError;

/// A post-write read can be invalidated by that write's own replay, which
/// means a newer response is available. One retry reads it.
Future<T> _readFresh<T>(Future<T> Function() read) async {
  try {
    return await read();
  } on Object catch (error) {
    if (error is! CacheReadInvalidatedError) rethrow;
    return await read();
  }
}

/// Post-write reloads of the unread count and every loaded feed.
extension _NotificationsRefresh on NotificationsCubit {
  Future<bool> _refreshLoadedTabs({
    NotificationsTab? preferredTab,
    bool Function()? isCurrent,
  }) async {
    final epoch = _scopeEpoch;
    final actor = _currentUserId();
    bool current() =>
        _isCurrentScope(epoch, actor) && isCurrent?.call() != false;
    if (!current()) return false;
    // Invalidate pre-write publication before awaiting either count or feed.
    final previousTabs = Map<NotificationsTab, Future<bool>>.of(_tabRefreshes);
    for (final tab in NotificationsTab.values) {
      _tabGenerations[tab] = (_tabGenerations[tab] ?? 0) + 1;
    }
    for (final previous in previousTabs.values) {
      try {
        await previous;
      } on Object {
        // The receipt is the fresh post-write request, not the old flight.
      }
      if (!current()) return false;
    }
    // A completed mutation needs a count requested after the write.
    await _unreadRefresh;
    if (!current()) return false;
    var succeeded = await _refreshUnreadCountResult();
    if (!current()) return false;

    final loadedTabs = [
      for (final tab in NotificationsTab.values)
        if (state.feedFor(tab).hasLoadedOnce) tab,
    ];
    for (final tab in loadedTabs) {
      succeeded = await _loadPostWriteTab(tab) && succeeded;
      if (!current()) return false;
    }
    if (loadedTabs.isEmpty && preferredTab != null) {
      succeeded = await _loadPostWriteTab(preferredTab) && succeeded;
    }
    return succeeded;
  }

  /// Reloads [tab] after a write. A reload superseded by a newer one, such
  /// as a second read's refresh, is not a failure: the newer reload is the
  /// receipt, so this joins or restarts it a bounded number of times.
  Future<bool> _loadPostWriteTab(NotificationsTab tab) async {
    for (var attempt = 0; ; attempt++) {
      final flight = _loadTabResult(tab, refresh: true);
      final generation = _tabGenerations[tab];
      if (await flight) return true;
      final superseded = generation != _tabGenerations[tab];
      if (!superseded || attempt >= 2 || isClosed) return false;
    }
  }
}
