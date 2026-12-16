import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/features/guest/guest_app.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/offline_preference.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shared_preferences_platform_interface/in_memory_shared_preferences_async.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_async_platform_interface.dart';

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  setUp(() {
    final previous = SharedPreferencesAsyncPlatform.instance;
    SharedPreferencesAsyncPlatform.instance =
        InMemorySharedPreferencesAsync.empty();
    addTearDown(() => SharedPreferencesAsyncPlatform.instance = previous);
  });

  test(
    'only explicit account selection survives as network admission',
    () async {
      expect(await LaunchMode.read(), LaunchMode.choose);
      await LaunchMode.account.save();
      expect(await LaunchMode.read(), LaunchMode.account);
      await LaunchMode.guest.save();
      expect(await LaunchMode.read(), LaunchMode.guest);
      SharedPreferencesAsyncPlatform.instance = null;
      expect(await LaunchMode.read(), LaunchMode.choose);
      await expectLater(LaunchMode.account.save(), throwsA(anything));
    },
  );

  test(
    'a saved account bypasses guest storage and restores transport',
    () async {
      await LaunchMode.account.save();
      final previous = HttpOverrides.current;
      await awaitAccountLaunch(
        open: () async => fail('unexpected guest read'),
        hasSession: () async => null,
      );
      expect(HttpOverrides.current, same(previous));
    },
  );

  test('a stored sign-in opens the account app without asking', () async {
    final previous = HttpOverrides.current;
    await awaitAccountLaunch(
      open: () async => fail('unexpected guest read'),
      hasSession: () async => true,
    );
    expect(HttpOverrides.current, same(previous));
    expect(await LaunchMode.read(), LaunchMode.account);
  });

  test('HTTP and both TCP constructors fail before connecting', () async {
    final barrier = LaunchBarrier()..block();
    addTearDown(barrier.restore);
    final denied = throwsA(
      isA<SocketException>().having((e) => e.message, 'reason', 'Offline mode'),
    );
    expect(HttpClient.new, denied);
    await expectLater(Socket.connect(InternetAddress.loopbackIPv4, 1), denied);
    await expectLater(
      Socket.startConnect(InternetAddress.loopbackIPv4, 1),
      denied,
    );
  });

  testWidgets('guest entry checks native recovery on every try', (
    tester,
  ) async {
    var checks = 0;
    var writes = 0;
    var opens = 0;
    final store = await GuestStore.inMemory();
    try {
      await tester.pumpWidget(
        GuestApp(
          transfersIdle: () async {
            checks++;
            if (checks == 2) throw StateError('inspection failed');
            return checks == 3;
          },
          onAccount: () => fail('account startup'),
          save: (_) async {
            writes++;
          },
          open: () async {
            opens++;
            return store;
          },
        ),
      );
      await tester.pumpAndSettle();
      expect(find.textContaining('Finish or cancel model'), findsOneWidget);
      expect((checks, opens, writes), (1, 0, 0));
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect(find.textContaining('Could not open or save'), findsOneWidget);
      expect((checks, opens, writes), (2, 0, 0));
      await tester.tap(find.text('Retry'));
      await tester.pumpAndSettle();
      expect((checks, opens, writes), (3, 1, 0));
      expect(find.text('Offline mode'), findsOneWidget);
      expect(find.text('Tasks'), findsOneWidget);
    } finally {
      // Drain the store's pending futures while the widget test still pumps.
      await tester.pumpWidget(const SizedBox.shrink());
      await store.close();
    }
  });

  testWidgets('without a sign-in, cold launch opens offline mode directly', (
    tester,
  ) async {
    // runApp's warm-up frame needs the test clock's frame timeline started.
    await tester.pumpWidget(const SizedBox.shrink());
    final previous = HttpOverrides.current;
    final cleanup = LaunchBarrier();
    addTearDown(cleanup.restore);
    var admitted = false;
    final launch = awaitAccountLaunch(
      open: GuestStore.inMemory,
      hasSession: () async => false,
    ).then((_) => admitted = true);
    await tester.pumpAndSettle();
    expect(find.text('Offline mode'), findsOneWidget);
    expect(find.text('Use without an account'), findsNothing);
    expect(admitted, isFalse);
    expect(HttpClient.new, throwsA(isA<SocketException>()));
    expect(await LaunchMode.read(), LaunchMode.choose);
    await tester.tap(find.byKey(const ValueKey('guest-sign-in')));
    await tester.pump();
    await tester.pump();
    await launch;
    await tester.pumpWidget(const SizedBox.shrink());
    expect(admitted, isTrue);
    expect(await LaunchMode.read(), LaunchMode.account);
    expect(HttpOverrides.current, same(previous));
    expect(find.byType(GuestApp), findsNothing);
  });

  testWidgets(
    'schedule offline from an account, cold start in Vietnamese, then resume',
    (tester) async {
      final cleanup = LaunchBarrier();
      addTearDown(cleanup.restore);
      await LaunchMode.account.save();
      await tester.pumpWidget(
        MaterialApp(
          localizationsDelegates: AppLocalizations.localizationsDelegates,
          supportedLocales: AppLocalizations.supportedLocales,
          home: Scaffold(
            body: Builder(
              builder: (context) => TextButton(
                onPressed: () => scheduleOfflineLaunch(context),
                child: const Text('Settings'),
              ),
            ),
          ),
        ),
      );
      await tester.tap(find.text('Settings'));
      await tester.pumpAndSettle();
      expect(await LaunchMode.read(), LaunchMode.account);
      await tester.tap(find.text('Use offline next launch'));
      await tester.pumpAndSettle();
      expect(await LaunchMode.read(), LaunchMode.guest);
      expect(find.textContaining('still online'), findsOneWidget);
      await tester.pumpWidget(const SizedBox.shrink());
      tester.platformDispatcher.localesTestValue = const [Locale('vi')];
      addTearDown(tester.platformDispatcher.clearLocalesTestValue);
      var admitted = false;
      final launch = awaitAccountLaunch(
        open: GuestStore.inMemory,
        hasSession: () async => true,
      ).then((_) => admitted = true);
      await tester.pumpAndSettle();
      expect(find.text('Chế độ ngoại tuyến'), findsOneWidget);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.paused);
      tester.binding.handleAppLifecycleStateChanged(AppLifecycleState.resumed);
      await tester.pumpAndSettle();
      expect(admitted, isFalse);
      expect(HttpClient.new, throwsA(isA<SocketException>()));
      await tester.tap(find.text('Đăng nhập'));
      await tester.pump();
      await tester.pump();
      await launch;
      await tester.pumpWidget(const SizedBox.shrink());
      expect(admitted, isTrue);
      expect(await LaunchMode.read(), LaunchMode.account);
    },
  );

  testWidgets(
    'saved guest opens directly and cannot reconnect on save failure',
    (tester) async {
      var admitted = false;
      final store = await GuestStore.inMemory();
      await tester.pumpWidget(
        GuestApp(
          open: () async => store,
          save: (_) async => throw StateError('disk unavailable'),
          onAccount: () => admitted = true,
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('Offline mode'), findsOneWidget);
      await tester.tap(find.text('Sign in'));
      await tester.pumpAndSettle();
      expect(admitted, isFalse);
      expect(find.textContaining('Could not open or save'), findsOneWidget);
    },
  );
}
