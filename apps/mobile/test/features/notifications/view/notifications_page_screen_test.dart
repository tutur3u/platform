import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/app_notification.dart' as model;
import 'package:mobile/data/repositories/notifications_repository.dart';
import 'package:mobile/features/notifications/view/notifications_page.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/mobile_screen_test_harness.dart';
import '../../../helpers/pump_app.dart';

class _Repository extends Mock implements NotificationsRepository {}

void main() {
  setUpAll(initScreenTestSupabase);

  testWidgets('Inbox retries, filters, and opens settings in the shell', (
    tester,
  ) async {
    final firstPage = Completer<model.NotificationsPage>();
    final repo = _Repository();
    final unreadRequests = <bool>[];
    final now = DateTime(2030, 4, 3, 12);
    when(
      () => repo.fetchNotifications(
        wsId: any(named: 'wsId'),
        unreadOnly: any(named: 'unreadOnly'),
        readOnly: any(named: 'readOnly'),
        limit: any(named: 'limit'),
        offset: any(named: 'offset'),
      ),
    ).thenAnswer((call) async {
      final unread = call.namedArguments[#unreadOnly] as bool;
      unreadRequests.add(unread);
      if (unreadRequests.length == 1) return await firstPage.future;
      final items = [
        if (!unread)
          for (var index = 1; index <= 12; index++)
            model.AppNotification(
              id: 'inbox-$index',
              userId: screenTestUser.id,
              type: 'system',
              title: 'Workspace update $index',
              data: const {},
              createdAt: now.subtract(Duration(minutes: index)),
            ),
      ];
      return model.NotificationsPage(
        notifications: items,
        count: items.length,
        limit: 20,
        offset: 0,
      );
    });
    when(
      () => repo.fetchUnreadCount(wsId: any(named: 'wsId')),
    ).thenAnswer((_) async => 0);

    final handle = await pumpScreenInShell(
      tester,
      initialLocation: Routes.notifications,
      locale: const Locale('vi'),
      notificationsPageBuilder: (_) =>
          routedTestPage(NotificationsPage(repository: repo, now: now)),
      routes: [
        GoRoute(
          path: Routes.notifications,
          builder: (_, _) => const SizedBox(),
        ),
        GoRoute(
          path: Routes.settingsReminders,
          builder: (_, _) => const SizedBox(),
        ),
      ],
    );
    final l10n = screenL10n(tester);
    expect(l10n.localeName, 'vi');
    final loading = find.byKey(const ValueKey('notifications-skeleton'));
    final empty = find.text(l10n.notificationsAllCaughtUp);
    final retry = find.text(l10n.commonRetry);
    expect(loading, findsOneWidget);
    expect(empty, findsNothing);

    firstPage.completeError(Exception('Synthetic feed failure'));
    await pumpUntilFound(tester, retry);
    expect(find.text(l10n.notificationsLoadErrorTitle), findsOneWidget);
    expect(loading, findsNothing);
    await tester.tap(retry);
    await pumpUntilFound(tester, empty);
    expect(empty, findsOneWidget);
    expect(retry, findsNothing);

    await tester.tap(find.byKey(const ValueKey('notifications-filter-all')));
    final first = find.byKey(const ValueKey('notification-inbox-1'));
    await pumpUntilFound(tester, first);
    expect(
      find.descendant(
        of: first,
        matching: find.textContaining('Workspace update 1'),
      ),
      findsOneWidget,
    );
    expect(unreadRequests, [true, true, false]);
    expect(empty, findsNothing);
    expect(find.byType(EditableText), findsNothing);
    await expectPhoneScreenMatrix(tester, expectDockBack: false);
    await expectReachableAboveFloatingDock(
      tester,
      find.byKey(const ValueKey('notification-inbox-12')),
    );

    await tapScreenShellAction(
      tester,
      id: 'notifications-settings',
      label: l10n.notificationsSettings,
    );
    expect(handle.currentPath, Routes.settingsReminders);
    expectSingleTopNavbarAndDockBack(tester);
    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.currentPath, Routes.notifications);
    expectNoLayoutOrFrameworkErrors(tester);
  });
}
