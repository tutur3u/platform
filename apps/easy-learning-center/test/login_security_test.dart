// Synthetic fixtures only. No real people, accounts or security check keys.

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:material_ui/material_ui.dart';

import 'app_test.dart' show pumpApp, twoChildren;
import 'fakes.dart';

Future<void> enterPassword(WidgetTester tester, String email) async {
  await tester.enterText(find.byKey(const Key('emailField')), email);
  await tester.enterText(find.byKey(const Key('passwordField')), 'pw');
}

Future<void> submit(WidgetTester tester) async {
  await tester.tap(find.byKey(const Key('submitButton')));
  await tester.pumpAndSettle();
}

void main() {
  testWidgets('password sign-in carries a fresh token on every attempt', (
    tester,
  ) async {
    final auth = FakeAuth()
      ..nextResult = const AuthResult.failed(AuthFailure.securityCheck);
    final challenge = FakeChallenge();
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      challenge: challenge,
    );
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    expect(find.textContaining('expired or was not accepted'), findsOneWidget);

    auth.nextResult = const AuthResult.ok();
    await submit(tester);
    expect(auth.tokens, ['synthetic-check-1', 'synthetic-check-2']);
    expect(challenge.issued, 2);
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('code send is checked; code verify is not', (tester) async {
    final auth = FakeAuth();
    final challenge = FakeChallenge();
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      challenge: challenge,
    );
    await tester.tap(find.text('Email me a sign-in code instead'));
    await tester.pump();
    await tester.enterText(
      find.byKey(const Key('emailField')),
      'p@example.test',
    );
    await submit(tester);
    await tester.enterText(find.byKey(const Key('codeField')), '123456');
    await submit(tester);
    expect(auth.calls, ['send:p@example.test', 'verify:p@example.test:123456']);
    expect(auth.tokens, ['synthetic-check-1']);
    expect(challenge.issued, 1);
  });

  testWidgets('cancelling the check sends nothing and allows a retry', (
    tester,
  ) async {
    final auth = FakeAuth();
    final challenge = FakeChallenge()..hold = true;
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      challenge: challenge,
    );
    await enterPassword(tester, 'p@example.test');
    await tester.tap(find.byKey(const Key('submitButton')));
    await tester.pump();
    expect(find.text('Running a quick security check…'), findsOneWidget);
    await tester.tap(find.byKey(const Key('cancelCheck')));
    await tester.pumpAndSettle();
    expect(auth.calls, isEmpty);
    expect(find.textContaining('Nothing was sent'), findsOneWidget);

    challenge.hold = false;
    await submit(tester);
    expect(auth.tokens, ['synthetic-check-1']);
  });

  testWidgets('a failed check never submits without a token', (tester) async {
    final auth = FakeAuth();
    final challenge = FakeChallenge()..failures.add(null);
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      challenge: challenge,
    );
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    expect(auth.calls, isEmpty);
    expect(find.textContaining('could not finish'), findsOneWidget);
  });

  testWidgets('development build without Turnstile submits without token', (
    tester,
  ) async {
    final auth = FakeAuth();
    final challenge = FakeChallenge(required: false)..failures.add(null);
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      challenge: challenge,
    );
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    expect(auth.tokens, [null]);
  });

  testWidgets('second step keeps the portal closed until the code works', (
    tester,
  ) async {
    final auth = FakeAuth()..requireSecondFactor = true;
    await pumpApp(tester, auth: auth, backend: twoChildren());
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    expect(find.text('Two-step verification'), findsOneWidget);
    expect(find.textContaining('p@example.test'), findsOneWidget);
    expect(find.text('Reading'), findsNothing);
    expect(auth.currentUser, isNull);

    await tester.enterText(find.byKey(const Key('mfaCodeField')), '000000');
    await submit(tester);
    expect(find.textContaining('That code did not work'), findsOneWidget);
    expect(find.text('Reading'), findsNothing);

    await tester.enterText(find.byKey(const Key('mfaCodeField')), '654321');
    await submit(tester);
    expect(auth.calls, ['password:p@example.test', 'mfa:000000', 'mfa:654321']);
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('second step in Vietnamese', (tester) async {
    final auth = FakeAuth()..requireSecondFactor = true;
    await pumpApp(
      tester,
      auth: auth,
      backend: twoChildren(),
      locale: const Locale('vi'),
    );
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    expect(find.text('Xác minh hai bước'), findsOneWidget);
    expect(find.text('Hủy và đăng xuất'), findsOneWidget);
    await tester.enterText(find.byKey(const Key('mfaCodeField')), '111111');
    await submit(tester);
    expect(find.textContaining('Mã không đúng'), findsOneWidget);
  });

  testWidgets('cancelling the second step signs out; next account is clean', (
    tester,
  ) async {
    final auth = FakeAuth()..requireSecondFactor = true;
    await pumpApp(tester, auth: auth, backend: twoChildren());
    await enterPassword(tester, 'a@example.test');
    await submit(tester);
    await tester.tap(find.byKey(const Key('mfaCancel')));
    await tester.pumpAndSettle();
    expect(auth.calls.last, 'mfaCancel');
    expect(auth.signOuts, 1);
    expect(auth.pendingSecondFactorEmail, isNull);
    expect(find.text('Two-step verification'), findsNothing);
    expect(find.byKey(const Key('passwordField')), findsOneWidget);
    // The first account's password is not kept for the next one.
    expect(
      tester
          .widget<TextFormField>(find.byKey(const Key('passwordField')))
          .controller!
          .text,
      isEmpty,
    );

    auth.requireSecondFactor = false;
    await enterPassword(tester, 'b@example.test');
    await submit(tester);
    expect(auth.currentUser?.email, 'b@example.test');
    expect(auth.calls.where((c) => c.startsWith('mfa:')), isEmpty);
    expect(find.text('Reading'), findsOneWidget);
  });

  testWidgets('an unsupported second step returns to sign-in with guidance', (
    tester,
  ) async {
    final auth = FakeAuth()
      ..requireSecondFactor = true
      ..nextMfaFailure = const AuthResult.failed(AuthFailure.mfaRequired);
    await pumpApp(tester, auth: auth, backend: twoChildren());
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    await tester.enterText(find.byKey(const Key('mfaCodeField')), '654321');
    await submit(tester);
    expect(
      find.textContaining('Finish it in the Tuturuuu app'),
      findsOneWidget,
    );
    expect(find.byKey(const Key('passwordField')), findsOneWidget);
    expect(find.text('Reading'), findsNothing);
  });

  testWidgets('second step rate limit is shown', (tester) async {
    final auth = FakeAuth()
      ..requireSecondFactor = true
      ..nextMfaFailure = const AuthResult.failed(
        AuthFailure.rateLimited,
        retryAfter: 45,
      );
    await pumpApp(tester, auth: auth, backend: twoChildren());
    await enterPassword(tester, 'p@example.test');
    await submit(tester);
    await tester.enterText(find.byKey(const Key('mfaCodeField')), '654321');
    await submit(tester);
    expect(find.textContaining('45 seconds'), findsOneWidget);
    expect(find.text('Two-step verification'), findsOneWidget);
  });
}
