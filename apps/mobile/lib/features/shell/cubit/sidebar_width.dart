import 'package:flutter/foundation.dart';
import 'package:shared_preferences/shared_preferences.dart';

/// The labelled sidebar's resting width: web's `--sidebar-expanded-width`.
const double sidebarDefaultWidth = 256;

/// A roomier resting width the resize handle also snaps to.
const double sidebarWideWidth = 320;

/// Narrowest labelled sidebar; narrower drags show the icon rail.
const double sidebarMinWidth = 208;

/// Widest sidebar, before the window cap in [sidebarMaxWidthFor].
const double sidebarMaxWidth = 400;

/// A drag released below this width collapses to the icon rail.
const double sidebarCollapseThreshold = 152;

/// How close a drag must come to a resting width to snap onto it.
const double sidebarSnapDistance = 16;

/// Keyboard resize steps.
const double sidebarKeyStep = 16;
const double sidebarKeyLargeStep = 64;

/// The widest sidebar a window of [windowWidth] allows: it never takes more
/// than 40% of the window, and never less than [sidebarMinWidth].
double sidebarMaxWidthFor(double windowWidth) =>
    (windowWidth * 0.4).clamp(sidebarMinWidth, sidebarMaxWidth);

/// Where a sidebar resize lands.
@immutable
class SidebarSnap {
  const SidebarSnap({required this.collapsed, required this.width});

  /// Whether the sidebar shows as the icon rail.
  final bool collapsed;

  /// The labelled width, kept while collapsed so expanding restores it.
  final double width;

  @override
  bool operator ==(Object other) =>
      other is SidebarSnap &&
      other.collapsed == collapsed &&
      other.width == width;

  @override
  int get hashCode => Object.hash(collapsed, width);

  @override
  String toString() => 'SidebarSnap(collapsed: $collapsed, width: $width)';
}

/// Smart snapping for a sidebar dragged to [raw] logical pixels.
///
/// Below [sidebarCollapseThreshold] it becomes the icon rail and keeps
/// [previous] as its labelled width. Otherwise the width is clamped to the
/// allowed range and, when [magnetic], pulled onto the default or wide width
/// when within [sidebarSnapDistance] of either. Keyboard and assistive steps
/// are not magnetic, so a step can always move off an anchor.
SidebarSnap snapSidebarWidth(
  double raw, {
  required double previous,
  double maxWidth = sidebarMaxWidth,
  bool magnetic = true,
}) {
  if (raw < sidebarCollapseThreshold) {
    return SidebarSnap(collapsed: true, width: previous);
  }
  final width = raw.clamp(sidebarMinWidth, maxWidth);
  if (!magnetic) return SidebarSnap(collapsed: false, width: width);
  for (final anchor in const [sidebarDefaultWidth, sidebarWideWidth]) {
    if (anchor <= maxWidth && (width - anchor).abs() <= sidebarSnapDistance) {
      return SidebarSnap(collapsed: false, width: anchor);
    }
  }
  return SidebarSnap(collapsed: false, width: width);
}

/// The device's labelled sidebar width. Width is a property of the screen,
/// so unlike the sidebar behaviour it is not synchronised to the account.
class SidebarWidthPreference {
  const SidebarWidthPreference();

  static const _key = 'sidebar-width:device:v1';

  Future<double> read() async {
    try {
      final prefs = await SharedPreferences.getInstance();
      final value = prefs.getDouble(_key);
      if (value == null || !value.isFinite) return sidebarDefaultWidth;
      return value.clamp(sidebarMinWidth, sidebarMaxWidth);
    } on Object {
      return sidebarDefaultWidth;
    }
  }

  Future<void> write(double width) async {
    try {
      final prefs = await SharedPreferences.getInstance();
      await prefs.setDouble(
        _key,
        width.clamp(sidebarMinWidth, sidebarMaxWidth),
      );
    } on Object catch (error) {
      debugPrint('Could not store sidebar width: ${error.runtimeType}');
    }
  }
}
