import 'dart:async';

import 'package:cloudflare_turnstile/cloudflare_turnstile.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:flutter/foundation.dart';
import 'package:material_ui/material_ui.dart';

/// Builds the interactive challenge. Each retry passes a new [key], so a
/// failed or expired widget is replaced by a fresh one, never reused.
typedef ChallengeBuilder =
    Widget Function(
      Key key,
      ValueChanged<String> onToken,
      VoidCallback onFailure,
    );

/// The platform's sign-in security check (Cloudflare Turnstile), as the
/// Tuturuuu mobile app runs it before password sign-in and code send.
abstract class SecurityChallenge {
  const SecurityChallenge();

  /// Whether sign-in must carry a token. False only in development builds
  /// without Turnstile configuration, where the local server skips it.
  bool get required;

  /// One fresh, single-use token for the action that asked, or null when the
  /// person cancelled, [cancellation] became true, or the check failed.
  /// Tokens are never cached or handed to a second request.
  Future<String?> obtain(
    BuildContext context, {
    required ValueListenable<bool> cancellation,
  });
}

/// Development builds with no Turnstile configuration.
class DisabledSecurityChallenge extends SecurityChallenge {
  const DisabledSecurityChallenge();

  @override
  bool get required => false;

  @override
  Future<String?> obtain(
    BuildContext context, {
    required ValueListenable<bool> cancellation,
  }) async => null;
}

/// Native Turnstile: an invisible solve first, then, only when Cloudflare
/// wants interaction, a dialog with the widget, Retry and Cancel.
class TurnstileSecurityChallenge extends SecurityChallenge {
  const TurnstileSecurityChallenge({
    required this.siteKey,
    required this.baseUrl,
    this.backgroundTimeout = const Duration(seconds: 8),
    this.giveUpAfter = const Duration(minutes: 3),
    this.backgroundSolver,
    this.challengeBuilder,
  });

  final String siteKey;

  /// The domain registered in the widget's allowed domains.
  final String baseUrl;
  final Duration backgroundTimeout;
  final Duration giveUpAfter;

  @visibleForTesting
  final Future<String?> Function()? backgroundSolver;

  @visibleForTesting
  final ChallengeBuilder? challengeBuilder;

  static const _solveLimit = Duration(seconds: 30);

  @override
  bool get required => true;

  @override
  Future<String?> obtain(
    BuildContext context, {
    required ValueListenable<bool> cancellation,
  }) async {
    if (cancellation.value) return null;
    final background = await untilCancelled(
      (backgroundSolver ?? _invisibleSolve)(),
      cancellation,
      backgroundTimeout,
    );
    if (cancellation.value) return null;
    if (background != null && background.isNotEmpty) return background;
    if (!context.mounted) return null;
    return await showSecurityCheckDialog(
      context,
      builder: challengeBuilder ?? _turnstile,
      cancellation: cancellation,
      giveUpAfter: giveUpAfter,
    );
  }

  Widget _turnstile(
    Key key,
    ValueChanged<String> onToken,
    VoidCallback onFailure,
  ) => LayoutBuilder(
    key: key,
    builder: (context, constraints) {
      // The flexible widget needs 300 px; narrow phones get the compact one.
      final compact = constraints.maxWidth < TurnstileSize.normal.width;
      final dark = Theme.of(context).brightness == Brightness.dark;
      return CloudflareTurnstile(
        key: ValueKey(compact),
        siteKey: siteKey,
        baseUrl: baseUrl,
        options: TurnstileOptions(
          size: compact ? TurnstileSize.compact : TurnstileSize.flexible,
          theme: dark ? TurnstileTheme.dark : TurnstileTheme.light,
        ),
        onTokenReceived: onToken,
        onError: (_) => onFailure(),
        onTimeout: onFailure,
      );
    },
  );

  Future<String?> _invisibleSolve() async {
    final invisible = CloudflareTurnstile.invisible(
      siteKey: siteKey,
      baseUrl: baseUrl,
    );
    // A failed WebView may hang during disposal; never wait for it.
    void retire() {
      try {
        unawaited(invisible.dispose().catchError((Object _) {}));
      } on Object {
        // Already retired.
      }
    }

    var settled = false;
    final pending = invisible.getToken().whenComplete(() => settled = true);
    try {
      return await pending.timeout(_solveLimit);
    } on Object {
      // Cloudflare needs interaction, or the WebView is unavailable.
      return null;
    } finally {
      retire();
      if (!settled) {
        // The plugin ignores dispose while its WebView is still starting.
        unawaited(
          pending
              .then<void>((_) {}, onError: (Object _) {})
              .whenComplete(retire),
        );
      }
    }
  }
}

