import 'dart:async';

import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/cache/offline_read_through.dart';
import 'package:mobile/data/models/app_notification.dart';
import 'package:mobile/data/repositories/notifications_repository.dart';
import 'package:mobile/features/notifications/cubit/notifications_cubit.dart';
import 'package:mobile/features/notifications/data/notification_read_cleanup.dart';
import 'package:mobile/features/notifications/push/delivered_inbox_notifications.dart';
import 'package:mocktail/mocktail.dart';

class _Repository extends Mock implements NotificationsRepository {}

/// The post-read refresh must not report a failure when the fresh read was
/// only invalidated by the write's own replay, or superseded by a newer
/// refresh. Both surfaced as "The inbox could not refresh" on device.
void main() {
  TestWidgetsFlutterBinding.ensureInitialized();
  const actor = '00000000-0000-4000-8000-000000000011';
  const channel = MethodChannel(DeliveredInboxNotifications.channelName);
  final messenger =
      TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
  AppNotification item(String id) => AppNotification(
    id: id,
    userId: actor,
    type: 'system',
    title: 'Synthetic notification $id',
    data: const {},
    createdAt: DateTime(2026, 11, 20),
  );
  final first = item('00000000-0000-4000-8000-000000000012');
  final second = item('00000000-0000-4000-8000-000000000013');
  late _Repository repository;
  late NotificationsCubit cubit;

  NotificationsPage page(List<AppNotification> items) => NotificationsPage(
    notifications: items,
    count: items.length,
    limit: 20,
    offset: 0,
  );

  void fetch(Future<NotificationsPage> Function() response) {
    when(
      () => repository.fetchNotifications(
        wsId: any(named: 'wsId'),
        unreadOnly: any(named: 'unreadOnly'),
        readOnly: any(named: 'readOnly'),
        limit: any(named: 'limit'),
        offset: any(named: 'offset'),
      ),
    ).thenAnswer((_) => response());
  }

  setUp(() async {
    messenger.setMockMethodCallHandler(channel, (call) async {
      return switch (call.method) {
        'bindSession' => true,
        'snapshot' => {'token': 'synthetic-snapshot', 'count': 1},
        'dismissSnapshot' => 1,
        'discardSnapshot' => true,
        _ => throw UnsupportedError(call.method),
      };
    });
    await DeliveredInboxNotifications.instance.bindSession(actor);
    repository = _Repository();
    when(
      () => repository.fetchUnreadCount(wsId: any(named: 'wsId')),
    ).thenAnswer((_) async => 0);
    when(
      () => repository.markRead(
        id: any(named: 'id'),
        read: any(named: 'read'),
      ),
    ).thenAnswer((_) async {});
    cubit = NotificationsCubit(
      notificationsRepository: repository,
      currentUserId: () => actor,
      initialState: NotificationsState(
        inbox: NotificationFeedState(
          status: NotificationFeedStatus.loaded,
          items: [first, second],
          totalCount: 2,
        ),
      ),
    );
  });

  tearDown(() async {
    await cubit.close();
    messenger.setMockMethodCallHandler(channel, null);
  });

  testWidgets('an invalidated post-read feed read retries once', (
    tester,
  ) async {
    await tester.runAsync(() async {
      await CacheStore.instance.init();
      var fetches = 0;
      fetch(() {
        fetches++;
        if (fetches == 1) return Future.error(CacheReadInvalidatedError());
        return Future.value(page([second]));
      });
      expect(await cubit.toggleRead(first), NotificationReadResult.accepted);
      expect(fetches, 2);
      expect(cubit.state.inbox.status, NotificationFeedStatus.loaded);
      expect(cubit.state.inbox.items, [second]);
    });
  });

  testWidgets('an invalidated post-read count read retries once', (
    tester,
  ) async {
    await tester.runAsync(() async {
      await CacheStore.instance.init();
      var counts = 0;
      when(
        () => repository.fetchUnreadCount(wsId: any(named: 'wsId')),
      ).thenAnswer((_) {
        counts++;
        if (counts == 1) return Future.error(CacheReadInvalidatedError());
        return Future.value(1);
      });
      fetch(() => Future.value(page([second])));
      expect(await cubit.toggleRead(first), NotificationReadResult.accepted);
      expect(counts, 2);
      expect(cubit.state.unreadCount, 1);
    });
  });

  testWidgets('twice-invalidated reads fail without a stuck feed', (
    tester,
  ) async {
    await tester.runAsync(() async {
      await CacheStore.instance.init();
      fetch(() => Future.error(CacheReadInvalidatedError()));
      expect(
        await cubit.toggleRead(first),
        NotificationReadResult.acceptedRefreshUnavailable,
      );
      expect(cubit.state.inbox.status, NotificationFeedStatus.error);
    });
  });

  testWidgets('a refresh superseded by a second read is not a failure', (
    tester,
  ) async {
    await tester.runAsync(() async {
      await CacheStore.instance.init();
      final held = Completer<NotificationsPage>();
      var fetches = 0;
      fetch(() => ++fetches == 1 ? held.future : Future.value(page([])));
      final firstRead = cubit.toggleRead(first);
      for (var i = 0; i < 200 && fetches == 0; i++) {
        await Future<void>.delayed(const Duration(milliseconds: 1));
      }
      expect(fetches, 1);
      final secondRead = cubit.toggleRead(second);
      await Future<void>.delayed(const Duration(milliseconds: 5));
      held.complete(page([second]));
      expect(await firstRead, NotificationReadResult.accepted);
      expect(await secondRead, NotificationReadResult.accepted);
      expect(cubit.state.inbox.items, isEmpty);
      expect(cubit.state.inbox.status, NotificationFeedStatus.loaded);
    });
  });
}
