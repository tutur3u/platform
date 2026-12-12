import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/data/models/calendar_recurrence.dart';
import 'package:mobile/data/models/google_calendar_color.dart';
import 'package:mobile/features/assistant/bridge/assistant_screen_context.dart';
import 'package:mobile/features/calendar/cubit/calendar_series_cubit.dart';
import 'package:mobile/features/calendar/utils/calendar_date_time.dart';
import 'package:mobile/features/calendar/utils/calendar_event_draft.dart';
import 'package:mobile/features/calendar/utils/calendar_recurrence_draft.dart';
import 'package:mobile/features/calendar/utils/event_colors.dart';
import 'package:mobile/features/calendar/widgets/event_date_time_row.dart';
import 'package:mobile/features/calendar/widgets/event_recurrence_rows.dart';
import 'package:mobile/features/calendar/widgets/google_calendar_color_picker.dart';
import 'package:mobile/l10n/l10n.dart';

/// Shows a bottom sheet (compact) or dialog (medium+) for creating or editing
/// a calendar event.
///
/// Returns the event data as a [Map] if saved, or `null` if dismissed.
///
/// [isCurrentScope] must return false once the workspace or account the form
/// was opened for is no longer current; the form then stops sharing screen
/// context with Mira and refuses to save.
Future<Map<String, dynamic>?> showEventFormSheet(
  BuildContext context, {
  required bool Function() isCurrentScope,
  CalendarEvent? event,
  DateTime? initialStartTime,
  String? timezone,
  GoogleCalendarColorOptions? providerColors,
  Future<GoogleCalendarColorOptions?>? providerColorsFuture,
  EventRecurrenceOptions? recurrence,
}) {
  return showAppSheet<Map<String, dynamic>>(
    context: context,
    builder: (context) => _EventFormContent(
      event: event,
      initialStartTime: initialStartTime,
      timezone: timezone,
      providerColors: providerColors,
      providerColorsFuture: providerColorsFuture,
      isCurrentScope: isCurrentScope,
      recurrence: recurrence,
    ),
  );
}

class _EventFormContent extends StatefulWidget {
  const _EventFormContent({
    required this.isCurrentScope,
    this.event,
    this.initialStartTime,
    this.timezone,
    this.providerColors,
    this.providerColorsFuture,
    this.recurrence,
  });

  final CalendarEvent? event;
  final DateTime? initialStartTime;
  final String? timezone;
  final GoogleCalendarColorOptions? providerColors;
  final Future<GoogleCalendarColorOptions?>? providerColorsFuture;
  final bool Function() isCurrentScope;
  final EventRecurrenceOptions? recurrence;

  @override
  State<_EventFormContent> createState() => _EventFormContentState();
}

class _EventFormContentState extends State<_EventFormContent> {
  late final TextEditingController _titleController;
  late final TextEditingController _locationController;
  late final TextEditingController _descriptionController;
  late DateTime _startDate;
  late TimeOfDay _startTime;
  late DateTime _endDate;
  late TimeOfDay _endTime;
  late bool _isAllDay;
  final _ranges = <bool, (DateTime, DateTime)>{};
  late String _color;
  DateTime? _originalStart;
  DateTime? _originalEnd;
  DateTime? _initialStartWall;
  DateTime? _initialEndWall;
  bool? _initialAllDay;
  String? _dateTimeError;
  GoogleCalendarColorChoice? _providerColor;
  GoogleCalendarColorChoice? _initialProviderColor;
  GoogleCalendarColorOptions? _providerColors;
  RecurrencePattern? _pattern;
  late String _ruleZone;
  bool _patternChanged = false;
  bool _busy = false;
  bool _titleTouched = false;
  CalendarSeriesFailure? _failure;

  bool get _canUseProviderColors =>
      widget.event?.provider == 'google' &&
      _providerColors?.writesEnabled == true &&
      _providerColors!.options.isNotEmpty;

  bool get _isEditing => widget.event != null;

