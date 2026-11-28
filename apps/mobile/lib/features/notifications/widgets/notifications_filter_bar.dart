import 'package:flutter/material.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/components/app_control_target.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/notifications/cubit/notifications_cubit.dart';
import 'package:mobile/l10n/l10n.dart';

/// Mutually exclusive Unread / All / Read feed filters. Unread, the default,
/// leads and carries the current unread count.
///
/// A compact segmented track: the visible track is [trackHeight] tall while
/// each segment keeps the full minimum tap target.
class NotificationsFilterBar extends StatelessWidget {
  const NotificationsFilterBar({
    required this.selected,
    required this.unreadCount,
    required this.onSelected,
    super.key,
  });

  final NotificationsTab selected;
  final int unreadCount;
  final ValueChanged<NotificationsTab> onSelected;

  static const List<NotificationsTab> order = [
    NotificationsTab.inbox,
    NotificationsTab.all,
    NotificationsTab.archive,
  ];

  /// Height of the visible track.
  static const double trackHeight = 36;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    String label(NotificationsTab tab) => switch (tab) {
      NotificationsTab.all => l10n.notificationsFilterAll,
      NotificationsTab.inbox =>
        unreadCount > 0
            ? '${l10n.notificationsFilterUnread} $unreadCount'
            : l10n.notificationsFilterUnread,
      NotificationsTab.archive => l10n.notificationsFilterRead,
    };
    return LayoutBuilder(
      builder: (context, constraints) {
        final insets = AppPageInsets.of(context, width: constraints.maxWidth);
        return Padding(
          padding: EdgeInsets.fromLTRB(
            insets.left,
            AppSpacing.xxs,
            insets.right,
            AppSpacing.xxs,
          ),
          child: Stack(
            alignment: Alignment.center,
            children: [
              Positioned.fill(
                child: Center(
                  child: Container(
                    height: trackHeight,
                    decoration: BoxDecoration(
                      color: c.muted.withValues(alpha: 0.8),
                      borderRadius: BorderRadius.circular(
                        tokens.shapes.segment,
                      ),
                    ),
                  ),
                ),
              ),
              Padding(
                padding: const EdgeInsets.symmetric(horizontal: 3),
                child: Row(
                  children: [
                    for (final tab in order)
                      Expanded(
                        child: _FilterSegment(
                          key: ValueKey('notifications-filter-${tab.name}'),
                          label: label(tab),
                          selected: tab == selected,
                          onTap: () => onSelected(tab),
                        ),
                      ),
                  ],
                ),
              ),
            ],
          ),
        );
      },
    );
  }
}

class _FilterSegment extends StatelessWidget {
  const _FilterSegment({
    required this.label,
    required this.selected,
    required this.onTap,
    super.key,
  });

  static const double _faceHeight = NotificationsFilterBar.trackHeight - 6;

  final String label;
  final bool selected;
  final VoidCallback onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    final radius = AppShapes.inset(tokens.shapes.segment, 3);
    final outline = tokens.depth.outlined || MediaQuery.highContrastOf(context);
    return Semantics(
      selected: selected,
      inMutuallyExclusiveGroup: true,
      button: true,
      child: AppControlTarget(
        onTap: onTap,
        radius: radius,
        child: Container(
          height: _faceHeight,
          alignment: Alignment.center,
          padding: const EdgeInsets.symmetric(horizontal: AppSpacing.sm),
          decoration: selected
              ? BoxDecoration(
                  color: c.background,
                  borderRadius: BorderRadius.circular(radius),
                  border: outline ? Border.all(color: c.border) : null,
                  boxShadow: tokens.depth.selection,
                )
              : null,
          child: Text(
            label,
            maxLines: 1,
            overflow: TextOverflow.ellipsis,
            style: tokens.typography.uiCompact.copyWith(
              color: selected ? c.foreground : c.mutedForeground,
              fontWeight: selected ? FontWeight.w600 : FontWeight.w500,
              fontFeatures: const [FontFeature.tabularFigures()],
            ),
          ),
        ),
      ),
    );
  }
}
