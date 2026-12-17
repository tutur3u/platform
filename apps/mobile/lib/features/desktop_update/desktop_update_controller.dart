import 'dart:async';

import 'package:flutter/foundation.dart';
import 'package:mobile/core/cache/offline_replay_guard.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/features/desktop_update/desktop_installer.dart';
import 'package:mobile/features/desktop_update/desktop_release.dart';
import 'package:mobile/features/desktop_update/desktop_update_ledger.dart';
import 'package:mobile/features/desktop_update/desktop_update_repository.dart';

enum DesktopUpdateStatus {
  idle,
  checking,
  current,
  offline,
  downloading,
  ready,
  manual,
  checkFailed,
  installFailed,
  installing,
  saveFailed,
}

class DesktopUpdateController extends ChangeNotifier {
  DesktopUpdateController({
    required this.repository,
    required this.installer,
    required this.replayGuard,
    required this.platform,
    required this.version,
    required this.run,
    required this.online,
    required bool startup,
    String? legacyPending,
    this.takeInstallFailure,
  }) : _startup = startup,
       _ledger = DesktopUpdateLedger(
         repository.directory,
         legacyPending: legacyPending,
         autoInstall: const {'macos', 'windows'}.contains(platform),
       );

  final DesktopUpdateRepository repository;
  final DesktopInstaller installer;
  final OfflineReplayGuard replayGuard;
  final String platform;
  final String version;
  final String run;
  final Future<bool> Function() online;
  final bool Function()? takeInstallFailure;
  final DesktopUpdateLedger _ledger;
  bool _startup;
  bool _closed = false;
  bool _busy = false;
  String? _offer;
  String? _dismissed;
  DesktopRelease? _ready;
  DesktopUpdateStatus _status = DesktopUpdateStatus.idle;

  DesktopUpdateStatus get status => _status;
  bool get busy => _busy;
  bool get downloads => _ledger.downloads;
  bool get automatic => _ledger.automatic;

  /// Only platforms whose installer checks an OS publisher signature install
  /// automatically. The Linux helper rechecks only the release digest, with
  /// no pinned signing key, so Linux installs run only when the user chooses
  /// one.
  bool get autoInstall => _ledger.autoInstall;
  bool get startup => _startup;
  bool get canInstall =>
      !_closed &&
      !DraftRouteGuard.instance.hasBlockingRoute &&
      replayGuard.idle;
  bool get installing => status == DesktopUpdateStatus.installing;
  DesktopRelease? get ready => _ready;
  bool get scheduled => ready != null && _ledger.pending == ready!.tag;
  bool get showBanner =>
      (ready != null ||
          status == DesktopUpdateStatus.manual ||
          status == DesktopUpdateStatus.installFailed ||
          status == DesktopUpdateStatus.checkFailed) &&
      _dismissed == null;

  void dismiss() {
    _dismissed = _offer ?? '';
    notifyListeners();
  }

  void _publish(DesktopUpdateStatus value) {
    _status = value;
    if (!_closed) notifyListeners();
  }

  /// Irreversible for this launch. A timeout or Continue can reveal the app
  /// while metadata or verification is still in flight.
  void continueStartup() {
    if (!_startup || installing || _closed) return;
    _startup = false;
    notifyListeners();
  }

  Future<void> _run(
    Future<void> Function() action, {
    DesktopUpdateStatus failure = DesktopUpdateStatus.saveFailed,
  }) async {
    if (_busy || _closed) return;
    _busy = true;
    notifyListeners();
    try {
      await _ledger.exclusive(() async {
        if (!_closed) await action();
      });
    } on Object {
      _status = installing ? DesktopUpdateStatus.installFailed : failure;
    } finally {
      _startup = false;
      _busy = false;
      if (!_closed) notifyListeners();
    }
  }

