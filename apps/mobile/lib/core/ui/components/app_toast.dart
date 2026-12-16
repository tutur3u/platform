import 'dart:async';
import 'dart:math' as math;

import 'package:clock/clock.dart';
import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout_tokens.dart';
import 'package:mobile/core/responsive/breakpoints.dart';
import 'package:mobile/core/ui/components/account_overlay_scope.dart';
import 'package:mobile/core/ui/components/app_alert.dart';
import 'package:mobile/core/ui/components/app_toaster_view.dart';

/// Why a toast left the screen. A caller's own [AppToastHandle.close] is not
/// reported.
enum AppToastClose {
  /// Its time ran out.
  timeout,

  /// The person swiped it away or pressed its close button.
  dismissed,

  /// The person pressed its action.
  action,

  /// Its overlay or account session went away.
  removed,
}

/// Handle to a visible toast.
class AppToastHandle {
  AppToastHandle._(this._toaster);

  final AppToaster _toaster;
  bool _closed = false;

  bool get isOpen => !_closed;

  void close() => _toaster.remove(this, null);
}

/// One queued toast: its content, owner session and timer.
class AppToastData {
  AppToastData._({
    required this.id,
    required this.handle,
    required this.message,
    required this.title,
    required this.variant,
    required this.actionLabel,
    required this.epoch,
    required this.duration,
    required VoidCallback? onAction,
    required ValueChanged<AppToastClose>? onClose,
  }) : _onAction = onAction,
       _onClose = onClose,
       remaining = duration;

  final int id;
  final AppToastHandle handle;
  final String message;
  final String? title;
  final AppAlertVariant variant;
  final String? actionLabel;
  final Object? epoch;
  final Duration duration;
  final VoidCallback? _onAction;
  final ValueChanged<AppToastClose>? _onClose;
  Duration remaining;
  Timer? _timer;
  DateTime? _started;

  bool get hasAction => actionLabel != null && _onAction != null;
}

/// The stacked toasts of one root overlay, placed like web Sonner: bottom
/// right on wide windows, full width above the dock on phones. Toasts float
/// over the page and take no layout space.
class AppToaster {
  AppToaster._(this._overlay);

  factory AppToaster.of(OverlayState overlay) =>
      _toasters[overlay] ??= AppToaster._(overlay);

  static final _toasters = Expando<AppToaster>();
  static var _nextId = 0;

  /// Toasts kept mounted behind the front one; older ones are retired.
  static const int maxVisible = 3;

  final OverlayState _overlay;
  OverlayEntry? _entry;
  int _generation = 0;
  bool _paused = false;

  /// Newest first.
  final toasts = ValueNotifier<List<AppToastData>>(const []);

  /// Distance from the bottom of the overlay to the stack.
  double bottom = AppSpacing.md;

  /// Whether the stack sits at the bottom right at web Sonner's width.
  bool wide = false;

  void add(AppToastData toast) {
    final next = [toast, ...toasts.value];
    for (final retired in next.skip(maxVisible)) {
      _finish(retired, AppToastClose.removed);
    }
    toasts.value = next.take(maxVisible).toList();
    if (!_paused) _start(toast);
    if (_entry == null) {
      final generation = ++_generation;
      final entry = OverlayEntry(
        builder: (_) => AppToasterView(toaster: this, generation: generation),
      );
      _entry = entry;
      _overlay.insert(entry);
    }
  }

  /// Closes [handle]'s toast, reporting [reason] unless the caller closed it.
  void remove(AppToastHandle handle, AppToastClose? reason) {
    final toast = toasts.value.where((t) => identical(t.handle, handle));
    if (toast.isEmpty) {
      handle._closed = true;
      return;
    }
    final data = toast.first;
    toasts.value = [
      for (final t in toasts.value)
        if (!identical(t, data)) t,
    ];
    _finish(data, reason);
    if (toasts.value.isEmpty) {
      // The stack unmounts without a hover exit, so release a held pause
      // here or the next toast would never time out.
      _paused = false;
      final entry = _entry;
      _entry = null;
      if (entry != null && entry.mounted) entry.remove();
    }
  }

