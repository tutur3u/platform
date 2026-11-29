import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/time_tracking/session.dart';
import 'package:mobile/features/settings/cubit/calendar_settings_cubit.dart';
import 'package:mobile/features/time_tracker/cubit/time_tracker_cubit.dart';
import 'package:mobile/features/time_tracker/cubit/time_tracker_state.dart';
import 'package:mobile/features/time_tracker/view/time_tracker_page.dart';
import 'package:mobile/features/time_tracker/widgets/category_sheet.dart';
import 'package:mobile/features/time_tracker/widgets/running_session_info_card.dart';
import 'package:mobile/features/time_tracker/widgets/timer_advanced_section.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';
import '../../../helpers/screen_overlay_harness.dart';

class _Timer extends MockCubit<TimeTrackerState> implements TimeTrackerCubit {}

class _CalendarSettings extends MockCubit<CalendarSettingsState>
    implements CalendarSettingsCubit {}

void main() {
  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      'Timer retries cold load and starts a session (${locale.languageCode})',
      (tester) async {
        final timer = _Timer();
        final calendar = _CalendarSettings();
        final updates = StreamController<TimeTrackerState>.broadcast();
        addTearDown(updates.close);
        whenListen(
          timer,
          updates.stream,
          initialState: const TimeTrackerState(
            status: TimeTrackerStatus.loading,
          ),
        );
        whenListen(
          calendar,
          const Stream<CalendarSettingsState>.empty(),
          initialState: const CalendarSettingsState(),
        );
        when(
          () => calendar.loadWorkspacePreference(any()),
        ).thenAnswer((_) async {});
        var loads = 0;
        when(
          () => timer.loadData(
            any(),
            any(),
            firstDayOfWeek: any(named: 'firstDayOfWeek'),
          ),
        ).thenAnswer((_) async {
          if (++loads == 2) {
            updates.add(
              const TimeTrackerState(status: TimeTrackerStatus.loaded),
            );
          }
        });

        await pumpScreenInShell(
          tester,
          initialLocation: Routes.timer,
          locale: locale,
          wrapProviders: (child) => BlocProvider<CalendarSettingsCubit>.value(
            value: calendar,
            child: child,
          ),
          routes: [
            GoRoute(
              path: Routes.timer,
              builder: (_, _) =>
                  routedTestPage(TimeTrackerPage(cubitFactory: (_) => timer)),
            ),
          ],
        );

        final l10n = screenL10n(tester);
        expect(find.byType(AppLoadingIndicator), findsOneWidget);
        expectSingleTopNavbarAndDockBack(tester);
        updates.add(
          TimeTrackerState(
            status: TimeTrackerStatus.error,
            error: l10n.commonSomethingWentWrong,
          ),
        );
        await pumpScreenFrames(tester);
        expect(find.text(l10n.commonSomethingWentWrong), findsOneWidget);
        await tester.tap(find.text(l10n.commonRetry));
        await pumpScreenFrames(tester);
        expect(loads, 2);
        expect(find.text(l10n.commonRetry), findsNothing);

        final fields = find.byType(AppTextField);
        expect(
          tester.widget<AppTextField>(fields).placeholder,
          l10n.inputPlaceholderTimeTitle,
        );
        expect(find.text(l10n.timerNoCategory), findsOneWidget);
        await tapVisibleScreenControl(tester, find.text(l10n.timerCategory));
        final categories = find.byType(CategorySheet);
        expect(categories, findsOneWidget);
        await tapVisibleScreenControl(
          tester,
          find.descendant(
            of: categories,
            matching: find.text(l10n.timerNoCategory),
          ),
        );
        expect(categories, findsNothing);
        verify(() => timer.selectCategory(null)).called(1);

        await tapVisibleScreenControl(tester, find.text(l10n.timerAdvanced));
        final advanced = find.byType(TimerAdvancedSection);
        final description = find.descendant(of: advanced, matching: fields);
        expect(
          tester.widget<AppTextField>(description).placeholder,
          l10n.timerSessionDescription,
        );
        final task = find.text(l10n.timerTaskIdPlaceholder);
        expect(task, findsOneWidget);
        await expectPhoneScreenMatrix(tester);
        await expectReachableAboveFloatingDock(
          tester,
          task,
          scrollable: find
              .descendant(
                of: find.byType(AppPageListView),
                matching: find.byType(Scrollable),
              )
              .first,
        );

        final pendingStart = Completer<void>();
        when(() => timer.startSession(screenTestWorkspace.id)).thenAnswer((
          _,
        ) async {
          await pendingStart.future;
          updates.add(
            const TimeTrackerState(
              status: TimeTrackerStatus.loaded,
              runningSession: TimeTrackingSession(
                id: 'session-1',
                title: 'Focus block',
              ),
            ),
          );
        });
        await tapScreenShellAction(
          tester,
          id: 'timer-session-toggle',
          label: l10n.timerStart,
        );
        verify(() => timer.startSession(screenTestWorkspace.id)).called(1);
        pendingStart.complete();
        await pumpScreenFrames(tester);
        expect(find.byType(RunningSessionInfoCard), findsOneWidget);
        expect(find.text('Focus block'), findsOneWidget);
        expect(find.byTooltip(l10n.timerPause), findsOneWidget);
        expect(fields, findsNothing);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }
}
