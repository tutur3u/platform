import 'package:flutter/foundation.dart';
import 'package:flutter/scheduler.dart';
import 'package:flutter/widgets.dart';
import 'package:mobile/core/ui/components/app_toast.dart';

/// Shows Mail's pending-action confirmation as a floating toast, like web
/// Mail's Sonner toast, so it never takes height from the list or reader.
///
/// [feedback] holds the confirmation on screen; setting it to null closes
/// the toast. The toast's own timer (held while hovered) ends it through
/// [onDismissed], as does a swipe or its close button. Undo goes to [onUndo].
class MailFeedbackToast<T extends Object> extends StatefulWidget {
  const MailFeedbackToast({
    required this.feedback,
    required this.message,
    required this.undoLabel,
    required this.canUndo,
    required this.onUndo,
    required this.onDismissed,
    this.duration = const Duration(seconds: 3),
    super.key,
  });

  final ValueListenable<T?> feedback;
  final String Function(T feedback) message;
  final String undoLabel;
  final bool Function(T feedback) canUndo;
  final ValueChanged<T> onUndo;
  final ValueChanged<T> onDismissed;
  final Duration duration;

  @override
  State<MailFeedbackToast<T>> createState() => _MailFeedbackToastState<T>();
}

class _MailFeedbackToastState<T extends Object>
    extends State<MailFeedbackToast<T>> {
  AppToastHandle? _handle;
  T? _shown;

  @override
  void initState() {
    super.initState();
    widget.feedback.addListener(_changed);
    _changed();
  }

  @override
  void didUpdateWidget(MailFeedbackToast<T> oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.feedback != widget.feedback) {
      oldWidget.feedback.removeListener(_changed);
      widget.feedback.addListener(_changed);
      _changed();
    }
  }

  @override
  void dispose() {
    widget.feedback.removeListener(_changed);
    _handle?.close();
    _handle = null;
    super.dispose();
  }

  void _changed() {
    // The overlay cannot change while a frame is being built.
    final phase = SchedulerBinding.instance.schedulerPhase;
    if (phase == SchedulerPhase.persistentCallbacks) {
      SchedulerBinding.instance.addPostFrameCallback((_) => _sync());
    } else {
      _sync();
    }
  }

  void _sync() {
    if (!mounted) return;
    final next = widget.feedback.value;
    if (identical(next, _shown)) return;
    _handle?.close();
    _handle = null;
    _shown = next;
    if (next == null) return;
    _handle = showAppToast(
      context,
      message: widget.message(next),
      duration: widget.duration,
      actionLabel: widget.canUndo(next) ? widget.undoLabel : null,
      onAction: () => widget.onUndo(next),
      onClose: (reason) {
        if (identical(_shown, next)) {
          _shown = null;
          _handle = null;
        }
        if (reason != AppToastClose.action) widget.onDismissed(next);
      },
    );
  }

  @override
  Widget build(BuildContext context) => const SizedBox.shrink();
}
