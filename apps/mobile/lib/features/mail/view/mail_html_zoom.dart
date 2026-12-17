import 'dart:math' as math;

import 'package:flutter/gestures.dart';

/// Hands a two-finger pinch over an email to its WebView.
///
/// The email sits in the reader's own list, so one finger must keep scrolling
/// that list. This recognizer stays undecided for a single pointer and wins
/// as soon as a second one lands.
class MailPinchRecognizer extends OneSequenceGestureRecognizer {
  MailPinchRecognizer({super.debugOwner});

  final Set<int> _pointers = {};
  bool _pinching = false;

  @override
  void addAllowedPointer(PointerDownEvent event) {
    super.addAllowedPointer(event);
    _pointers.add(event.pointer);
    if (_pointers.length > 1) {
      _pinching = true;
      resolve(GestureDisposition.accepted);
    }
  }

  @override
  void handleEvent(PointerEvent event) {
    if (event is! PointerUpEvent && event is! PointerCancelEvent) return;
    _pointers.remove(event.pointer);
    stopTrackingPointer(event.pointer);
  }

  @override
  void rejectGesture(int pointer) {
    super.rejectGesture(pointer);
    _pointers.remove(pointer);
    stopTrackingPointer(pointer);
  }

  @override
  void didStopTrackingLastPointer(int pointer) {
    if (!_pinching) resolve(GestureDisposition.rejected);
    _pinching = false;
    _pointers.clear();
  }

  @override
  String get debugDescription => 'mail pinch';
}

/// How far the list must move to keep the same words on screen once a zoomed
/// email's box takes its new height.
///
/// While the fingers are down the box keeps its height and the WebView scrolls
/// inside it to [nativeOffset]. The grown box shows that part directly, so the
/// list takes the offset over. Zooming out has no offset to take over; the
/// [visibleTop] line, in pixels below the email's top, shrinks with the email.
double mailZoomScrollDelta({
  required double from,
  required double to,
  required double nativeOffset,
  required double visibleTop,
}) {
  if (nativeOffset > 0) return nativeOffset;
  if (to >= from) return 0;
  return math.max(0, visibleTop) * (to / from - 1);
}
