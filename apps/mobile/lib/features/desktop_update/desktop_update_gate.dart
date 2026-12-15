import 'dart:async';
import 'dart:io';

import 'package:connectivity_plus/connectivity_plus.dart';
import 'package:flutter/foundation.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/cache/offline_mutation_queue.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/ui/components/app_loading_indicator.dart';
import 'package:mobile/core/widgets/shadcn_flutter_compat.dart' as shad;
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/desktop_update/desktop_installer.dart';
import 'package:mobile/features/desktop_update/desktop_macos_recovery.dart';
import 'package:mobile/features/desktop_update/desktop_update_controller.dart';
import 'package:mobile/features/desktop_update/desktop_update_repository.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:package_info_plus/package_info_plus.dart';
import 'package:path_provider/path_provider.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:url_launcher/url_launcher.dart';

const _releaseRun = String.fromEnvironment('DESKTOP_RELEASE_RUN_ID');
const _storeChannel = bool.fromEnvironment('DESKTOP_STORE_CHANNEL');

bool desktopUpdatesEnabled({
  required String platform,
  required String run,
  required bool store,
}) =>
    !store &&
    run.isNotEmpty &&
    const {'macos', 'linux', 'windows'}.contains(platform);

class DesktopUpdateGate extends StatelessWidget {
  const DesktopUpdateGate({
    required this.child,
    this.startup = false,
    super.key,
  });

  final Widget child;
  final bool startup;

  @override
  Widget build(BuildContext context) {
    if (kIsWeb ||
        !desktopUpdatesEnabled(
          platform: Platform.operatingSystem,
          run: _releaseRun,
          store: _storeChannel,
        )) {
      return child;
    }
    final signedIn = context.select<AuthCubit?, bool>(
      (auth) =>
          auth?.state.status == AuthStatus.authenticated &&
          auth?.state.user?.isAnonymous == false,
    );
    return DesktopUpdateHost(
      signedIn: signedIn,
      startup: startup,
      create: _create,
      onFirstFrame: Platform.isMacOS ? _confirmLaunch : null,
      child: child,
    );
  }

  static Future<void> _confirmLaunch() async {
    try {
      await WidgetsBinding.instance.waitUntilFirstFrameRasterized;
      final installed = await PackageInfo.fromPlatform();
      MacosRecovery.current().acknowledge(installed.version, _releaseRun);
    } on Object {
      // An unreadable receipt must never block startup or imply health.
    }
  }

  static Future<DesktopUpdateController> _create({
    required bool startup,
  }) async {
    final support = await getApplicationSupportDirectory();
    final installed = await PackageInfo.fromPlatform();
    final preferences = await SharedPreferences.getInstance();
    return DesktopUpdateController(
      repository: DesktopUpdateRepository(
        directory: Directory('${support.path}/desktop-updates'),
      ),
      installer: DesktopInstaller(),
      takeInstallFailure: Platform.isMacOS
          ? MacosRecovery.current().takeFailure
          : null,
      replayGuard: OfflineMutationQueue.instance.replayGuard,
      platform: Platform.operatingSystem,
      version: installed.version,
      run: _releaseRun,
      legacyPending: preferences.getString('desktop_update_install_on_launch'),
      startup: startup,
      online: () async => (await Connectivity().checkConnectivity()).any(
        (value) => value != ConnectivityResult.none,
      ),
    );
  }
}

class DesktopUpdateScope extends InheritedNotifier<DesktopUpdateController> {
  const DesktopUpdateScope({required super.child, super.notifier, super.key});

  static DesktopUpdateController? of(BuildContext context) => context
      .dependOnInheritedWidgetOfExactType<DesktopUpdateScope>()
      ?.notifier;
}

class DesktopUpdateHost extends StatefulWidget {
  const DesktopUpdateHost({
    required this.child,
    required this.signedIn,
    required this.startup,
    required this.create,
    this.onFirstFrame,
    super.key,
  });

  final Widget child;
  final bool signedIn;
  final Future<void> Function()? onFirstFrame;
  final bool startup;
  final Future<DesktopUpdateController> Function({required bool startup})
  create;

  @override
  State<DesktopUpdateHost> createState() => _DesktopUpdateHostState();
}

class _DesktopUpdateHostState extends State<DesktopUpdateHost> {
  DesktopUpdateController? _controller;
  Timer? _timer;
  Timer? _deadline;
  int _generation = 0;
  bool _waiting = false;
  bool _frameScheduled = false;

  @override
  void initState() {
    super.initState();
    if (widget.signedIn) {
      _waiting = widget.startup;
      if (_waiting) _deadline = Timer(const Duration(seconds: 5), _continue);
      _start();
    }
  }

  @override
  void didUpdateWidget(DesktopUpdateHost oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (oldWidget.signedIn == widget.signedIn) return;
    // An OS handoff cannot be cancelled by signing out. Keep the workspace
    // closed until the installer exits or returns control after a failure.
    if (_controller?.installing ?? false) return;
    _stop();
    if (widget.signedIn) _start();
  }

  void _start() {
    unawaited(_check());
    _timer = Timer.periodic(
      const Duration(hours: 6),
      (_) => unawaited(_check()),
    );
  }

