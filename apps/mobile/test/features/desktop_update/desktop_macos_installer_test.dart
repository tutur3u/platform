import 'dart:io';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/desktop_update/desktop_macos_installer.dart';
import 'package:mobile/features/desktop_update/desktop_macos_recovery.dart';

void main() {
  group('macOS replacement', () {
    const nonce = '0123456789abcdef0123456789abcdef';
    const stale = 'fedcba9876543210fedcba9876543210';
    late Directory root;
    late Directory app;
    late Directory recovery;
    late MacosRecovery state;

    setUp(() {
      root = Directory.systemTemp.createTempSync('macos-install-');
      app = Directory('${root.path}/Tuturuuu.app')..createSync();
      state = MacosRecovery(app, launch: nonce);
      recovery = state.directory..createSync();
      File('${recovery.path}/owner').writeAsStringSync(app.path);
    });

    tearDown(() => root.deleteSync(recursive: true));

    Future<String> runHelper({bool second = false}) async {
      final script = File('${root.path}/install.sh')
        ..writeAsStringSync(macosInstallScript);
      final result = await Process.run(
        '/bin/sh',
        [
          'test/features/desktop_update/desktop_macos_fixture.sh',
          root.path,
          script.path,
          if (second) 'second',
        ],
        includeParentEnvironment: false,
        environment: const {'PATH': '/usr/bin:/bin', 'LC_ALL': 'C'},
      );
      expect(result.exitCode, 0, reason: '${result.stdout}\n${result.stderr}');
      return result.stdout.toString();
    }

    test('a late installed frame permits a second real helper swap', () async {
      expect((await runHelper()).split('PASS ').length - 1, 26);
      final apps = '${root.path}/timeout/Mock Apps';
      final installed = Directory('$apps/Tuturuuu.app');
      final lateApp = MacosRecovery(installed, launch: nonce);
      final lock = Directory('${lateApp.directory.path}/active');
      final backup = File('${lateApp.directory.path}/previous.app/version');
      expect(lateApp.takeFailure(), isTrue);
      expect(lock.existsSync(), isTrue);
      MacosRecovery(installed).acknowledge('2.0.0', '55');
      MacosRecovery(installed, launch: stale).acknowledge('2.0.0', '55');
      expect(lock.existsSync(), isTrue);
      lateApp.acknowledge('2.0.0', '55');
      expect(lock.existsSync(), isFalse);
      expect(backup.readAsStringSync().trim(), 'old');
      expect(await runHelper(second: true), contains('PASS second'));
    });

    Directory prepare() {
      Directory('${root.path}/.tuturuuu-update-abc').createSync();
      Directory('${recovery.path}/previous.app').createSync();
      final active = Directory('${recovery.path}/active')..createSync();
      File(
        '${active.path}/pending',
      ).writeAsStringSync('desktop-v2.0.0-55\nabc\n$nonce\n');
      return active;
    }

    test('the helper owns the swap until explicit handoff', () {
      final active = prepare();
      final request = File('${active.path}/pending');
      final ack = File('${active.path}/healthy-$nonce');
      state
        ..acknowledge('1.0.0', '55')
        ..acknowledge('2.0.0', '54');
      expect(ack.existsSync(), isFalse);
      request.writeAsStringSync('desktop-v2.0.0\n../abc\n$nonce\n');
      state.acknowledge('2.0.0', '55');
      expect(ack.existsSync(), isFalse);
      request.writeAsStringSync('desktop-v2.0.0\nabc\n$nonce\n');
      Directory('${active.path}/released-$stale').createSync();
      state.acknowledge('2.0.0', '55');
      expect(ack.existsSync(), isTrue);
      expect(active.existsSync(), isTrue);
    });

    test('foreign ownership, stale launch and a linked grant stay held', () {
      final active = prepare();
      final release = Directory('${active.path}/released-$nonce')..createSync();
      final owner = File('${recovery.path}/owner')..writeAsStringSync('other');
      state.acknowledge('2.0.0', '55');
      owner.writeAsStringSync(app.path);
      MacosRecovery(app, launch: stale).acknowledge('2.0.0', '55');
      final ack = File('${active.path}/healthy-$nonce');
      expect(ack.existsSync(), isFalse);
      release.deleteSync();
      final unrelated = Directory('${root.path}/unrelated')..createSync();
      Link(release.path).createSync(unrelated.path);
      state.acknowledge('2.0.0', '55');
      expect(active.existsSync(), isTrue);
      expect(unrelated.existsSync(), isTrue);
    });

    test('an unknown or older attempt cannot release a newer lock', () {
      final active = prepare();
      Directory('${active.path}/released-$nonce').createSync();
      final pending = File('${active.path}/pending')
        ..writeAsStringSync('desktop-v2.0.0-55\nabc\n');
      state.acknowledge('2.0.0', '55');
      pending.writeAsStringSync('desktop-v2.0.0-55\nabc\n$stale\n');
      state.acknowledge('2.0.0', '55');
      expect(active.existsSync(), isTrue);
      expect(File('${active.path}/healthy-$nonce').existsSync(), isFalse);
    });

    test('consumes one owned failure and never follows a link', () {
      final note = File('${root.path}/note')
        ..writeAsStringSync(
          'desktop-v2.0.0\nearly-crash\n2026-01-01T00:00:00Z\n',
        );
      final last = '${recovery.path}/last-failure';
      final link = Link(last)..createSync(note.path);
      expect(state.takeFailure(), isFalse);
      link.deleteSync();
      note.copySync(last);
      File('${recovery.path}/owner').writeAsStringSync('other');
      expect(state.takeFailure(), isFalse);
      File('${recovery.path}/owner').writeAsStringSync(app.path);
      expect(state.takeFailure(), isTrue);
      expect(state.takeFailure(), isFalse);
      expect(note.existsSync(), isTrue);
    });

    test('recovery and staging copies cannot install in place', () {
      final fallback = MacosRecovery(
        Directory('${recovery.path}/previous.app'),
      );
      final staged = MacosRecovery(
        Directory('${root.path}/.tuturuuu-update-x/Tuturuuu.app'),
      );
      expect(fallback.owned, isTrue);
      expect(fallback.installable, isFalse);
      expect(staged.installable, isFalse);
      expect(state.installable, isTrue);
    });
  }, skip: Platform.isWindows ? 'POSIX shell required' : null);
}
