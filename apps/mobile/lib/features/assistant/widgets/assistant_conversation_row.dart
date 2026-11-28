import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/l10n/l10n.dart';

enum AssistantConversationPeriod { today, thisWeek, earlier }

/// The history group of a conversation last active at [activity], relative
/// to [now] and the locale's first day of the week.
AssistantConversationPeriod assistantConversationPeriodOf(
  DateTime? activity, {
  required DateTime now,
  required int firstDayOfWeekIndex,
}) {
  final today = DateUtils.dateOnly(now.toLocal());
  final daysSinceStart = (today.weekday % 7 - firstDayOfWeekIndex) % 7;
  final week = DateTime(today.year, today.month, today.day - daysSinceStart);
  final date = activity?.toLocal();
  if (DateUtils.isSameDay(date, today)) {
    return AssistantConversationPeriod.today;
  }
  if (date != null && !date.isBefore(week) && date.isBefore(today)) {
    return AssistantConversationPeriod.thisWeek;
  }
  return AssistantConversationPeriod.earlier;
}

class AssistantConversationRow extends StatelessWidget {
  const AssistantConversationRow({
    required this.chat,
    required this.selected,
    required this.period,
    required this.onTap,
    this.compact = false,
    this.now,
    super.key,
  });

  final AssistantChatRecord chat;
  final bool selected;
  final AssistantConversationPeriod period;
  final VoidCallback onTap;

  /// Dense single-line presentation for the home recent-chats preview.
  final bool compact;

  /// Optional clock for relative time formatting; tests pin it.
  final DateTime? now;

  String _normalize(String text) => text.trim().replaceAll(RegExp(r'\s+'), ' ');

  String _formatPeriodActivity(BuildContext context, DateTime date) {
    final material = MaterialLocalizations.of(context);
    return switch (period) {
      AssistantConversationPeriod.today => material.formatTimeOfDay(
        TimeOfDay.fromDateTime(date),
        alwaysUse24HourFormat: MediaQuery.alwaysUse24HourFormatOf(context),
      ),
      AssistantConversationPeriod.thisWeek => DateFormat.EEEE(
        context.l10n.localeName,
      ).format(date),
      AssistantConversationPeriod.earlier => material.formatShortDate(date),
    };
  }

  @override
  Widget build(BuildContext context) {
    final tokens = AppTokens.of(context);
    final colors = tokens.colorScheme;
    final type = tokens.typography;
    final l10n = context.l10n;
    final activity = chat.activityDate?.toLocal();
    final muted = colors.mutedForeground;
    final ink = selected ? tokens.selectionTone.ink : colors.foreground;
    final rawTitle = _normalize(chat.title ?? '');
    final displayTitle = rawTitle.isEmpty
        ? l10n.assistantUntitledChat
        : rawTitle;
    final rawPreview = _normalize(chat.preview ?? '');
    final showPreview =
        !compact &&
        rawPreview.isNotEmpty &&
        rawPreview.toLowerCase() != displayTitle.toLowerCase();
    final activityLabel = activity == null
        ? null
        : compact
        ? formatAppRelativeTime(context, activity, now: now)
        : _formatPeriodActivity(context, activity);
    final timeStyle = type.caption.copyWith(
      color: muted,
      fontWeight: FontWeight.w400,
      fontFeatures: const [FontFeature.tabularFigures()],
    );

    return Semantics(
      button: true,
      selected: selected,
      child: Material(
        color: selected ? tokens.selectionTone.fill : Colors.transparent,
        child: InkWell(
          onTap: onTap,
          child: ConstrainedBox(
            constraints: BoxConstraints(
              minHeight: compact
                  ? AppLayout.rowCompactMinHeight
                  : AppLayout.rowMinHeight,
            ),
            child: Padding(
              padding: const EdgeInsets.symmetric(
                horizontal: AppLayout.rowHorizontalPadding,
                vertical: AppSpacing.sm,
              ),
              child: Row(
                children: [
                  if (compact)
                    Icon(
                      LucideIcons.messageSquare,
                      size: 18,
                      color: selected ? tokens.selectionTone.ink : muted,
                    )
                  else
                    const AppIconTile(
                      icon: LucideIcons.sparkles,
                      tone: AppTone.info,
                    ),
                  const SizedBox(width: AppLayout.rowLeadingGap),
                  Expanded(
                    child: Column(
                      mainAxisSize: MainAxisSize.min,
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Row(
                          children: [
                            Expanded(
                              child: Text(
                                displayTitle,
                                style:
                                    (compact
                                            ? type.bodySm.copyWith(
                                                fontWeight: FontWeight.w500,
                                              )
                                            : type.ui)
                                        .copyWith(color: ink),
                                maxLines: 1,
                                overflow: TextOverflow.ellipsis,
                              ),
                            ),
                            if (activityLabel != null) ...[
                              const SizedBox(width: AppSpacing.sm),
                              Text(activityLabel, style: timeStyle),
                            ],
                          ],
                        ),
                        if (showPreview) ...[
                          const SizedBox(height: AppSpacing.xxs),
                          Text(
                            rawPreview,
                            style: type.bodySm.copyWith(color: muted),
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ],
                      ],
                    ),
                  ),
                ],
              ),
            ),
          ),
        ),
      ),
    );
  }
}
