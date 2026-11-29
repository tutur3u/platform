import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_key.dart';
import 'package:mobile/core/cache/cache_policy.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/cached_resource_record.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/calendar_repository.dart';
import 'package:mobile/features/calendar/cubit/calendar_cubit.dart';
import 'package:mobile/features/calendar/view/calendar_page.dart';
import 'package:mobile/features/calendar/widgets/agenda_view.dart';
import 'package:mobile/features/calendar/widgets/calendar_day_panel.dart';
import 'package:mobile/features/calendar/widgets/calendar_minute_clock.dart';
import 'package:mobile/features/calendar/widgets/multi_day_schedule_view.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/settings/cubit/timezone_settings_cubit.dart';
import 'package:mobile/features/shell/view/persistent_shell_dock.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/widgets/nova_loading_indicator.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/empty_calendar_series_repository.dart';
import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _MockTimezoneCubit extends MockCubit<TimezoneSettingsState>
    implements TimezoneSettingsCubit {}

class _NullCacheStore extends Mock implements CacheStore {
  @override
  Future<CacheReadResult<T>> read<T>({
    required CacheKey key,
    required CacheJsonDecoder<T> decode,
  }) async => CacheReadResult<T>(state: CacheEntryState.missing);

  @override
  Future<void> write({
    required CacheKey key,
    required CachePolicy policy,
    required Object? payload,
    String? etag,
    List<String> tags = const [],
    int? expectedRevision,
    void Function()? checkScope,
    bool requirePublication = false,
  }) async {
    checkScope?.call();
  }
}

class _FakeCalendarRepository extends CalendarRepository {
  _FakeCalendarRepository({this.initialGate, this.events = const []});

  final Completer<List<CalendarEvent>>? initialGate;
  List<CalendarEvent> events;
  int calls = 0;

  @override
  Future<List<CalendarEvent>> getEvents(
    String wsId, {
    DateTime? start,
    DateTime? end,
  }) {
    calls++;
    if (calls == 1 && initialGate != null) return initialGate!.future;
    return Future.value(events);
  }
}

CalendarEvent _todayEvent(
  String id,
  String title, {
  required String wsId,
  int dayOffset = 0,
  int startHour = 10,
  bool allDay = false,
}) {
  final now = DateTime.now().toUtc();
  final day = DateTime.utc(now.year, now.month, now.day + dayOffset);
  return CalendarEvent(
    id: id,
    title: title,
    description: 'Notes for $title',
    startAt: allDay ? day : day.add(Duration(hours: startHour)),
    endAt: allDay
        ? day.add(const Duration(days: 1))
        : day.add(Duration(hours: startHour + 1)),
    wsId: wsId,
  );
}