  @override
  void initState() {
    super.initState();
    _providerColors = widget.providerColors;
    _pattern = widget.recurrence?.pattern;
    _ruleZone = widget.recurrence?.timeZone ?? '';
    _initialProviderColor = _storedProviderColor(_providerColors);
    unawaited(
      widget.providerColorsFuture?.then((colors) {
        if (!mounted || !widget.isCurrentScope()) return;
        setState(() {
          _providerColors = colors;
          _initialProviderColor = _storedProviderColor(colors);
        });
      }),
    );
    _originalStart = widget.event?.startAt;
    _originalEnd = widget.event?.endAt;
    final event = widget.event == null
        ? null
        : calendarProjectEvent(widget.event!, widget.timezone);

    _titleController = TextEditingController(text: event?.title ?? '');
    _locationController = TextEditingController(text: event?.place ?? '');
    _descriptionController = TextEditingController(
      text: event?.description ?? '',
    );

    if (event != null) {
      final start = event.startAt ?? calendarNow(widget.timezone);
      final end = event.endAt ?? start.add(const Duration(hours: 1));
      _startDate = start;
      _startTime = TimeOfDay.fromDateTime(start);
      _endDate = event.isAllDay
          ? calendarDate(end.year, end.month, end.day - 1)
          : end;
      _endTime = TimeOfDay.fromDateTime(end);
      _isAllDay = event.isAllDay;
      _initialAllDay = _isAllDay;
      _initialStartWall = start;
      _initialEndWall = end;
      _color = event.color ?? 'BLUE';
    } else {
      final initial =
          widget.initialStartTime ??
          _roundToQuarter(calendarNow(widget.timezone));
      _startDate = initial;
      _startTime = TimeOfDay.fromDateTime(initial);
      final end = initial.add(const Duration(hours: 1));
      _endDate = end;
      _endTime = TimeOfDay.fromDateTime(end);
      _isAllDay = false;
      _color = 'BLUE';
    }
  }

  GoogleCalendarColorChoice? _storedProviderColor(
    GoogleCalendarColorOptions? colors,
  ) {
    final metadata = widget.event?.schedulingMetadata?['google_color'];
    if (metadata is! Map || colors == null) return null;
    final kind = metadata['inherited'] == true
        ? 'inherit'
        : metadata['event_label_id'] is String
        ? 'label'
        : metadata['color_id'] is String
        ? 'event'
        : null;
    final id = kind == 'label'
        ? metadata['event_label_id']
        : kind == 'event'
        ? metadata['color_id']
        : null;
    for (final option in colors.options) {
      if (option.kind == kind && option.id == id) {
        return option.choice(colors.connectionId);
      }
    }
    return null;
  }

  DateTime _roundToQuarter(DateTime dt) {
    final minutes = (dt.minute / 15).ceil() * 15;
    return calendarDate(dt.year, dt.month, dt.day, dt.hour, minutes);
  }

  @override
  void dispose() {
    _titleController.dispose();
    _locationController.dispose();
    _descriptionController.dispose();
    super.dispose();
  }

  DateTime _combineDateAndTime(DateTime date, TimeOfDay time) {
    return calendarDate(
      date.year,
      date.month,
      date.day,
      time.hour,
      time.minute,
    );
  }

  bool _sameDisplayedMinute(DateTime? initial, DateTime selected) =>
      initial != null &&
      initial.year == selected.year &&
      initial.month == selected.month &&
      initial.day == selected.day &&
      initial.hour == selected.hour &&
      initial.minute == selected.minute;