/// [work]'s value, or null once [cancellation] is true, [limit] passes or
/// [work] fails. A late value is dropped.
@visibleForTesting
Future<String?> untilCancelled(
  Future<String?> work,
  ValueListenable<bool> cancellation,
  Duration limit,
) {
  final completer = Completer<String?>();
  void settle(String? value) {
    if (!completer.isCompleted) completer.complete(value);
  }

  void onCancel() {
    if (cancellation.value) settle(null);
  }

  cancellation.addListener(onCancel);
  final timer = Timer(limit, () => settle(null));
  unawaited(work.then(settle, onError: (Object _) => settle(null)));
  return completer.future.whenComplete(() {
    timer.cancel();
    cancellation.removeListener(onCancel);
  });
}

/// Shows the interactive check until it yields a token or the person
/// cancels (null). It also settles with null on [cancellation] and after
/// [giveUpAfter], so a sign-in never waits on an unanswered check.
Future<String?> showSecurityCheckDialog(
  BuildContext context, {
  required ChallengeBuilder builder,
  required ValueListenable<bool> cancellation,
  Duration giveUpAfter = const Duration(minutes: 3),
}) async {
  if (cancellation.value) return null;
  final navigator = Navigator.of(context);
  final route = DialogRoute<String>(
    context: context,
    barrierDismissible: false,
    builder: (_) => SecurityCheckDialog(builder: builder),
  );
  final result = Completer<String?>();
  void finish(String? token) {
    if (result.isCompleted) return;
    result.complete(token == null || token.isEmpty ? null : token);
  }

  void close() {
    finish(null);
    if (route.isActive) navigator.removeRoute(route);
  }

  void onCancel() {
    if (cancellation.value) close();
  }

  cancellation.addListener(onCancel);
  final timer = Timer(giveUpAfter, close);
  unawaited(navigator.push(route).then(finish, onError: (Object _) => close()));
  try {
    return await result.future;
  } finally {
    timer.cancel();
    cancellation.removeListener(onCancel);
  }
}

class SecurityCheckDialog extends StatefulWidget {
  const SecurityCheckDialog({required this.builder, super.key});

  final ChallengeBuilder builder;

  @override
  State<SecurityCheckDialog> createState() => _SecurityCheckDialogState();
}

class _SecurityCheckDialogState extends State<SecurityCheckDialog> {
  int _attempt = 0;
  bool _failed = false;
  bool _done = false;

  void _finish(String? token) {
    if (_done || !mounted) return;
    _done = true;
    Navigator.of(context).pop(token);
  }

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final attempt = _attempt;
    return AlertDialog(
      key: const Key('securityCheckDialog'),
      title: Text(s.t('securityCheckTitle')),
      content: SingleChildScrollView(
        child: Column(
          mainAxisSize: MainAxisSize.min,
          crossAxisAlignment: CrossAxisAlignment.stretch,
          children: [
            Text(s.t('securityCheckBody')),
            const SizedBox(height: 16),
            ConstrainedBox(
              constraints: const BoxConstraints(minHeight: 72),
              child: Center(
                child: widget.builder(
                  ValueKey('challenge-$attempt'),
                  (token) {
                    // Only the current widget's token counts.
                    if (attempt == _attempt && token.isNotEmpty) {
                      _finish(token);
                    }
                  },
                  () {
                    if (attempt == _attempt && mounted && !_done) {
                      setState(() => _failed = true);
                    }
                  },
                ),
              ),
            ),
            if (_failed) ...[
              const SizedBox(height: 8),
              Semantics(
                liveRegion: true,
                child: Text(
                  s.t('securityCheckFailed'),
                  style: TextStyle(color: Theme.of(context).colorScheme.error),
                ),
              ),
            ],
          ],
        ),
      ),
      actions: [
        TextButton(
          key: const Key('securityCheckCancel'),
          onPressed: () => _finish(null),
          child: Text(s.t('cancel')),
        ),
        if (_failed)
          TextButton(
            key: const Key('securityCheckRetry'),
            onPressed: () => setState(() {
              _failed = false;
              _attempt++;
            }),
            child: Text(s.t('retry')),
          ),
      ],
    );
  }
}