  /// Runs [toast]'s action, closing it first so the action may show another.
  void act(AppToastData toast) {
    final action = toast._onAction;
    remove(toast.handle, AppToastClose.action);
    action?.call();
  }

  /// Hover and focus hold every timer, as Sonner does while expanded.
  void pause() {
    if (_paused) return;
    _paused = true;
    final now = clock.now();
    for (final toast in toasts.value) {
      toast._timer?.cancel();
      toast._timer = null;
      final started = toast._started;
      if (started != null) {
        final left = toast.remaining - now.difference(started);
        toast.remaining = left.isNegative ? Duration.zero : left;
      }
      toast._started = null;
    }
  }

  void resume() {
    if (!_paused) return;
    _paused = false;
    toasts.value.forEach(_start);
  }

  /// A stack view left its overlay. When it is the current one, the overlay
  /// itself went away, so every toast it held is removed.
  void viewDisposed(int generation) {
    if (generation != _generation || _entry == null) return;
    _entry = null;
    _paused = false;
    final all = toasts.value;
    toasts.value = const [];
    for (final toast in all) {
      _finish(toast, AppToastClose.removed);
    }
    _toasters[_overlay] = null;
  }

  void _start(AppToastData toast) {
    toast._timer?.cancel();
    toast._started = clock.now();
    toast._timer = Timer(
      toast.remaining,
      () => remove(toast.handle, AppToastClose.timeout),
    );
  }

  void _finish(AppToastData toast, AppToastClose? reason) {
    toast._timer?.cancel();
    toast._timer = null;
    if (toast.handle._closed) return;
    toast.handle._closed = true;
    if (reason != null) toast._onClose?.call(reason);
  }
}

/// Shows a transient message that floats over the page, like web Sonner.
/// Replaces `shad.showToast` and ad-hoc `ScaffoldMessenger` snack bars.
///
/// Toasts stack: the newest is in front, up to [AppToaster.maxVisible] peek
/// behind it, and hovering expands the stack and holds every timer. Each one
/// swipes away or closes with its close button. On phones the bottom offset
/// reads the caller's `MediaQuery.padding.bottom`, which the shell publishes
/// as dock clearance; taller page content may supply [bottomClearance]
/// without reducing the shell minimum. Wide windows, which have no dock, sit
/// the stack 16dp from the bottom right corner at Sonner's width, raised
/// above [bottomClearance] when the page keeps a composer there.
///
/// [onClose] reports a timeout, dismissal, action or removal, but not a
/// caller's own [AppToastHandle.close].
AppToastHandle showAppToast(
  BuildContext context, {
  required String message,
  String? title,
  AppAlertVariant variant = AppAlertVariant.neutral,
  String? actionLabel,
  VoidCallback? onAction,
  Duration duration = const Duration(seconds: 4),
  double? bottomClearance,
  ValueChanged<AppToastClose>? onClose,
}) {
  final overlay = Overlay.of(context, rootOverlay: true);
  final toaster = AppToaster.of(overlay);
  final size = MediaQuery.sizeOf(context);
  final wide =
      size.width >= AppLayout.navigationRailMinWidth &&
      size.shortestSide >= Breakpoints.mediumMin;
  final clearance = MediaQuery.paddingOf(context).bottom;
  toaster
    ..wide = wide
    ..bottom = wide
        ? math.max(
            MediaQuery.viewPaddingOf(context).bottom + AppSpacing.lg,
            (bottomClearance ?? 0) + AppSpacing.md,
          )
        : math.max(clearance, bottomClearance ?? clearance) + AppSpacing.md;
  final handle = AppToastHandle._(toaster);
  toaster.add(
    AppToastData._(
      id: AppToaster._nextId++,
      handle: handle,
      message: message,
      title: title,
      variant: variant,
      actionLabel: actionLabel,
      epoch: AccountOverlayScope.epochOf(context),
      duration: duration,
      onAction: onAction,
      onClose: onClose,
    ),
  );
  return handle;
}
