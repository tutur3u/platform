import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:crypto/crypto.dart';
import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:mobile/core/cache/offline_replay_guard.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/features/desktop_update/desktop_installer.dart';
import 'package:mobile/features/desktop_update/desktop_release.dart';
import 'package:mobile/features/desktop_update/desktop_update_controller.dart';
import 'package:mobile/features/desktop_update/desktop_update_gate.dart';
import 'package:mobile/features/desktop_update/desktop_update_repository.dart';
import 'package:mobile/features/desktop_update/desktop_update_settings.dart';

import '../../helpers/pump_app.dart';
import 'desktop_update_test.dart' show fixture;

class _Installer implements DesktopInstaller {
  bool trusted = true;
  bool cancel = false;
  void Function()? beforeHandoff;
  final attempts = <String>[];

  @override
  Future<bool> supportsInstall(
    DesktopRelease release,
    DesktopUpdateRepository repository,
  ) async => trusted;

  @override
  Future<void> install(
    DesktopRelease release,
    DesktopUpdateRepository repository, {
    required void Function() checkHandoff,
  }) async {
    beforeHandoff?.call();
    checkHandoff();
    attempts.add(release.tag);
    if (cancel) throw const FileSystemException('Cancelled');
  }
}

void main() {
  late Directory directory;
  late _Installer installer;
  late OfflineReplayGuard replay;
  late bool pending;
  late String tag;
  late List<int> bytes;
  late List<int> expected;
  late bool online;
  late int checks;
  late int downloads;
  late List<DesktopUpdateController> controllers;
  Completer<void>? metadata;
  Completer<void>? requested;

  setUp(() async {
    directory = await Directory.systemTemp.createTemp('desktop-update-');
    tag = 'desktop-v2.0.0';
    installer = _Installer();
    pending = false;
    replay = OfflineReplayGuard(hasPendingWrites: () => pending);
    controllers = [];
    bytes = [1, 2, 3];
    expected = [1, 2, 3];
    online = true;
    checks = downloads = 0;
    metadata = requested = null;
  });

  tearDown(() async {
    for (final controller in controllers) {
      controller.dispose();
    }
    await directory.delete(recursive: true);
  });

  DesktopUpdateController launch({
    String platform = 'windows',
    String version = '1.0.0',
    String? legacy,
    bool Function()? takeInstallFailure,
    bool startup = true,
  }) {
    final repository = DesktopUpdateRepository(
      directory: directory,
      client: MockClient((request) async {
        if (request.url.host == 'api.github.com') {
          checks++;
          requested?.complete();
          await metadata?.future;
          final data = fixture(tag: tag);
          for (final asset in data['assets'] as List<Map<String, dynamic>>) {
            asset['digest'] = 'sha256:${sha256.convert(expected)}';
          }
          return http.Response(jsonEncode([data]), 200);
        }
        downloads++;
        return http.Response.bytes(bytes, 200);
      }),
    );
    final controller = DesktopUpdateController(
      repository: repository,
      installer: installer,
      replayGuard: replay,
      platform: platform,
      run: '1',
      version: version,
      online: () async => online,
      startup: startup,
      legacyPending: legacy,
      takeInstallFailure: takeInstallFailure,
    );
    controllers.add(controller);
    return controller;
  }

  testWidgets('a signed-out content frame confirms launch once', (
    tester,
  ) async {
    var frames = 0;
    Widget host() => MaterialApp(
      home: DesktopUpdateHost(
        signedIn: false,
        startup: true,
        create: ({required startup}) async =>
            throw StateError('Unexpected update check'),
        onFirstFrame: () async {
          frames++;
        },
        child: const Text('Ready'),
      ),
    );
    await tester.pumpWidget(host());
    expect(find.text('Ready'), findsOneWidget);
    expect(frames, 1);
    await tester.pumpWidget(host());
    expect(frames, 1);
  });

  test('Mac recovery reports once before any automatic check', () async {
    var failures = 1;
    final update = launch(
      platform: 'macos',
      takeInstallFailure: () => failures-- > 0,
    );
    online = false;
    await update.check();
    expect(update.status, DesktopUpdateStatus.installFailed);
    expect(update.startup, isFalse);
    expect(update.showBanner, isTrue);
    expect(update.ready, isNull);
    expect(checks, 0);
    expect(installer.attempts, isEmpty);
    await update.check(manual: true);
    expect(update.status, DesktopUpdateStatus.offline);
  });

  test(
    'pending writes and unpersisted acknowledgments defer startup',
    () async {
      await launch().check();
      pending = true;
      final blocked = launch();
      await blocked.check();
      expect(blocked.startup, isFalse);
      expect(blocked.scheduled, isTrue);
      expect(installer.attempts, isEmpty);
      final accepted = Completer<void>();
      final acknowledged = Completer<void>();
      final drain = replay.replay(() async {
        pending = false;
        accepted.complete();
        await acknowledged.future;
      });
      await accepted.future;
      final next = launch();
      await next.check();
      await next.install();
      expect(installer.attempts, isEmpty);
      expect(next.scheduled, isTrue);
      acknowledged.complete();
      await drain;
      await next.install();
      expect(installer.attempts, [tag]);
    },
  );

  test('reconnect waits for installer cancellation before replay', () async {
    await launch().check();
    var sent = false;
    late Future<void> drain;
    installer
      ..cancel = true
      ..beforeHandoff = () {
        drain = replay.replay(() async {
          sent = true;
        });
        expect(sent, isFalse);
      };
    final next = launch();
    await next.check();
    expect(next.status, DesktopUpdateStatus.installFailed);
    await drain;
    expect(sent, isTrue);
    expect(installer.attempts, [tag]);
  });

  testWidgets('open drafts block manual restart including late handoff', (
    tester,
  ) async {
    final navigator = GlobalKey<NavigatorState>();
    await tester.pumpWidget(
      MaterialApp(
        navigatorKey: navigator,
        navigatorObservers: [DraftRouteGuard.instance.toObserver()],
        home: const SizedBox.shrink(),
      ),
    );
    void compose() {
      unawaited(
        navigator.currentState!.push<void>(
          MaterialPageRoute<void>(builder: (_) => const Text('Unsaved draft')),
        ),
      );
    }

    final update = launch(startup: false);
    await tester.runAsync(update.check);
    expect(update.ready, isNotNull);
    compose();
    await tester.pumpAndSettle();
    expect(update.canInstall, isFalse);
    await tester.runAsync(update.install);
    expect(update.scheduled, isTrue);
    expect(installer.attempts, isEmpty);
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    expect(update.canInstall, isTrue);
    installer.beforeHandoff = compose;
    await tester.runAsync(update.install);
    await tester.pumpAndSettle();
    expect(find.text('Unsaved draft'), findsOneWidget);
    expect(installer.attempts, isEmpty);
    expect(update.installing, isFalse);
    navigator.currentState!.pop();
    await tester.pumpAndSettle();
    installer.beforeHandoff = null;
    await tester.runAsync(update.install);
    expect(installer.attempts, [tag]);
  });

  for (final platform in desktopAssets.keys.where((key) => key != 'linux')) {
    test(
      '$platform verifies, queues, hands off once and survives rollback',
      () async {
        final first = launch(platform: platform);
        await first.check();
        expect(first.scheduled, isTrue);
        expect(first.startup, isFalse);
        await first.check();
        expect(installer.attempts, isEmpty);
        final second = launch(platform: platform);
        await second.check();
        expect(installer.attempts, [tag]);
        expect(second.scheduled, isFalse);
        final rollback = launch(platform: platform);
        await rollback.check();
        expect(rollback.scheduled, isFalse);
        expect(downloads, 1);
        expect(installer.attempts, [tag]);
        tag = 'desktop-v2.1.0';
        await rollback.check();
        expect(rollback.scheduled, isTrue);
        expect(downloads, 2);
      },
    );
  }

  test('Linux installs only a release the user schedules', () async {
    await File('${directory.path}/policy.json').writeAsString(
      jsonEncode({
        'downloads': true,
        'automatic': true,
        'pending': null,
        'digest': null,
        'skipped': <String>[],
      }),
    );
    final first = launch(platform: 'linux');
    await first.check();
    expect(first.autoInstall, isFalse);
    expect(first.automatic, isFalse);
    expect(first.ready?.tag, tag);
    expect(first.scheduled, isFalse);
    await first.configure(automatic: true);
    expect(first.automatic, isFalse);
    expect(first.scheduled, isFalse);
    final relaunch = launch(platform: 'linux');
    await relaunch.check();
    expect(relaunch.automatic, isFalse);
    expect(installer.attempts, isEmpty);
    await relaunch.toggleSchedule();
    expect(relaunch.scheduled, isTrue);
    await launch(platform: 'linux').check();
    expect(installer.attempts, [tag]);
  });

  for (final legacy in [false, true]) {
    test(
      legacy
          ? 'Linux ignores a legacy startup schedule'
          : 'Linux drops a schedule stored with automatic install on',
      () async {
        final release = DesktopRelease.parse(fixture(tag: tag), 'linux')!;
        if (!legacy) {
          await File('${directory.path}/policy.json').writeAsString(
            jsonEncode({
              'downloads': true,
              'automatic': true,
              'pending': tag,
              'digest': release.digest,
              'skipped': <String>[],
            }),
          );
        }
        final first = launch(platform: 'linux', legacy: legacy ? tag : null);
        await first.check();
        expect(first.scheduled, isFalse);
        expect(installer.attempts, isEmpty);
        await launch(platform: 'linux', legacy: legacy ? tag : null).check();
        expect(installer.attempts, isEmpty);
      },
    );
  }

  test(
    'automatic apply, cancellation and manual choice survive relaunch',
    () async {
      final first = launch();
      await first.check();
      await first.toggleSchedule();
      final next = launch();
      await next.check();
      expect(next.scheduled, isFalse);
      await next.toggleSchedule();
      expect(next.scheduled, isTrue);
      await next.configure(automatic: false);
      final manual = launch();
      await manual.check();
      expect(manual.automatic, isFalse);
      expect(manual.scheduled, isFalse);
      expect(installer.attempts, isEmpty);
      await manual.toggleSchedule();
      installer.cancel = true;
      final retry = launch();
      await retry.check();
      expect(retry.status, DesktopUpdateStatus.installFailed);
      expect(retry.scheduled, isFalse);
      final afterCancellation = launch();
      await afterCancellation.check();
      expect(installer.attempts, [tag]);
      installer.cancel = false;
      await afterCancellation.install();
      expect(installer.attempts, [tag, tag]);
    },
  );

  test('failed authorization does not re-arm under default policy', () async {
    await launch().check();
    installer.cancel = true;
    await launch().check();
    final restart = launch();
    await restart.check();
    expect(restart.scheduled, isFalse);
    expect(installer.attempts, [tag]);
  });

  test(
    'offline startup and download opt-out make no background requests',
    () async {
      await launch().check();
      online = false;
      final next = launch();
      await next.check();
      expect(next.status, DesktopUpdateStatus.offline);
      expect(checks, 1);
      online = true;
      await next.check();
      expect(installer.attempts, isEmpty);
      await next.configure(downloads: false);
      final disabled = launch();
      await disabled.check();
      expect(disabled.downloads, isFalse);
      expect(disabled.automatic, isFalse);
      expect(checks, 2);
      await disabled.check(manual: true);
      expect(checks, 3);
      expect(disabled.scheduled, isFalse);
      expect(disabled.ready?.tag, tag);
    },
  );

  test(
    'slow metadata cannot quit after Continue or duplicate a check',
    () async {
      await launch().check();
      metadata = Completer<void>();
      requested = Completer<void>();
      final next = launch();
      final running = next.check();
      await requested!.future;
      next.continueStartup();
      await next.check();
      await next.install();
      metadata!.complete();
      await running;
      expect(next.scheduled, isTrue);
      expect(checks, 2);
      expect(installer.attempts, isEmpty);
    },
  );

  test(
    'overlapping controllers cannot hand off a scheduled tag twice',
    () async {
      await launch().check();
      metadata = Completer<void>();
      requested = Completer<void>();
      final running = launch().check();
      await requested!.future;
      final duplicate = launch();
      await duplicate.check();
      expect(checks, 2);
      expect(duplicate.startup, isFalse);
      metadata!.complete();
      await running;
      expect(installer.attempts, [tag]);
    },
  );

  test(
    'a background check after guest mode cannot install a pending tag',
    () async {
      await launch().check();
      final signedIn = launch(startup: false);
      await signedIn.check();
      expect(signedIn.scheduled, isTrue);
      expect(installer.attempts, isEmpty);
    },
  );

  test('sign-out while loading metadata stops the download', () async {
    metadata = Completer<void>();
    requested = Completer<void>();
    final next = launch();
    final running = next.check();
    await requested!.future;
    controllers.remove(next);
    next.dispose();
    metadata!.complete();
    await running;
    expect(downloads, 0);
    expect(installer.attempts, isEmpty);
  });

  test(
    'damaged cache repairs in background and never installs mid-work',
    () async {
      final first = launch();
      await first.check();
      await first.repository.package(first.ready!).writeAsBytes([0]);
      final next = launch();
      await next.check();
      expect(next.scheduled, isTrue);
      expect(downloads, 2);
      expect(installer.attempts, isEmpty);
      await launch().check();
      expect(installer.attempts, [tag]);
    },
  );

  test('bad transfer is retryable but cannot arm a startup install', () async {
    bytes = [3, 2, 1];
    final first = launch();
    await first.check();
    expect(first.status, DesktopUpdateStatus.checkFailed);
    expect(first.ready, isNull);
    bytes = expected;
    await first.check(manual: true);
    expect(first.scheduled, isTrue);
    expect(installer.attempts, isEmpty);
  });

  test('changed digest under a queued tag requires a fresh decision', () async {
    await launch().check();
    expected = bytes = [4, 5, 6];
    final next = launch();
    await next.check();
    expect(next.ready?.tag, tag);
    expect(next.scheduled, isFalse);
    await launch().check();
    expect(installer.attempts, isEmpty);
  });

  test('unsigned Windows never exposes schedule or in-app execution', () async {
    installer.trusted = false;
    final windows = launch();
    await windows.check();
    expect(windows.status, DesktopUpdateStatus.manual);
    expect(windows.ready, isNull);
    windows.dismiss();
    await windows.check();
    expect(windows.showBanner, isFalse);
    await windows.check(manual: true);
    expect(windows.showBanner, isTrue);
    await windows.toggleSchedule();
    await windows.install();
    await launch().check();
    expect(installer.attempts, isEmpty);
  });

  test(
    'legacy schedule is consumed once and never overrides an opt-out',
    () async {
      final first = launch();
      await first.repository.download(
        DesktopRelease.parse(fixture(tag: tag), 'windows')!,
      );
      await launch(legacy: tag).check();
      expect(installer.attempts, [tag]);
      final next = launch(legacy: tag);
      await next.check();
      expect(next.scheduled, isFalse);
      await next.configure(downloads: false);
      await launch(legacy: tag).check();
      expect(checks, 2);
      expect(installer.attempts, [tag]);
    },
  );

  test(
    'a failed policy write never hands off or reports saved settings',
    () async {
      await launch().check();
      await Directory('${directory.path}/policy.json.part').create();
      final next = launch();
      await next.check();
      expect(installer.attempts, isEmpty);
      await next.configure(downloads: false);
      expect(next.status, DesktopUpdateStatus.saveFailed);
      expect(next.downloads, isTrue);
    },
  );

  test('current version clears a stale pending update', () async {
    await launch().check();
    final current = launch(version: '2.0.0');
    await current.check();
    expect(current.status, DesktopUpdateStatus.current);
    expect(current.showBanner, isFalse);
    expect(installer.attempts, isEmpty);
  });

  test('stores, ordinary development builds and mobile are excluded', () {
    for (final platform in desktopAssets.keys) {
      expect(
        desktopUpdatesEnabled(platform: platform, run: '1', store: false),
        isTrue,
      );
      expect(
        desktopUpdatesEnabled(platform: platform, run: '1', store: true),
        isFalse,
      );
      expect(
        desktopUpdatesEnabled(platform: platform, run: '', store: false),
        isFalse,
      );
    }
    expect(
      desktopUpdatesEnabled(platform: 'ios', run: '1', store: false),
      isFalse,
    );
  });

  testWidgets('guest skips startup, timer and settings even after six hours', (
    tester,
  ) async {
    var created = 0;
    await tester.pumpApp(
      DesktopUpdateHost(
        signedIn: false,
        startup: true,
        create: ({required startup}) async {
          created++;
          return launch(startup: startup);
        },
        child: Builder(
          builder: (context) => Text(
            DesktopUpdateSettings.available(context) ? 'updates' : 'work',
          ),
        ),
      ),
    );
    await tester.pump(const Duration(hours: 7));
    expect(find.text('work'), findsOneWidget);
    expect(created, 0);
    expect(checks, 0);
  });

  testWidgets('deadline returns the workspace while setup is delayed', (
    tester,
  ) async {
    final delayed = Completer<DesktopUpdateController>();
    await tester.pumpApp(
      DesktopUpdateHost(
        signedIn: true,
        startup: true,
        create: ({required startup}) => delayed.future,
        child: const Text('work'),
      ),
    );
    await tester.pump();
    expect(find.text('work'), findsNothing);
    await tester.pump(const Duration(seconds: 5));
    expect(find.text('work'), findsOneWidget);
    await tester.pumpWidget(const SizedBox.shrink());
  });

  testWidgets('desktop preferences expose both switches and a check action', (
    tester,
  ) async {
    final controller = launch(startup: false);
    await tester.pumpApp(
      DesktopUpdateScope(
        notifier: controller,
        child: const DesktopUpdateSettings(),
      ),
    );
    await tester.pump();
    expect(find.text('Download updates automatically'), findsOneWidget);
    expect(find.text('Install automatically at startup'), findsOneWidget);
    expect(find.text('Check and download updates'), findsOneWidget);
  });

  testWidgets('Linux preferences leave out automatic install', (tester) async {
    final controller = launch(platform: 'linux', startup: false);
    await tester.pumpApp(
      DesktopUpdateScope(
        notifier: controller,
        child: const DesktopUpdateSettings(),
      ),
    );
    await tester.pump();
    expect(find.text('Download updates automatically'), findsOneWidget);
    expect(find.text('Install automatically at startup'), findsNothing);
    expect(find.text('Check and download updates'), findsOneWidget);
  });
}
