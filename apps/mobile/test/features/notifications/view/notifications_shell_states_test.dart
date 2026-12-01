import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/app_notification.dart' as model;
import 'package:mobile/data/repositories/notifications_repository.dart';
import 'package:mobile/features/notifications/view/notifications_page.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/fake_sidebar_preferences.dart';
import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _FakeNotificationsRepository extends Mock
    implements NotificationsRepository {}

model.NotificationsPage _page(List<model.AppNotification> items) =>
    model.NotificationsPage(
      notifications: items,
      count: items.length,
      limit: 20,
      offset: 0,
    );

void main() {
  useFakeSidebarPreferences();
  setUpAll(initScreenTestSupabase);

  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      '${locale.languageCode} notifications covers error, retry, empty '
      'states, populated list, and shell chrome rules',
      (tester) async {
        final now = DateTime(2030, 4, 3, 12);
        final repo = _FakeNotificationsRepository();
        var unreadLoads = 0;

        when(
          () => repo.fetchNotifications(
            wsId: any(named: 'wsId'),
            unreadOnly: any(named: 'unreadOnly'),
            readOnly: any(named: 'readOnly'),
            limit: any(named: 'limit'),
            offset: any(named: 'offset'),
          ),
        ).thenAnswer((call) async {
          final unreadOnly = call.namedArguments[#unreadOnly] as bool;
          final readOnly = call.namedArguments[#readOnly] as bool;
          if (unreadOnly && ++unreadLoads == 1) {
            throw Exception('Synthetic inbox error');
          }
          if (unreadOnly || readOnly) return _page(const []);
          return _page([
            for (var index = 1; index <= 8; index++)
              model.AppNotification(
                id: 'notif-$index',
                userId: screenTestUser.id,
                type: 'system',
                title: 'Sprint handoff $index',
                description: 'Review release notes item $index',
                data: const {},
                createdAt: now.subtract(Duration(minutes: index * 5)),
              ),
          ]);
        });
        when(
          () => repo.fetchUnreadCount(wsId: any(named: 'wsId')),
        ).thenAnswer((_) async => 0);

        await pumpScreenInShell(
          tester,
          initialLocation: Routes.notifications,
          locale: locale,
          notificationsPageBuilder: (_) =>
              routedTestPage(NotificationsPage(repository: repo, now: now)),
          routes: [
            GoRoute(
              path: Routes.notifications,
              builder: (_, _) => const SizedBox.shrink(),
            ),
          ],
        );

        final l10n = screenL10n(tester);
        expect(l10n.localeName, locale.languageCode);

        final retry = find.text(l10n.commonRetry);
        await pumpUntilFound(tester, retry);
        expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);
        expect(find.text(l10n.notificationsLoadErrorTitle), findsOneWidget);
        expect(find.text(l10n.notificationsLoadErrorMessage), findsOneWidget);
        expect(
          find.byKey(
            const ValueKey('shell-action-button-notifications-mark-all-read'),
          ),
          findsNothing,
        );

        await tester.tap(retry);
        await pumpUntilFound(tester, find.text(l10n.notificationsAllCaughtUp));
        expect(unreadLoads, 2);
        expect(find.text(l10n.notificationsAllCaughtUp), findsOneWidget);
        expect(find.text(l10n.notificationsLoadErrorTitle), findsNothing);

        await tester.tap(
          find.byKey(const ValueKey('notifications-filter-archive')),
        );
        await pumpUntilFound(
          tester,
          find.text(l10n.notificationsReadEmptyTitle),
        );
        expect(find.text(l10n.notificationsReadEmptyTitle), findsOneWidget);

        await tester.tap(
          find.byKey(const ValueKey('notifications-filter-all')),
        );
        await pumpUntilFound(
          tester,
          find.byKey(const ValueKey('notification-notif-1')),
        );
        expect(find.text(l10n.notificationsGroupToday), findsOneWidget);
        expect(find.text('${l10n.appTitle}: Sprint handoff 1'), findsOneWidget);
        expect(find.text('Review release notes item 1'), findsOneWidget);
        expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);
        await expectReachableAboveFloatingDock(
          tester,
          find.byKey(const ValueKey('notification-notif-8')),
        );
        expectNoLayoutOrFrameworkErrors(tester);
      },
    );
  }
}
