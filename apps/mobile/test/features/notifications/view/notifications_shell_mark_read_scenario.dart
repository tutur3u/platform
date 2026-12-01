import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/cache/cache_context.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/app_notification.dart' as model;
import 'package:mobile/data/repositories/notifications_repository.dart';
import 'package:mobile/features/notifications/cubit/notifications_cubit.dart';
import 'package:mobile/features/notifications/push/delivered_inbox_notifications.dart';
import 'package:mobile/features/notifications/view/notifications_page.dart';
import 'package:mobile/features/notifications/widgets/notifications_inbox.dart';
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

/// Exercises swipe mark-read, Undo, and top-bar mark-all-read in its own
/// isolate so process-wide CacheStore writes never leak across test zones.
void runNotificationsShellMarkReadScenario(Locale locale) {
  useFakeSidebarPreferences();
  setUpAll(initScreenTestSupabase);

  const deliveredChannel = MethodChannel(
    DeliveredInboxNotifications.channelName,
  );

  tearDown(() async {
    debugCacheUserIdOverride = null;
    await DeliveredInboxNotifications.instance.bindSession(null);
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(deliveredChannel, null);
  });

  testWidgets(
    '${locale.languageCode} notifications marks single item read with undo '
    'and marks all read from shell action',
    (tester) async {
      debugCacheUserIdOverride = () => screenTestUser.id;
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
          .setMockMethodCallHandler(deliveredChannel, (call) async {
            return switch (call.method) {
              'bindSession' => true,
              'snapshot' => {'token': 'synthetic-token', 'count': 1},
              'dismissSnapshot' => 1,
              'discardSnapshot' => true,
              _ => null,
            };
          });
      await DeliveredInboxNotifications.instance.bindSession(screenTestUser.id);

      final now = DateTime(2030, 4, 3, 12);
      final repo = _FakeNotificationsRepository();
      var items = <model.AppNotification>[
        model.AppNotification(
          id: 'notif-1',
          userId: screenTestUser.id,
          type: 'system',
          title: 'Sprint handoff ready',
          description: 'Review the release notes before launch',
          data: const {},
          createdAt: now.subtract(const Duration(minutes: 5)),
        ),
        model.AppNotification(
          id: 'notif-2',
          userId: screenTestUser.id,
          type: 'system',
          title: 'Design feedback posted',
          description: 'Two new comments on the mobile spec',
          data: const {},
          createdAt: now.subtract(const Duration(minutes: 20)),
        ),
      ];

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
        final filtered = items.where((item) {
          if (unreadOnly) return item.isUnread;
          if (readOnly) return !item.isUnread;
          return true;
        }).toList();
        return _page(filtered);
      });
      when(
        () => repo.fetchUnreadCount(wsId: any(named: 'wsId')),
      ).thenAnswer((_) async => items.where((item) => item.isUnread).length);

      final readCalls = <({String id, bool read})>[];
      when(
        () => repo.markRead(
          id: any(named: 'id'),
          read: any(named: 'read'),
        ),
      ).thenAnswer((call) async {
        final id = call.namedArguments[#id] as String;
        final read = call.namedArguments[#read] as bool;
        readCalls.add((id: id, read: read));
        items = [
          for (final item in items)
            if (item.id == id)
              item.copyWith(readAt: read ? now : null)
            else
              item,
        ];
      });

      var markAllCalls = 0;
      when(() => repo.markAllRead(wsId: any(named: 'wsId'))).thenAnswer((
        _,
      ) async {
        markAllCalls++;
        items = [for (final item in items) item.copyWith(readAt: now)];
      });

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
      final firstRow = find.byKey(const ValueKey('notification-notif-1'));
      await pumpUntilFound(tester, firstRow);
      final cubit = tester
          .element(find.byType(NotificationsInbox))
          .read<NotificationsCubit>();

      expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);
      expect(find.text(l10n.notificationsGroupToday), findsOneWidget);
      expect(
        find.text('${l10n.appTitle}: Sprint handoff ready'),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('notification-unread-dot')),
        findsNWidgets(2),
      );

      await tester.drag(firstRow, const Offset(220, 0));
      await pumpUntilCondition(
        tester,
        () => readCalls.isNotEmpty && cubit.state.pendingIds.isEmpty,
      );
      expect(readCalls, [(id: 'notif-1', read: true)]);
      expect(find.text(l10n.notificationsMarkedRead), findsOneWidget);
      expect(find.text(l10n.notificationsUndo), findsOneWidget);

      await tester.tap(find.text(l10n.notificationsUndo));
      await pumpUntilCondition(
        tester,
        () => readCalls.length == 2 && cubit.state.pendingIds.isEmpty,
      );
      await pumpUntilFound(
        tester,
        find.text('${l10n.appTitle}: Sprint handoff ready'),
      );
      expect(readCalls, [
        (id: 'notif-1', read: true),
        (id: 'notif-1', read: false),
      ]);

      await tapScreenShellAction(
        tester,
        id: 'notifications-mark-all-read',
        label: l10n.notificationsMarkAllRead,
      );
      await pumpUntilCondition(
        tester,
        () => markAllCalls == 1 && !cubit.state.isArchivingAll,
      );
      await pumpUntilFound(tester, find.text(l10n.notificationsAllCaughtUp));

      expect(markAllCalls, 1);
      expect(find.text(l10n.notificationsAllCaughtUp), findsOneWidget);
      expect(
        find.byKey(
          const ValueKey('shell-action-button-notifications-mark-all-read'),
        ),
        findsNothing,
      );
      await tester.drainShadToastTimers();
      expectNoLayoutOrFrameworkErrors(tester);
    },
  );
}