  void _save() {
    if (!widget.isCurrentScope()) {
      setState(() => _dateTimeError = context.l10n.calendarEventUnavailable);
      return;
    }
    final title = _titleController.text.trim();
    if (title.isEmpty) {
      setState(() => _titleTouched = true);
      return;
    }

    final startAt = _isAllDay
        ? calendarDate(_startDate.year, _startDate.month, _startDate.day)
        : _combineDateAndTime(_startDate, _startTime);
    // The selected end date is inclusive; stored end midnight is exclusive.
    final endAt = _isAllDay
        ? calendarDate(_endDate.year, _endDate.month, _endDate.day + 1)
        : _combineDateAndTime(_endDate, _endTime);

    try {
      // An unchanged ambiguous fall-back wall time keeps its stored instant.
      final startKept =
          _initialAllDay == _isAllDay &&
          _sameDisplayedMinute(_initialStartWall, startAt) &&
          _originalStart != null;
      final endKept =
          _initialAllDay == _isAllDay &&
          _sameDisplayedMinute(_initialEndWall, endAt) &&
          _originalEnd != null;
      final start = startKept
          ? _originalStart!.toUtc()
          : calendarWallToUtc(startAt, widget.timezone);
      final end = endKept
          ? _originalEnd!.toUtc()
          : calendarWallToUtc(endAt, widget.timezone);
      if (!end.isAfter(start)) throw const FormatException('Invalid range');
      if (_providerColor != null) {
        final original = widget.event!;
        if (title != (original.title ?? '').trim() ||
            _locationController.text.trim() != (original.place ?? '') ||
            _descriptionController.text.trim() !=
                (original.description ?? '').trim() ||
            start != _originalStart?.toUtc() ||
            end != _originalEnd?.toUtc() ||
            _isAllDay != _initialAllDay ||
            _color != (original.color ?? 'BLUE')) {
          setState(
            () =>
                _dateTimeError = context.l10n.calendarProviderColorSeparateEdit,
          );
          return;
        }
        Navigator.of(
          context,
        ).pop(<String, dynamic>{'providerColor': _providerColor});
        return;
      }
      final result = <String, dynamic>{
        'title': title,
        'description': _descriptionController.text.trim(),
        'location': _locationController.text.trim(),
        'startAt': start,
        'endAt': end,
        'color': _color,
      };
      final recurrence = widget.recurrence;
      if (recurrence != null &&
          (_pattern != null || recurrence.scope != null)) {
        unawaited(
          _submitSeries(recurrence, result, timesKept: startKept && endKept),
        );
        return;
      }
      Navigator.of(context).pop(result);
    } on FormatException {
      setState(() => _dateTimeError = context.l10n.calendarInvalidLocalTime);
    }
  }

  /// Series bounds are local wall times in the rule zone; all-day bounds keep
  /// the dates shown in the form.
  DateTime _ruleWall(DateTime instant) =>
      calendarWallDate(instant, _isAllDay ? widget.timezone : _ruleZone);

  Future<void> _submitSeries(
    EventRecurrenceOptions recurrence,
    Map<String, dynamic> result, {
    required bool timesKept,
  }) async {
    final start = _ruleWall(result['startAt'] as DateTime);
    final pattern = _pattern;
    if (!recurrence.occurrenceOnly &&
        pattern != null &&
        !pattern.isValidFor(start)) {
      setState(() => _failure = CalendarSeriesFailure.invalid);
      return;
    }
    final sendsRule =
        !recurrence.occurrenceOnly &&
        pattern != null &&
        (recurrence.scope == null ||
            _patternChanged ||
            _ruleZone != recurrence.timeZone);
    setState(() {
      _busy = true;
      _failure = null;
    });
    final failure = await recurrence.onSubmit({
      ...result,
      'anchor': CalendarRecurrenceAnchor(
        startLocal: recurrenceLocalString(start),
        endLocal: recurrenceLocalString(_ruleWall(result['endAt'] as DateTime)),
        allDay: _isAllDay,
      ),
      'timesChanged': !timesKept,
      'rule': sendsRule ? pattern.toRule(_ruleZone) : null,
    });
    if (!mounted) return;
    if (failure == null) {
      // The series write already applied; callers must not write again.
      Navigator.of(context).pop(<String, dynamic>{'series': true});
      return;
    }
    setState(() {
      _busy = false;
      _failure = failure;
    });
  }

  void _followStart(DateTime previous, DateTime next) {
    final pattern = _pattern;
    if (pattern == null) return;
    final moved = pattern.followStart(previous, next);
    if (moved.toRule(_ruleZone) != pattern.toRule(_ruleZone)) {
      _pattern = moved;
      _patternChanged = true;
    }
  }

  void _toggleAllDay(bool value) {
    setState(() {
      _ranges[_isAllDay] = (
        _combineDateAndTime(_startDate, _startTime),
        _combineDateAndTime(_endDate, _endTime),
      );
      final day = calendarDate(
        _startDate.year,
        _startDate.month,
        _startDate.day,
      );
      final hour = day.add(Duration(hours: calendarNow(widget.timezone).hour));
      final (start, end) =
          _ranges[value] ??
          (value ? (day, day) : (hour, hour.add(const Duration(hours: 1))));
      _followStart(_startDate, start);
      _isAllDay = value;
      _startDate = start;
      _endDate = end;
      _startTime = TimeOfDay.fromDateTime(start);
      _endTime = TimeOfDay.fromDateTime(end);
      _dateTimeError = null;
    });
  }

