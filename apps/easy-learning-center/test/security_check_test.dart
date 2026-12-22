// Synthetic fixtures only. No real security check keys or tokens.
import 'dart:async';
import 'dart:convert';

import 'package:cupertino_ui/cupertino_ui.dart'
    show GlobalCupertinoLocalizations;
import 'package:easy_learning_center/auth/required_mfa_policy.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/config/env.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:flutter_localizations/flutter_localizations.dart'
    show GlobalWidgetsLocalizations;
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// A stand-in for the Turnstile widget: buttons that yield a token or fail.
Widget fakeWidget(
  Key key,
  ValueChanged<String> onToken,
  VoidCallback onFailure,
) => Row(
  key: key,
  mainAxisSize: MainAxisSize.min,
  children: [
    TextButton(
      key: const Key('solve'),
      onPressed: () => onToken('token-for-$key'),
      child: const Text('solve'),
    ),
    TextButton(
      key: const Key('fail'),
      onPressed: onFailure,
      child: const Text('fail'),
    ),
  ],
);

class Harness {
  Future<String?>? result;
  final ValueNotifier<bool> cancel = ValueNotifier(false);
}

Future<Harness> openCheck(
  WidgetTester tester, {
  Future<String?> Function()? background,
  Locale locale = const Locale('en'),
}) async {
  final harness = Harness();
  final challenge = TurnstileSecurityChallenge(
    siteKey: 'synthetic-site-key',
    baseUrl: 'https://check.example.test',
    backgroundTimeout: const Duration(milliseconds: 50),
    backgroundSolver: background ?? () async => null,
    challengeBuilder: fakeWidget,
  );
  await tester.pumpWidget(
    MaterialApp(
      locale: locale,
      supportedLocales: AppStrings.supportedLocales,
      localizationsDelegates: const [
        AppStrings.delegate,
        GlobalMaterialLocalizations.delegate,
        GlobalCupertinoLocalizations.delegate,
        GlobalWidgetsLocalizations.delegate,
      ],
      home: Builder(
        builder: (context) => TextButton(
          onPressed: () => harness.result = challenge.obtain(
            context,
            cancellation: harness.cancel,
          ),
          child: const Text('start'),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
  await tester.tap(find.text('start'));
  await tester.pump(const Duration(milliseconds: 100));
  await tester.pumpAndSettle();
  return harness;
}

String jwt(Map<String, Object?> claims) {
  final payload = base64Url.encode(utf8.encode(jsonEncode(claims)));
  return 'e30.${payload.replaceAll('=', '')}.sig';
}

Session policySession(Map<String, Object?> metadata, Map<String, Object?> c) =>
    Session(
      accessToken: jwt(c),
      tokenType: 'bearer',
      user: User(
        id: 'user-1',
        appMetadata: metadata,
        userMetadata: const {},
        aud: 'authenticated',
        createdAt: '2026-01-01T00:00:00Z',
      ),
    );

void main() {
  testWidgets('background solve skips the dialog', (tester) async {
    final harness = await openCheck(tester, background: () async => 'quiet');
    expect(find.byKey(const Key('securityCheckDialog')), findsNothing);
    expect(await harness.result, 'quiet');
  });

  testWidgets('retry replaces the failed challenge with a new one', (
    tester,
  ) async {
    final harness = await openCheck(tester);
    expect(find.text('Security check'), findsOneWidget);
    await tester.tap(find.byKey(const Key('fail')));
    await tester.pump();
    expect(find.textContaining('could not finish'), findsOneWidget);
    await tester.tap(find.byKey(const Key('securityCheckRetry')));
    await tester.pump();
    await tester.tap(find.byKey(const Key('solve')));
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('securityCheckDialog')), findsNothing);
    expect(await harness.result, contains('challenge-1'));
  });

  testWidgets('cancel button and cancellation both yield no token', (
    tester,
  ) async {
    final first = await openCheck(tester);
    await tester.tap(find.byKey(const Key('securityCheckCancel')));
    await tester.pumpAndSettle();
    expect(await first.result, isNull);

    final second = await openCheck(tester);
    second.cancel.value = true;
    await tester.pumpAndSettle();
    expect(find.byKey(const Key('securityCheckDialog')), findsNothing);
    expect(await second.result, isNull);
  });

  testWidgets('dialog is localized in Vietnamese', (tester) async {
    final harness = await openCheck(tester, locale: const Locale('vi'));
    expect(find.text('Kiểm tra bảo mật'), findsOneWidget);
    await tester.tap(find.text('Hủy'));
    await tester.pumpAndSettle();
    expect(await harness.result, isNull);
  });

  test('a late background token is dropped after cancellation', () async {
    final cancel = ValueNotifier(false);
    final late = Completer<String?>();
    final pending = untilCancelled(
      late.future,
      cancel,
      const Duration(minutes: 1),
    );
    cancel.value = true;
    late.complete('late-token');
    expect(await pending, isNull);
  });

  test('release requires the security check configuration', () {
    final missing = Env.missingFor(
      supabaseUrl: 'https://db.example.test',
      supabasePublishableKey: 'synthetic',
      apiBaseUrl: 'https://platform.example.test',
      turnstileSiteKey: '',
      turnstileBaseUrl: 'http://check.example.test',
    );
    expect(missing, ['TURNSTILE_SITE_KEY', 'TURNSTILE_BASE_URL']);
    expect(
      Env.missingFor(
        supabaseUrl: 'https://db.example.test',
        supabasePublishableKey: 'synthetic',
        apiBaseUrl: 'https://platform.example.test',
        turnstileSiteKey: 'synthetic-site-key',
        turnstileBaseUrl: 'https://check.example.test',
      ),
      isEmpty,
    );
  });

  test('required-MFA policy keeps the portal closed until a fresh factor', () {
    final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
    const policy = {
      'tuturuuu_required_mfa': {'required': true, 'verifiedAfter': 100},
    };
    expect(requiresAccountMfa(policySession(const {}, const {})), isFalse);
    expect(
      requiresAccountMfa(
        policySession(policy, {'exp': now + 600, 'aal': 'aal1'}),
      ),
      isTrue,
    );
    expect(
      requiresAccountMfa(
        policySession(policy, {
          'exp': now + 600,
          'aal': 'aal2',
          'session_id': 's-1',
          'amr': [
            {'method': 'totp', 'timestamp': now - 5},
          ],
        }),
      ),
      isFalse,
    );
  });
}
