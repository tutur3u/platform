import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/features/calendar/utils/calendar_time_format.dart';
import 'package:mobile/l10n/l10n.dart';

/// One row per loaded occurrence, including past events and multi-day spans.
/// Events have already been projected into the calendar's display zone.
class CalendarSearchResults extends StatefulWidget {
  const CalendarSearchResults({
    required this.events,
    required this.query,
    required this.onOpen,
    super.key,
  });

  final List<CalendarEvent> events;
  final String query;
  final ValueChanged<CalendarEvent> onOpen;

  @override
  State<CalendarSearchResults> createState() => _CalendarSearchResultsState();
}

class _CalendarSearchResultsState extends State<CalendarSearchResults> {
  bool? _allDay;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final query = widget.query.trim().toLowerCase();
    final results = widget.events.where((event) {
      if (event.startAt == null) return false;
      if (_allDay != null && event.isAllDay != _allDay) return false;
      return query.isEmpty ||
          [event.title, event.place, event.description].whereType<String>().any(
            (value) => value.toLowerCase().contains(query),
          );
    }).toList()..sort((a, b) => a.startAt!.compareTo(b.startAt!));
    final date = DateFormat.yMMMd(l10n.localeName);
    final time = calendarTimeFormat(context);
    return AppPageListView.builder(
      keyboardDismissBehavior: ScrollViewKeyboardDismissBehavior.onDrag,
      physics: const AlwaysScrollableScrollPhysics(),
      itemCount: results.isEmpty ? 2 : results.length + 1,
      itemBuilder: (context, index) {
        if (index == 0) {
          return Wrap(
            spacing: AppSpacing.sm,
            children: [
              for (final (value, label) in [
                (null, l10n.commonAll),
                (true, l10n.calendarAllDay),
                (false, l10n.calendarTimedEvents),
              ])
                AppChip(
                  label: Text(label),
                  selected: value == _allDay,
                  onSelected: (_) => setState(() => _allDay = value),
                ),
            ],
          );
        }
        if (results.isEmpty) {
          return AppStateMessage.inline(
            icon: LucideIcons.search,
            title: l10n.commonNoSearchResults,
          );
        }
        final event = results[index - 1];
        final start = event.startAt!;
        final when = event.isAllDay ? l10n.calendarAllDay : time.format(start);
        return AppListTile(
          key: ValueKey(event.id),
          title: Text(
            event.title ?? l10n.calendarEventTitle,
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          subtitle: Text(
            [
              date.format(start),
              when,
              if (event.place case final place? when place.isNotEmpty) place,
            ].join(' · '),
            maxLines: 2,
            overflow: TextOverflow.ellipsis,
          ),
          onTap: () => widget.onOpen(event),
        );
      },
    );
  }
}