  void _ensureEnd() {
    final end = calendarDraftEnd(
      _combineDateAndTime(_startDate, _startTime),
      _combineDateAndTime(_endDate, _endTime),
      allDay: _isAllDay,
    );
    _endDate = end;
    if (!_isAllDay) _endTime = TimeOfDay.fromDateTime(end);
    _dateTimeError = null;
  }

  Future<void> _pickDate(bool isStart) async {
    final initial = isStart ? _startDate : _endDate;
    final picked = await showAppDatePicker(
      context: context,
      initialDate: initial,
      firstDate: calendarDate(2020),
      lastDate: calendarDate(2100),
    );
    if (picked == null || !mounted) return;
    final date = calendarDate(picked.year, picked.month, picked.day);
    setState(() {
      if (isStart) {
        _followStart(_startDate, date);
        _startDate = date;
        if (_endDate.isBefore(date)) _endDate = date;
        _ensureEnd();
      } else {
        _endDate = date;
      }
    });
  }

  Future<void> _pickTime(bool isStart) async {
    final initial = isStart ? _startTime : _endTime;
    final picked = await showAppTimePicker(
      context: context,
      initialTime: initial,
    );
    if (picked == null || !mounted) return;
    setState(() {
      if (isStart) {
        _startTime = picked;
        _ensureEnd();
      } else {
        _endTime = picked;
      }
    });
  }

  // Lets Mira Live read this form when the user enabled Live while browsing.
  AssistantScreenContextEntry _assistantContext(AppLocalizations l10n) {
    String when(DateTime date, TimeOfDay time) => _isAllDay
        ? DateFormat('yyyy-MM-dd').format(date)
        : calendarWallIso8601(_combineDateAndTime(date, time), widget.timezone);
    return AssistantScreenContextEntry(
      entities: [
        if (widget.event case final event?)
          AssistantScreenEntity(type: 'calendar_event', id: event.id),
      ],
      formTitle: _isEditing ? 'edit_calendar_event' : 'new_calendar_event',
      fields: [
        AssistantFormFieldContext.text(
          key: 'title',
          label: l10n.calendarEventTitle,
          controller: _titleController,
        ),
        AssistantFormFieldContext.text(
          key: 'location',
          label: l10n.calendarEventLocation,
          controller: _locationController,
        ),
        AssistantFormFieldContext.text(
          key: 'description',
          label: l10n.calendarEventDescription,
          controller: _descriptionController,
        ),
        AssistantFormFieldContext(
          key: 'all_day',
          label: l10n.calendarEventAllDay,
          type: 'boolean',
          value: () => '$_isAllDay',
        ),
        AssistantFormFieldContext(
          key: 'start',
          label: l10n.calendarEventStartDate,
          type: 'datetime',
          value: () => when(_startDate, _startTime),
        ),
        AssistantFormFieldContext(
          key: 'end',
          label: l10n.calendarEventEndDate,
          type: 'datetime',
          value: () => when(_endDate, _endTime),
        ),
      ],
    );
  }

  @override
  Widget build(BuildContext context) => AssistantScreenContextScope(
    entry: _assistantContext(context.l10n),
    isCurrentScope: widget.isCurrentScope,
    child: _buildSheet(context),
  );