void main() {
  setUpAll(initScreenTestSupabase);

  var scopeCounter = 0;

  Future<ScreenShellHandle> pumpCalendar(
    WidgetTester tester, {
    required _FakeCalendarRepository repository,
    Locale locale = const Locale('en'),
    Size surfaceSize = standardPhoneSize,
    double textScale = 1.0,
  }) async {
    CalendarCubit.clearCache();
    final wsId = 'ws-calendar-${++scopeCounter}';
    final workspace = Workspace(id: wsId, name: 'Calendar Studio');
    final calSettings = CalendarSettingsCubit();
    final timezone = _MockTimezoneCubit();
    whenListen(
      timezone,
      const Stream<TimezoneSettingsState>.empty(),
      initialState: const TimezoneSettingsState(
        loading: false,
        resolved: true,
        device: 'UTC',
      ),
    );
    addTearDown(() async {
      await calSettings.close();
      await timezone.close();
      repository.dispose();
    });

    return await pumpScreenInShell(
      tester,
      initialLocation: Routes.calendar,
      locale: locale,
      surfaceSize: surfaceSize,
      textScale: textScale,
      workspaceState: WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: workspace,
        workspaces: [workspace],
      ),
      wrapProviders: (child) => MultiBlocProvider(
        providers: [
          BlocProvider<CalendarSettingsCubit>.value(value: calSettings),
          BlocProvider<TimezoneSettingsCubit>.value(value: timezone),
        ],
        child: child,
      ),
      routes: [
        GoRoute(
          path: Routes.calendar,
          builder: (_, _) => routedTestPage(
            CalendarPage(
              repositoryFactory: () => repository,
              seriesRepositoryFactory: EmptyCalendarSeriesRepository.new,
              cacheStore: _NullCacheStore(),
            ),
          ),
        ),
      ],
    );
  }

  testWidgets('covers loading, error with retry recovery, empty and data', (
    tester,
  ) async {
    final gate = Completer<List<CalendarEvent>>();
    final repo = _FakeCalendarRepository(
      initialGate: gate,
      events: [_todayEvent('ev-1', 'Design Review', wsId: 'ws-calendar-1')],
    );

    await pumpCalendar(tester, repository: repo);
    expectSingleTopNavbarAndDockBack(tester);
    expect(find.byType(NovaLoadingIndicator), findsOneWidget);

    gate.completeError(Exception('Calendar sync failed'));
    await pumpScreenFrames(tester);

    final l10n = screenL10n(tester);
    expect(find.textContaining('Calendar sync failed'), findsWidgets);
    expect(find.text(l10n.commonRetry), findsOneWidget);

    await tester.tap(find.text(l10n.commonRetry));
    await pumpScreenFrames(tester);

    final cubit = tester
        .element(find.byType(CalendarMinuteClock))
        .read<CalendarCubit>();
    await cubit.setViewMode(CalendarViewMode.agenda);
    await pumpScreenFrames(tester);

    expect(find.byType(AgendaView), findsOneWidget);
    expect(find.text('Design Review'), findsOneWidget);

    // Drain error toast timer before teardown.
    await tester.pump(const Duration(seconds: 6));
    await tester.pump(const Duration(milliseconds: 50));
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('switches Day and Agenda, opens event detail and dock back', (
    tester,
  ) async {
    final repo = _FakeCalendarRepository(
      events: [
        _todayEvent('ev-allday', 'Release Day', wsId: 'ws', allDay: true),
        _todayEvent('ev-timed', 'Architecture Sync', wsId: 'ws', startHour: 11),
      ],
    );

    final handle = await pumpCalendar(tester, repository: repo);
    final l10n = screenL10n(tester);
    expectSingleTopNavbarAndDockBack(tester);

    // Primary action 1: switch to Day view via top-bar view selector.
    handle.chromeActions.state
        .resolveForLocation(Routes.calendar)
        .singleWhere((action) => action.id == 'calendar-view-selector')
        .onPressed!();
    await pumpScreenFrames(tester);
    await tester.tap(find.text(l10n.calendarDayView).last);
    await pumpScreenFrames(tester);

    final cubit = tester
        .element(find.byType(CalendarMinuteClock))
        .read<CalendarCubit>();
    expect(cubit.state.viewMode, CalendarViewMode.day);
    expect(find.byType(CalendarDayPanel), findsOneWidget);
    expect(find.byType(MultiDayScheduleView), findsOneWidget);
    expect(
      find.bySemanticsIdentifier('mobile.calendar.view.day'),
      findsOneWidget,
    );

    // Primary action 2: switch to Agenda via floating dock tab.
    await tester.tap(
      find.descendant(
        of: find.byType(PersistentShellDock),
        matching: find.text(l10n.calendarAgendaView),
      ),
    );
    await pumpScreenFrames(tester);
    expect(cubit.state.viewMode, CalendarViewMode.agenda);
    expect(find.byType(AgendaView), findsOneWidget);
    expect(find.text('Architecture Sync'), findsOneWidget);

    // Primary action 3: tap event to open event detail sheet.
    await tester.tap(find.text('Architecture Sync'));
    await pumpScreenFrames(tester);
    final detail = find.bySemanticsIdentifier('mobile.calendar.event-detail');
    expect(detail, findsOneWidget);
    expect(tester.getSemantics(detail).label, 'Architecture Sync');

    await tester.binding.handlePopRoute();
    await pumpScreenFrames(tester);

    // Dock back exits Calendar to the root destination.
    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, isNot(Routes.calendar));
    expect(handle.currentPath, anyOf(Routes.apps, Routes.home));
    expectNoLayoutOrFrameworkErrors(tester);
  });

  testWidgets('localizes Agenda empty and Day controls in en and vi', (
    tester,
  ) async {
    final labelsByLocale = <String, (String, String)>{};
    for (final locale in const [Locale('en'), Locale('vi')]) {
      final repo = _FakeCalendarRepository();
      final handle = await pumpCalendar(
        tester,
        repository: repo,
        locale: locale,
      );
      final l10n = screenL10n(tester);
      final cubit = tester
          .element(find.byType(CalendarMinuteClock))
          .read<CalendarCubit>();
      await cubit.setViewMode(CalendarViewMode.agenda);
      await pumpScreenFrames(tester);

      expect(find.text(l10n.calendarAgendaEmpty), findsOneWidget);
      expect(
        find.descendant(
          of: find.byType(PersistentShellDock),
          matching: find.text(l10n.calendarAgendaView),
        ),
        findsOneWidget,
      );
      labelsByLocale[locale.languageCode] = (
        l10n.calendarAgendaEmpty,
        l10n.calendarAgendaView,
      );
      expectNoLayoutOrFrameworkErrors(tester);
      await handle.dispose(tester);
    }

    expect(labelsByLocale['en']!.$1, isNot(labelsByLocale['vi']!.$1));
    expect(labelsByLocale['en']!.$2, isNot(labelsByLocale['vi']!.$2));
  });

  for (final scale in const [1.0, 2.0]) {
    testWidgets(
      'Day and Agenda render without overflow at 320x568 with ${scale}x text',
      (tester) async {
        final repo = _FakeCalendarRepository(
          events: [
            _todayEvent(
              'ev-all',
              'Company Quarterly Summit Planning',
              wsId: 'ws',
              allDay: true,
            ),
            _todayEvent(
              'ev-timed',
              'Mobile Shell Layout Verification',
              wsId: 'ws',
            ),
          ],
        );

        await pumpCalendar(
          tester,
          repository: repo,
          surfaceSize: compactPhoneSize,
          textScale: scale,
        );
        final cubit = tester
            .element(find.byType(CalendarMinuteClock))
            .read<CalendarCubit>();

        await cubit.setViewMode(CalendarViewMode.day);
        await pumpScreenFrames(tester);
        expectSingleTopNavbarAndDockBack(tester);
        expect(find.byType(CalendarDayPanel), findsOneWidget);
        expect(find.byType(MultiDayScheduleView), findsOneWidget);

        await cubit.setViewMode(CalendarViewMode.agenda);
        await pumpScreenFrames(tester);
        expect(find.byType(AgendaView), findsOneWidget);
        expect(find.text('Mobile Shell Layout Verification'), findsOneWidget);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }

  testWidgets('Agenda bottom event clears floating dock and opens detail', (
    tester,
  ) async {
    final events = List.generate(
      14,
      (index) => _todayEvent(
        'agenda-$index',
        'Agenda Session ${index + 1}',
        wsId: 'ws',
        dayOffset: index ~/ 2,
        startHour: 9 + (index % 2) * 3,
      ),
    );
    final repo = _FakeCalendarRepository(events: events);

    await pumpCalendar(tester, repository: repo, surfaceSize: compactPhoneSize);
    final cubit = tester
        .element(find.byType(CalendarMinuteClock))
        .read<CalendarCubit>();
    await cubit.setViewMode(CalendarViewMode.agenda);
    await pumpScreenFrames(tester);

    final lastEvent = find.text('Agenda Session 14');
    await expectReachableAboveFloatingDock(
      tester,
      lastEvent,
      scrollable: find.descendant(
        of: find.byType(AgendaView),
        matching: find.byType(Scrollable),
      ),
    );

    await tester.tap(lastEvent);
    await pumpScreenFrames(tester);
    expect(
      find.bySemanticsIdentifier('mobile.calendar.event-detail'),
      findsOneWidget,
    );
    expectNoLayoutOrFrameworkErrors(tester);
  });
}
