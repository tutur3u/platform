import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/calendar_event.dart';
import 'package:mobile/data/models/calendar_event_guest.dart';
import 'package:mobile/data/repositories/calendar_guests_repository.dart';
import 'package:mobile/features/calendar/cubit/calendar_series_cubit.dart';
import 'package:mobile/features/calendar/utils/calendar_date_time.dart';
import 'package:mobile/features/calendar/utils/calendar_recurrence_draft.dart';
import 'package:mobile/features/calendar/widgets/calendar_description_body.dart';
import 'package:mobile/features/calendar/widgets/event_detail_sheet.dart';
import 'package:mobile/features/calendar/widgets/event_form_sheet.dart';
import 'package:mobile/features/calendar/widgets/event_guests_panel.dart';
import 'package:mobile/features/calendar/widgets/event_recurrence_rows.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/screen_overlay_harness.dart';

class _Guests extends Mock implements CalendarGuestsRepository {}

void main() {
  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      'event creation validates and saves a series (${locale.languageCode})',
      (tester) async {
        final l10n = lookupAppLocalizations(locale);
        final start = calendarDate(2026, 11, 23, 9);
        final pending = Completer<CalendarSeriesFailure?>();
        final drafts = <Map<String, dynamic>>[];
        Map<String, dynamic>? result;

        await openScreenOverlay(
          tester,
          path: Routes.calendar,
          locale: locale,
          open: (context) async {
            result = await showEventFormSheet(
              context,
              initialStartTime: start,
              timezone: 'UTC',
              isCurrentScope: () => true,
              recurrence: EventRecurrenceOptions(
                timeZone: 'UTC',
                pattern: RecurrencePattern.initial(start),
                onSubmit: (draft) async {
                  drafts.add(draft);
                  if (drafts.length == 1) return await pending.future;
                  return null;
                },
              ),
            );
          },
        );

        final sheet = find.byType(AppSheetScaffold);
        final close = find.byKey(const ValueKey('app-sheet-close'));
        await expectPhoneViewportMatrix(
          tester,
          checkViewport: () {
            expectSingleTopNavbarAndDockBack(tester);
            expect(sheet, findsOneWidget);
            expectOverlayControlInViewport(tester, close);
          },
        );

        final fields = find.descendant(
          of: sheet,
          matching: find.byType(AppTextField),
        );
        expect(
          tester
              .widgetList<AppTextField>(fields)
              .map((field) => field.placeholder),
          [
            l10n.calendarEventTitleHint,
            l10n.calendarEventLocationHint,
            l10n.calendarEventDescriptionHint,
          ],
        );

        final saveText = find.text(l10n.calendarEventSave);
        final save = find.ancestor(
          of: saveText,
          matching: find.byType(AppButton),
        );
        await tester.ensureVisible(save);
        await pumpScreenFrames(tester);
        expect(tester.widget<AppButton>(save).onPressed, isNull);
        expect(drafts, isEmpty);

        final title = find.descendant(
          of: fields.first,
          matching: find.byType(EditableText),
        );
        final titleRequired = find.text(l10n.calendarEventTitleRequired);
        expect(titleRequired, findsNothing);
        await tester.ensureVisible(title);
        await tester.showKeyboard(title);
        await tester.testTextInput.receiveAction(TextInputAction.done);
        await pumpScreenFrames(tester);
        expect(titleRequired, findsOneWidget);
        await tester.enterText(title, '   ');
        await pumpScreenFrames(tester);
        expect(titleRequired, findsOneWidget);
        expect(tester.widget<AppButton>(save).onPressed, isNull);
        await tester.enterText(title, 'Planning session');
        tester.testTextInput.hide();
        await pumpScreenFrames(tester);
        expect(titleRequired, findsNothing);
        await tapVisibleScreenControl(tester, saveText);
        expect(drafts, hasLength(1));
        expect(find.text(l10n.calendarRecurrenceSaving), findsOneWidget);
        final busySave = find.ancestor(
          of: find.text(l10n.calendarRecurrenceSaving),
          matching: find.byType(AppButton),
        );
        expect(tester.widget<AppButton>(busySave).onPressed, isNull);

        pending.complete(CalendarSeriesFailure.invalid);
        await pumpScreenFrames(tester);
        expect(find.text(l10n.calendarRecurrenceInvalid), findsOneWidget);
        expect(
          tester.widget<EditableText>(title).controller.text,
          'Planning session',
        );
        await tapVisibleScreenControl(tester, saveText);
        expect(drafts, hasLength(2));
        expect(drafts.last['title'], 'Planning session');
        expect(result, {'series': true});
        expect(sheet, findsNothing);
        expectSingleTopNavbarAndDockBack(tester);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );

    testWidgets(
      'event detail retries guests and opens edit (${locale.languageCode})',
      (tester) async {
        final l10n = lookupAppLocalizations(locale);
        const event = CalendarEvent(
          id: 'calendar-fixture',
          title: 'Planning session',
          isAllDayOverride: true,
        );
        final repository = _Guests();
        final guestLoad = Completer<List<CalendarEventGuest>>();
        var guestReads = 0;
        when(
          () => repository.listGuests(screenTestWorkspace.id, event.id),
        ).thenAnswer((_) async {
          if (++guestReads == 1) return await guestLoad.future;
          return const [];
        });
        String? action;
        await openScreenOverlay(
          tester,
          path: Routes.calendar,
          locale: locale,
          open: (context) async {
            action = await showEventDetailSheet(
              context,
              event: event,
              guests: EventGuestsPanel(
                event: event,
                workspaceId: screenTestWorkspace.id,
                scopeIsCurrent: () => true,
                repositoryFactory: () => repository,
              ),
            );
          },
        );

        final detail = find.byType(EventDetailContent);
        final edit = find.byTooltip(l10n.calendarEditEvent);
        await expectPhoneViewportMatrix(
          tester,
          checkViewport: () {
            expect(detail, findsOneWidget);
            expectOverlayControlInViewport(tester, edit);
          },
        );

        expect(find.text(l10n.calendarAllDay), findsWidgets);
        expect(find.byType(CalendarDescriptionBody), findsNothing);
        expect(
          find.descendant(of: detail, matching: find.byType(EditableText)),
          findsNothing,
        );
        expect(
          find.descendant(of: detail, matching: find.byType(AppButton)),
          findsNothing,
        );
        await tapVisibleScreenControl(tester, find.text(l10n.calendarGuests));
        expect(find.byType(LinearProgressIndicator), findsOneWidget);
        guestLoad.completeError(Exception('Guest list unavailable'));
        await pumpScreenFrames(tester);
        expect(find.text(l10n.calendarGuestFailed), findsOneWidget);
        await tapVisibleScreenControl(tester, find.text(l10n.commonRetry));
        expect(find.text(l10n.calendarGuestEmpty), findsOneWidget);
        expect(guestReads, 2);
        await tapVisibleScreenControl(tester, edit);
        expect(action, 'edit');
        expect(detail, findsNothing);
        expectSingleTopNavbarAndDockBack(tester);
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }
}
