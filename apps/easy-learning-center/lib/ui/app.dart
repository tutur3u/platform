import 'dart:async';

import 'package:cupertino_ui/cupertino_ui.dart'
    show GlobalCupertinoLocalizations;
import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/state/parent_controller.dart';
import 'package:easy_learning_center/ui/home_page.dart';
import 'package:easy_learning_center/ui/login_page.dart';
import 'package:easy_learning_center/ui/theme.dart';
import 'package:flutter_localizations/flutter_localizations.dart'
    show GlobalWidgetsLocalizations;
import 'package:material_ui/material_ui.dart';

typedef ParentApiFactory = ParentApi Function(AuthService auth);

class EasyApp extends StatefulWidget {
  const EasyApp({
    required this.auth,
    required this.challenge,
    required this.apiFactory,
    this.missingConfig = const [],
    this.locale,
    super.key,
  });

  final AuthService auth;

  /// The sign-in security check run before password and code-send.
  final SecurityChallenge challenge;
  final ParentApiFactory apiFactory;
  final List<String> missingConfig;
  final Locale? locale;

  @override
  State<EasyApp> createState() => _EasyAppState();
}

class _EasyAppState extends State<EasyApp> {
  late ParentUser? _user = widget.auth.currentUser;
  ParentController? _controller;
  StreamSubscription<ParentUser?>? _sub;
  late Locale? _locale = widget.locale;

  @override
  void initState() {
    super.initState();
    _sub = widget.auth.userChanges.listen(
      _onUser,
      // A refresh that could not reach the server arrives as a stream error.
      // The session is unchanged, so there is nothing to do.
      onError: (Object _) {},
    );
  }

  void _onUser(ParentUser? user) {
    if (!mounted || user?.id == _user?.id) {
      if (mounted && user != _user) setState(() => _user = user);
      return;
    }
    // A different account (or none): discard every prior account's data.
    _controller?.dispose();
    _controller = null;
    setState(() => _user = user);
  }

  ParentController _controllerFor(ParentUser user) =>
      _controller ??= ParentController(
        api: widget.apiFactory(widget.auth),
        onSessionLost: _signOut,
      );

  Future<void> _signOut() async {
    _controller?.dispose();
    _controller = null;
    if (mounted) setState(() => _user = null);
    await widget.auth.signOut();
  }

  @override
  void dispose() {
    unawaited(_sub?.cancel());
    _controller?.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    final user = _user;
    return MaterialApp(
      onGenerateTitle: (context) => AppStrings.of(context).t('appName'),
      debugShowCheckedModeBanner: false,
      theme: EasyTheme.light(),
      darkTheme: EasyTheme.dark(),
      locale: _locale,
      supportedLocales: AppStrings.supportedLocales,
      localizationsDelegates: const [
        AppStrings.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
      ],
      home: Builder(
        builder: (context) {
          if (user == null) {
            return LoginPage(
              auth: widget.auth,
              challenge: widget.challenge,
              configError: widget.missingConfig.isEmpty
                  ? null
                  : AppStrings.of(context).t('configMissing', {
                      'names': widget.missingConfig.join(', '),
                    }),
            );
          }
          return HomePage(
            key: ValueKey(user.id),
            user: user,
            controller: _controllerFor(user),
            onSignOut: _signOut,
            onLocale: (locale) => setState(() => _locale = locale),
          );
        },
      ),
    );
  }
}