  Future<void> _check() async {
    final generation = _generation;
    try {
      final controller = _controller ?? await widget.create(startup: _waiting);
      if (!mounted || generation != _generation) {
        controller.dispose();
        return;
      }
      if (!_waiting) controller.continueStartup();
      if (_controller == null) {
        _controller = controller..addListener(_changed);
        _changed();
      }
      await controller.check();
    } on Object {
      // Failure to read platform storage must never block access to the app.
      if (mounted && generation == _generation) _continue();
    }
  }

  void _changed() {
    final controller = _controller!;
    if (!widget.signedIn && !controller.installing) {
      scheduleMicrotask(() {
        if (mounted && !widget.signedIn && controller == _controller) {
          setState(_stop);
        }
      });
      return;
    }
    if (!controller.startup || controller.installing) _deadline?.cancel();
    setState(() => _waiting = controller.startup);
  }

  void _continue() {
    if (_controller?.installing ?? false) return;
    _controller?.continueStartup();
    if (_waiting) setState(() => _waiting = false);
  }

  void _stop() {
    _generation++;
    _timer?.cancel();
    _deadline?.cancel();
    _controller?.dispose();
    _controller = null;
    _waiting = false;
  }

  @override
  void dispose() {
    _stop();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final controller = _controller;
    final installing = controller?.installing ?? false;
    if (_waiting) {
      return Material(
        child: Center(
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              const AppLoadingIndicator(),
              Text(
                installing
                    ? context.l10n.desktopUpdateInstalling
                    : context.l10n.desktopUpdateChecking,
              ),
              if (!installing)
                shad.OutlineButton(
                  onPressed: _continue,
                  child: Text(context.l10n.desktopUpdateContinue),
                ),
            ],
          ),
        ),
      );
    }
    final confirm = widget.onFirstFrame;
    if (confirm != null && !_frameScheduled) {
      // Confirm the content frame, including signed-out launches. The
      // startup progress indicator alone does not establish a usable app.
      _frameScheduled = true;
      WidgetsBinding.instance.addPostFrameCallback((_) {
        if (mounted) unawaited(confirm());
      });
    }
    return DesktopUpdateScope(
      notifier: controller,
      child: Stack(
        fit: StackFit.expand,
        children: [
          Column(
            children: [
              if (controller != null && controller.showBanner)
                _UpdateBanner(controller),
              Expanded(
                key: const ValueKey('desktop-update-content'),
                child: ExcludeFocus(excluding: installing, child: widget.child),
              ),
            ],
          ),
          if (installing) ...[
            const ModalBarrier(dismissible: false),
            Center(
              child: Material(
                child: Text(context.l10n.desktopUpdateInstalling),
              ),
            ),
          ],
        ],
      ),
    );
  }
}

class _UpdateBanner extends StatelessWidget {
  const _UpdateBanner(this.controller);

  final DesktopUpdateController controller;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final update = controller;
    final release = update.ready;
    final message = switch (update.status) {
      DesktopUpdateStatus.manual => l10n.desktopUpdateWindowsManual,
      DesktopUpdateStatus.installFailed => l10n.desktopUpdateFailed,
      DesktopUpdateStatus.saveFailed => l10n.desktopUpdateSaveFailed,
      DesktopUpdateStatus.checkFailed => l10n.desktopUpdateCheckFailed,
      _ =>
        update.scheduled
            ? l10n.desktopUpdateScheduled
            : l10n.desktopUpdateReady(release!.version),
    };
    return Material(
      child: SafeArea(
        bottom: false,
        child: Padding(
          padding: const EdgeInsets.symmetric(
            horizontal: AppSpacing.lg,
            vertical: AppSpacing.sm,
          ),
          child: Wrap(
            spacing: AppSpacing.md,
            runSpacing: AppSpacing.sm,
            crossAxisAlignment: WrapCrossAlignment.center,
            children: [
              Text(message),
              if (release != null) ...[
                ListenableBuilder(
                  listenable: Listenable.merge([
                    DraftRouteGuard.instance,
                    update.replayGuard,
                    OfflineMutationQueue.instance.pending,
                    OfflineMutationQueue.instance.syncingIds,
                  ]),
                  builder: (context, child) => shad.PrimaryButton(
                    onPressed: update.busy || !update.canInstall
                        ? null
                        : update.install,
                    child: Text(l10n.desktopUpdateInstall),
                  ),
                ),
                shad.OutlineButton(
                  onPressed: update.busy ? null : update.toggleSchedule,
                  child: Text(
                    update.scheduled
                        ? l10n.desktopUpdateCancel
                        : l10n.desktopUpdateNextLaunch,
                  ),
                ),
              ] else if (update.status != DesktopUpdateStatus.manual)
                shad.PrimaryButton(
                  onPressed: update.busy
                      ? null
                      : () => update.check(manual: true),
                  child: Text(l10n.commonRetry),
                ),
              if (release == null ||
                  update.status == DesktopUpdateStatus.installFailed)
                shad.OutlineButton(
                  onPressed: () => launchUrl(
                    Uri.parse('https://tuturuuu.com/download'),
                    mode: LaunchMode.externalApplication,
                  ),
                  child: Text(l10n.desktopUpdateManual),
                ),
              IconButton(
                tooltip: l10n.desktopUpdateDismiss,
                onPressed: update.dismiss,
                icon: const Icon(Icons.close),
              ),
            ],
          ),
        ),
      ),
    );
  }
}
