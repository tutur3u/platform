import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/startup/launch_mode.dart';
import 'package:mobile/core/startup/stored_session.dart';
import 'package:mobile/core/theme/appearance/appearance_settings.dart';
import 'package:mobile/core/theme/appearance/appearance_theme.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/core/widgets/shadcn_localizations_fallback.dart';
import 'package:mobile/core/widgets/shadcn_material_bridge.dart';
import 'package:mobile/features/assistant/local/model_transfer_inspection.dart';
import 'package:mobile/features/guest/guest_product.dart';
import 'package:mobile/features/guest/guest_product_page.dart';
import 'package:mobile/features/guest/guest_sidebar.dart';
import 'package:mobile/features/guest/guest_store.dart';
import 'package:mobile/features/guest/products/guest_library.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shadcn_flutter/shadcn_flutter.dart' as shad;

/// Opens the account app when this device keeps a sign-in and offline device
/// mode otherwise, without asking. The account composition stays unreachable
/// until admitted; the barrier holds across async callbacks, route
/// transitions and lifecycle resumes.
Future<void> awaitAccountLaunch({
  Future<GuestStore> Function() open = GuestStore.open,
  Future<bool?> Function() hasSession = hasStoredSession,
}) async {
  final barrier = LaunchBarrier()..block();
  WidgetsFlutterBinding.ensureInitialized();
  final saved = await LaunchMode.read();
  final mode = await resolveLaunchMode(
    read: () async => saved,
    hasSession: hasSession,
  );
  if (mode == LaunchMode.account) {
    // Background push delivery admits only a saved account launch.
    if (saved != LaunchMode.account) {
      try {
        await LaunchMode.account.save();
      } on Object catch (error) {
        debugPrint('Could not save launch mode: ${error.runtimeType}');
      }
    }
  } else {
    final ready = Completer<void>();
    runApp(GuestApp(onAccount: ready.complete, open: open));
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
    required this.onAccount,
    this.open = GuestStore.open,
    this.transfersIdle = modelTransfersIdle,
    this.save = _save,
    super.key,
  });

  final VoidCallback onAccount;
  final Future<GuestStore> Function() open;
  final Future<bool> Function() transfersIdle;
  final Future<void> Function(LaunchMode) save;

  static Future<void> _save(LaunchMode mode) => mode.save();

  @override
  Widget build(BuildContext context) => shad.ShadcnApp(
    debugShowCheckedModeBanner: false,
    theme: AppearanceTheme.shadTheme(
      const AppearanceSettings(),
      Brightness.light,
    ),
    darkTheme: AppearanceTheme.shadTheme(
      const AppearanceSettings(),
      Brightness.dark,
    ),
    localizationsDelegates: const [
      ...AppLocalizations.localizationsDelegates,
      AppShadcnLocalizationsDelegate(),
    ],
    supportedLocales: AppLocalizations.supportedLocales,
    builder: ShadcnMaterialBridge.appBuilder,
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
  GuestProduct? _selected;

  /// A fresh navigator for each product opened in the content pane.
  GlobalKey<NavigatorState> _pane = GlobalKey();
  bool _busy = false;
  bool _downloadsBlocked = false;

  @override
  void initState() {
    super.initState();
    unawaited(_open());
  }

  Future<void> _open() async {
    if (_busy) return;
    setState(() {
      _busy = true;
      _downloadsBlocked = false;
    });
    try {
      final idle = await widget.app.transfersIdle();
      if (!mounted) return;
      if (!idle) {
        setState(() => _downloadsBlocked = true);
        return;
      }
      final store = await widget.app.open();
      if (!mounted) {
        await store.close();
        return;
      }
      setState(() => _store = store);
    } on Object {
      // The store's error state below offers a retry.
    } finally {
      if (mounted) setState(() => _busy = false);
    }
  }

  Future<void> _signIn() async {
    if (_busy) return;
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
      setState(() => _busy = false);
    }
  }

  @override
  Widget build(BuildContext context) {
    final wide =
        MediaQuery.sizeOf(context).width >= AppLayout.navigationRailMinWidth;
    final store = _store;
    if (!wide) {
      return _GuestPane(
        key: const ValueKey('guest-home'),
        title: context.l10n.guestOffline,
        onSignIn: _busy ? null : _signIn,
        child: _content(store, push: true),
      );
    }
    final selected = store == null ? null : _selected;
    return Scaffold(
      body: GuestSidebarFrame(
        selected: selected,
        onSelected: (product) => setState(() {
          _selected = product;
          _pane = GlobalKey();
        }),
        onSignIn: _busy ? null : _signIn,
        body: store != null && selected != null
            ? NavigatorPopHandler<Object?>(
                onPopWithResult: (_) => _pane.currentState?.maybePop(),
                child: Navigator(
                  key: _pane,
                  onGenerateRoute: (_) => MaterialPageRoute<void>(
                    builder: (_) =>
                        GuestProductPage(product: selected, store: store),
                  ),
                ),
              )
            : _GuestPane(
                key: const ValueKey('guest-home'),
                title: context.l10n.navHome,
                child: _content(store, push: false),
              ),
      ),
    );
  }

  Widget _content(GuestStore? store, {required bool push}) {
    final l = context.l10n;
    if (_busy) return const Center(child: CircularProgressIndicator());
    if (store == null) {
      return Center(
        child: Padding(
          padding: const EdgeInsets.all(AppSpacing.xl),
          child: Column(
            mainAxisSize: MainAxisSize.min,
            children: [
              Text(
                _downloadsBlocked ? l.guestDownloads : l.guestStorageError,
                textAlign: TextAlign.center,
              ),
              const AppGap(AppSpacing.md),
              AppButton.outline(onPressed: _open, child: Text(l.commonRetry)),
            ],
          ),
        ),
      );
    }
    return ListView(
      padding: const EdgeInsets.symmetric(vertical: AppSpacing.sm),
      children: [
        Padding(
          padding: const EdgeInsets.fromLTRB(
            AppSpacing.lg,
            AppSpacing.sm,
            AppSpacing.lg,
            AppSpacing.md,
          ),
          child: Text(l.guestDeviceOnly),
        ),
        if (push)
          for (final product in GuestProduct.values)
            ListTile(
              leading: Icon(product.icon),
              title: Text(product.label(l)),
              trailing: const Icon(AppIcons.forward),
              onTap: () => Navigator.of(context).push<void>(
                MaterialPageRoute(
                  builder: (_) =>
                      GuestProductPage(product: product, store: store),
                ),
              ),
            ),
        GuestLibrary(store: store),
      ],
    );
  }
}

/// The offline home: a titled page with Sign in in the bar on phones.
class _GuestPane extends StatelessWidget {
  const _GuestPane({
    required this.title,
    required this.child,
    this.onSignIn,
    super.key,
  });

  final String title;
  final Widget child;

  /// Shown in the app bar when there is no sidebar to hold it.
  final VoidCallback? onSignIn;

  @override
  Widget build(BuildContext context) {
    final l = context.l10n;
    return Scaffold(
      appBar: AppBar(
        title: Text(title),
        actions: [
          if (onSignIn case final onSignIn?)
            Padding(
              padding: const EdgeInsetsDirectional.only(end: AppSpacing.md),
              child: AppButton.primary(
                key: const ValueKey('guest-sign-in'),
                onPressed: onSignIn,
                child: Text(l.loginSignIn),
              ),
            ),
        ],
      ),
      body: SafeArea(top: false, child: child),
    );
  }
}