  Future<void> check({bool manual = false}) => _run(() async {
    if (manual) _dismissed = null;
    if (platform == 'macos' && (takeInstallFailure?.call() ?? false)) {
      // Surface a detached failure even while offline or downloads are off.
      // The consumed handoff remains skipped until an explicit user action.
      _ready = null;
      _dismissed = null;
      _publish(DesktopUpdateStatus.installFailed);
      return;
    }
    final pending = _ledger.pending;
    if (!manual && !downloads && pending == null) return;
    if (pending == null || manual) continueStartup();
    _publish(DesktopUpdateStatus.checking);
    if (!await online()) {
      _publish(DesktopUpdateStatus.offline);
      return;
    }
    if (_closed) return;
    final release = await repository.latest(platform);
    if (_closed) return;
    _ready = null;
    if (release == null || !release.newerThan(version, run)) {
      if (pending != null) await _ledger.schedule(null);
      _publish(DesktopUpdateStatus.current);
      return;
    }

    final matches =
        pending == release.tag &&
        (_ledger.digest == null || _ledger.digest == release.digest);
    if (!matches) {
      continueStartup();
      if (pending == release.tag) {
        // A replacement under the same tag needs a fresh user decision.
        await _ledger.consume(release);
      } else if (pending != null) {
        await _ledger.schedule(null);
      }
      if (!downloads && !manual) {
        _publish(DesktopUpdateStatus.idle);
        return;
      }
    }
    _offer = release.tag;
    if (_dismissed != release.tag) _dismissed = null;
    if (!await repository.verified(release)) {
      // Never wait on a package transfer before letting the user work.
      continueStartup();
      if (_closed) return;
      if (!manual && !downloads) {
        await _ledger.schedule(null);
        _publish(DesktopUpdateStatus.checkFailed);
        return;
      }
      if (!await online()) {
        _publish(DesktopUpdateStatus.offline);
        return;
      }
      if (_closed) return;
      _publish(DesktopUpdateStatus.downloading);
      await repository.download(release);
    }
    if (_closed) return;
    if (!await installer.supportsInstall(release, repository)) {
      if (matches) await _ledger.schedule(null);
      _publish(DesktopUpdateStatus.manual);
      return;
    }
    if (_closed) return;
    _ready = release;
    if (matches && _startup) {
      await _handoff(release);
      return;
    }
    if (automatic && !matches && !_ledger.skipped.contains(release.tag)) {
      await _ledger.schedule(release);
    }
    _publish(DesktopUpdateStatus.ready);
  }, failure: DesktopUpdateStatus.checkFailed);

  Future<void> configure({bool? downloads, bool? automatic}) => _run(() async {
    _ledger.downloads = downloads ?? _ledger.downloads;
    _ledger.automatic = _ledger.downloads && (automatic ?? _ledger.automatic);
    if (!_ledger.automatic) {
      await _ledger.schedule(null);
    } else if (_ready != null && !_ledger.skipped.contains(_ready!.tag)) {
      await _ledger.schedule(_ready);
    } else {
      await _ledger.save();
    }
    if (_status == DesktopUpdateStatus.saveFailed) {
      _status = _ready == null
          ? DesktopUpdateStatus.idle
          : DesktopUpdateStatus.ready;
    }
  });

  Future<void> toggleSchedule() => _run(() async {
    final release = _ready;
    if (release == null) return;
    if (scheduled) {
      await _ledger.consume(release);
    } else {
      await _ledger.schedule(release);
    }
    _publish(DesktopUpdateStatus.ready);
  });

  Future<void> install() async {
    if (!canInstall) return;
    await _run(() async {
      final release = _ready;
      if (release != null) await _handoff(release);
    });
  }

  Future<void> _handoff(DesktopRelease release) async {
    if (!canInstall) {
      _publish(DesktopUpdateStatus.ready);
      return;
    }
    await replayGuard.pauseWhile(() async {
      // Keep the one-shot record durable before any OS prompt. Drafts can
      // appear while writing it or verifying the platform package.
      _publish(DesktopUpdateStatus.installing);
      await _ledger.consume(release);
      void checkHandoff() {
        if (_closed ||
            DraftRouteGuard.instance.hasBlockingRoute ||
            replayGuard.hasPendingWrites()) {
          throw StateError('Restart blocked by active work');
        }
      }

      checkHandoff();
      await installer.install(release, repository, checkHandoff: checkHandoff);
      _publish(DesktopUpdateStatus.ready);
    });
  }

  @override
  void dispose() {
    _closed = true;
    repository.close();
    super.dispose();
  }
}
