import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/data/models/app_notification.dart' as model;
import 'package:mobile/data/repositories/notifications_repository.dart';
import 'package:mobile/features/notifications/view/notifications_page.dart';
import 'package:mocktail/mocktail.dart';

import '../../../helpers/fake_sidebar_preferences.dart';
import '../../shell/view/appearance_root_tabs_render_test.dart'
    show pumpShellRender, settleShell;

class _Repository extends Mock implements NotificationsRepository {}

model.NotificationsPage _result([
  List<model.AppNotification> items = const [],
]) => model.NotificationsPage(
  notifications: items,
  count: items.length,
  limit: 20,
  offset: 0,
);

void main() {
  useFakeSidebarPreferences();
  setUpAll(() async {
    TestWidgetsFlutterBinding.ensureInitialized();
    await CacheStore.instance.init();
  });

  for (final (language, retry, error, caughtUp, today, settings) in [
    (
      'en',
      'Retry',
      "Couldn't load notifications",
      "You're all caught up",
      'Today',
      'Notification settings',
    ),
    (
      'vi',
      'Thử lại',
      'Không thể tải thông báo',
      'Bạn đã xem hết thông báo',
      'Hôm nay',
      'Cài đặt thông báo',
    ),
  ]) {
    testWidgets(
      '$language Inbox recovers, shows new items and opens settings',
      (tester) async {
        const shellBack = MethodChannel('mobile/shell_back');
        final messenger = tester.binding.defaultBinaryMessenger
          ..setMockMethodCallHandler(shellBack, (_) async => null);
        addTearDown(() => messenger.setMockMethodCallHandler(shellBack, null));

        final initial = Completer<model.NotificationsPage>();
        final repository = _Repository();
        final unreadRequests = <bool>[];
        final now = DateTime(2030, 4, 3, 12);
        when(
          () => repository.fetchNotifications(
            wsId: any(named: 'wsId'),
            unreadOnly: any(named: 'unreadOnly'),
            readOnly: any(named: 'readOnly'),
            limit: any(named: 'limit'),
            offset: any(named: 'offset'),
          ),
        ).thenAnswer((call) async {
          final unread = call.namedArguments[#unreadOnly] as bool;
          unreadRequests.add(unread);
          if (unread) return await initial.future;
          return _result([
            model.AppNotification(
              id: 'workspace-update',
              userId: 'synthetic-user',
              type: 'system',
              title: 'Workspace update',
              data: const {},
              createdAt: now,
            ),
          ]);
        });
        when(
          () => repository.fetchUnreadCount(wsId: any(named: 'wsId')),
        ).thenAnswer((_) async => 0);

        final router = await pumpShellRender(
          tester,
          location: Routes.notifications,
          size: const Size(390, 844),
          appearance: const AppearanceSettings(),
          themeMode: .light,
          locale: Locale(language),
          extraLocations: const [Routes.settingsReminders],
          notificationsPageBuilder: (_) =>
              NotificationsPage(repository: repository, now: now),
        );
        final inbox = find.byType(NotificationsPage);
        final skeleton = find.descendant(
          of: inbox,
          matching: find.byType(AppSkeletonRows),
        );
        expect(unreadRequests, [true]);
        expect(skeleton, findsOneWidget);
        expect(find.text(caughtUp), findsNothing);

        initial.completeError(Exception('synthetic feed failure'));
        await settleShell(tester);
        expect(find.text(error), findsOneWidget);
        expect(find.textContaining('synthetic feed failure'), findsNothing);
        expect(skeleton, findsNothing);
        when(
          () => repository.fetchNotifications(
            wsId: any(named: 'wsId'),
            unreadOnly: true,
            readOnly: any(named: 'readOnly'),
            limit: any(named: 'limit'),
            offset: any(named: 'offset'),
          ),
        ).thenAnswer((_) async {
          unreadRequests.add(true);
          return _result();
        });

        await tester.tap(find.text(retry));
        await settleShell(tester);
        expect(unreadRequests, [true, true]);
        expect(find.text(caughtUp), findsOneWidget);
        expect(find.text(error), findsNothing);

        await tester.tap(
          find.byKey(const ValueKey('notifications-filter-all')),
        );
        await settleShell(tester);
        expect(unreadRequests, [true, true, false]);
        expect(find.text(caughtUp), findsNothing);
        expect(find.text(today), findsOneWidget);
        expect(
          find.textContaining('Workspace update').hitTestable(),
          findsOneWidget,
        );

        expect(find.byTooltip(settings), findsOneWidget);
        await tester.tap(
          find.byKey(
            const ValueKey('shell-action-button-notifications-settings'),
          ),
        );
        await settleShell(tester);
        expect(
          router.routerDelegate.currentConfiguration.last.matchedLocation,
          Routes.settingsReminders,
        );
        expect(tester.takeException(), isNull);
      },
    );
  }
}
