import 'package:flutter/widgets.dart';
import 'package:intl/intl.dart';
import 'package:mobile/l10n/l10n.dart';

/// Short relative age ("Just now", "5m ago", "2h ago", "3d ago"), or a short
/// month-day date after a week.
String formatAppRelativeTime(
  BuildContext context,
  DateTime timestamp, {
  DateTime? now,
}) {
  final difference = (now ?? DateTime.now()).difference(timestamp);
  if (difference.inSeconds < 45) {
    return context.l10n.notificationsJustNow;
  }
  if (difference.inMinutes < 60) {
    return context.l10n.notificationsMinutesAgo(difference.inMinutes);
  }
  if (difference.inHours < 24) {
    return context.l10n.notificationsHoursAgo(difference.inHours);
  }
  if (difference.inDays < 7) {
    return context.l10n.notificationsDaysAgo(difference.inDays);
  }
  return DateFormat.MMMd(
    Localizations.localeOf(context).toLanguageTag(),
  ).format(timestamp.toLocal());
}
