import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/local/model_transfer_inspection.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_product_page.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/guest_library.dart';
import 'package:mobile/l10n/l10n.dart';

/// The account composition is unreachable until explicitly admitted. Keep the
/// barrier across async callbacks, route transitions and lifecycle resumes.
Future<void> awaitAccountLaunch({
  Future<GuestStore> Function() open = GuestStore.open,
}) async {
  final barrier = LaunchBarrier()..block();
  WidgetsFlutterBinding.ensureInitialized();
  final mode = await LaunchMode.read();
  if (mode != LaunchMode.account) {
    final ready = Completer<void>();
    runApp(GuestApp(mode: mode, onAccount: ready.complete, open: open));
    await ready.future;
    runApp(
      const MaterialApp(
        debugShowCheckedModeBanner: false,
        home: Scaffold(body: Center(child: CircularProgressIndicator())),
      ),
    );
    await WidgetsBinding.instance.endOfFrame;
  }
  barrier.restore();
}

class GuestApp extends StatelessWidget {
  const GuestApp({
    required this.mode,
    required this.onAccount,
    this.open = GuestStore.open,
    this.transfersIdle = modelTransfersIdle,
    this.save = _save,
    super.key,
  });

  final LaunchMode mode;
  final VoidCallback onAccount;
  final Future<GuestStore> Function() open;
  final Future<bool> Function() transfersIdle;
  final Future<void> Function(LaunchMode) save;

  static Future<void> _save(LaunchMode mode) => mode.save();

  @override
  Widget build(BuildContext context) => MaterialApp(
    debugShowCheckedModeBanner: false,
    localizationsDelegates: AppLocalizations.localizationsDelegates,
    supportedLocales: AppLocalizations.supportedLocales,
    theme: ThemeData(fontFamily: 'Nunito'),
    darkTheme: ThemeData(brightness: Brightness.dark, fontFamily: 'Nunito'),
    initialRoute: '/',
    home: _GuestHome(app: this),
  );
}

class _GuestHome extends StatefulWidget {
  const _GuestHome({required this.app});
  final GuestApp app;

  @override
  State<_GuestHome> createState() => _GuestHomeState();
}

class _GuestHomeState extends State<_GuestHome> {
  GuestStore? _store;
  bool _busy = false;
  bool _failed = false;
  bool _downloadsBlocked = false;

  @override
  void initState() {
    super.initState();
    if (widget.app.mode == LaunchMode.guest) unawaited(_open());
  }

  Future<void> _open() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _failed = false;
      _downloadsBlocked = false;
    });
    try {
      final idle = await widget.app.transfersIdle();
      if (!mounted) return;
      if (!idle) {
        setState(() => _downloadsBlocked = true);
        return;
      }
      if (widget.app.mode != LaunchMode.guest) {
        await widget.app.save(LaunchMode.guest);
      }
      final store = await widget.app.open();
      if (!mounted) {
        await store.close();
        return;
      }
      setState(() {
        _store = store;
        _failed = false;
      });
    } on Object {
      if (mounted) setState(() => _failed = true);
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _connect() async {
    if (_busy) return;
    final l = context.l10n;
    final confirmed = await showAppConfirmDialog(
      context: context,
      title: l.guestConnect,
      message: l.guestConnectDetails,
      confirmLabel: l.guestResume,
      cancelLabel: l.commonCancel,
    );
    if (!confirmed || !mounted || _busy) return;
    final store = _store;
    setState(() {
      _busy = true;
      _store = null;
    });
    try {
      await store?.close();
      await widget.app.save(LaunchMode.account);
      widget.app.onAccount();
    } on Object {
      if (!mounted) return;
      setState(() {
        _busy = false;
        _failed = true;
      });
    }
  }

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    final store = _store;
    return Scaffold(
      body: SafeArea(
        child: Center(
          child: ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 560),
            child: ListView(
              shrinkWrap: true,
              padding: const EdgeInsets.all(24),
              children: [
                const Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: Icon(LucideIcons.cloudOff, size: 32),
                ),
                const AppGap(16),
                Text(
                  store == null ? 'Tuturuuu' : l.guestOffline,
                  style: Theme.of(context).textTheme.headlineMedium,
                ),
                const AppGap(8),
                Text(l.guestDeviceOnly),
                const AppGap(24),
                if (_busy)
                  const LinearProgressIndicator()
                else ...[
                  if (_downloadsBlocked) ...[
                    Text(l.guestDownloads),
                    const AppGap(12),
                  ],
                  if (_failed) ...[Text(l.guestStorageError), const AppGap(12)],
                  if (store == null)
                    AppButton.primary(
                      onPressed: _open,
                      child: Text(l.guestStart),
                    )
                  else
                    for (final product in GuestProduct.values)
                      ListTile(
                        leading: Icon(product.icon),
                        title: Text(product.label(l)),
                        trailing: const Icon(AppIcons.forward),
                        onTap: () => Navigator.of(context).push<void>(
                          MaterialPageRoute(
                            builder: (_) => GuestProductPage(
                              product: product,
                              store: store,
                            ),
                          ),
                        ),
                      ),
                  if (store != null) GuestLibrary(store: store),
                  const AppGap(16),
                  AppButton.outline(
                    onPressed: _connect,
                    child: Text(l.guestConnect),
                  ),
                ],
              ],
            ),
          ),
        ),
      ),
    );
  }
}