  Widget _buildSheet(BuildContext context) {
    final l10n = context.l10n;
    final colorScheme = Theme.of(context).colorScheme;
    final dateFormat = DateFormat.yMMMd(context.l10n.localeName);

    final recurrence = widget.recurrence;
    final failure = _failure;
    return AppSheetScaffold(
      title: recurrence?.scope != null
          ? l10n.calendarRecurrenceEdit
          : _isEditing
          ? l10n.calendarEditEvent
          : l10n.calendarNewEvent,
      actions: [
        AppButton.ghost(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.calendarEventCancel),
        ),
        if (failure == CalendarSeriesFailure.conflict)
          AppButton.secondary(
            onPressed: () =>
                Navigator.of(context).pop(<String, dynamic>{'reload': true}),
            child: Text(l10n.calendarRecurrenceReload),
          ),
        AppButton.primary(
          onPressed: _titleController.text.trim().isNotEmpty && !_busy
              ? _save
              : null,
          child: Text(
            _busy ? l10n.calendarRecurrenceSaving : l10n.calendarEventSave,
          ),
        ),
      ],
      child: Column(
        mainAxisSize: MainAxisSize.min,
        crossAxisAlignment: CrossAxisAlignment.stretch,
        children: [
          if (_dateTimeError != null)
            Text(_dateTimeError!, style: TextStyle(color: colorScheme.error)),
          if (failure != null)
            Text(
              recurrenceFailureMessage(l10n, failure),
              style: TextStyle(color: colorScheme.error),
            ),
          if (recurrence?.showFutureReset ?? false)
            Text(
              l10n.calendarRecurrenceFutureReset,
              style: TextStyle(color: colorScheme.onSurfaceVariant),
            ),
          const SizedBox(height: 16),

          // Title.
          Semantics(
            identifier: _isEditing ? null : 'mobile.calendar.event-create',
            child: AppTextField(
              controller: _titleController,
              textCapitalization: TextCapitalization.sentences,
              autofocus: !_isEditing,
              onChanged: (_) => setState(() => _titleTouched = true),
              onSubmitted: (_) => setState(() => _titleTouched = true),
              label: l10n.calendarEventTitle,
              placeholder: l10n.calendarEventTitleHint,
              errorText: _titleTouched && _titleController.text.trim().isEmpty
                  ? l10n.calendarEventTitleRequired
                  : null,
            ),
          ),
          const SizedBox(height: 12),

          AppTextField(
            controller: _locationController,
            textCapitalization: TextCapitalization.sentences,
            inputFormatters: [
              LengthLimitingTextInputFormatter(calendarLocationMaxLength),
            ],
            label: l10n.calendarEventLocation,
            placeholder: l10n.calendarEventLocationHint,
          ),
          const SizedBox(height: 12),

          // Description.
          AppTextField(
            controller: _descriptionController,
            maxLines: 3,
            textCapitalization: TextCapitalization.sentences,
            label: l10n.calendarEventDescription,
            placeholder: l10n.calendarEventDescriptionHint,
          ),
          const SizedBox(height: 12),

          // All-day toggle.
          AppToggleRow(
            title: Text(l10n.calendarEventAllDay),
            value: _isAllDay,
            onChanged: recurrence?.occurrenceOnly ?? false
                ? null
                : _toggleAllDay,
          ),

          // Start date/time.
          EventDateTimeRow(
            label: l10n.calendarEventStartDate,
            dateText: dateFormat.format(_startDate),
            timeText: _isAllDay ? null : _startTime.format(context),
            onDateTap: () => _pickDate(true),
            onTimeTap: _isAllDay ? null : () => _pickTime(true),
          ),
          const SizedBox(height: 8),

          // End date/time.
          EventDateTimeRow(
            label: l10n.calendarEventEndDate,
            dateText: dateFormat.format(_endDate),
            timeText: _isAllDay ? null : _endTime.format(context),
            onDateTap: () => _pickDate(false),
            onTimeTap: _isAllDay ? null : () => _pickTime(false),
          ),
          if (recurrence != null)
            EventRecurrenceRows(
              options: recurrence,
              pattern: _pattern,
              timeZone: _ruleZone,
              start: calendarDate(
                _startDate.year,
                _startDate.month,
                _startDate.day,
              ),
              onPattern: (pattern) => setState(() {
                _pattern = pattern;
                _patternChanged = true;
                _failure = null;
              }),
              onTimeZone: (zone) => setState(() {
                _ruleZone = zone;
                _failure = null;
              }),
            ),
          const SizedBox(height: 16),

          // Color picker.
          Text(
            l10n.calendarEventColor,
            style: Theme.of(context).textTheme.labelLarge,
          ),
          const SizedBox(height: 8),
          if (_canUseProviderColors)
            GoogleCalendarColorPicker(
              colors: _providerColors!,
              selected: _providerColor ?? _initialProviderColor,
              onChanged: (choice) => setState(() => _providerColor = choice),
            )
          else
            Wrap(
              spacing: 8,
              runSpacing: 8,
              children: EventColors.allColors.map((name) {
                final c = EventColors.fromString(name);
                final selected = _color == name;
                return GestureDetector(
                  onTap: () => setState(() => _color = name),
                  child: Container(
                    width: 32,
                    height: 32,
                    decoration: BoxDecoration(
                      color: c,
                      shape: BoxShape.circle,
                      border: selected
                          ? Border.all(color: colorScheme.onSurface, width: 2)
                          : null,
                    ),
                    child: selected
                        ? Icon(
                            LucideIcons.check,
                            size: 16,
                            color: colorScheme.surface,
                          )
                        : null,
                  ),
                );
              }).toList(),
            ),
        ],
      ),
    );
  }
}
