// Synthetic fixtures only. No real people, accounts, tokens or projects.
import 'dart:async';
import 'dart:convert';

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:supabase_flutter/supabase_flutter.dart';

import 'fakes.dart';

Session syntheticSession(String email) => Session(
  accessToken: 'synthetic-access',
  tokenType: 'bearer',
  user: User(
    id: 'user-$email',
    appMetadata: const {},
    userMetadata: const {},
    aud: 'authenticated',
    email: email,
    createdAt: '2026-01-01T00:00:00Z',
  ),
);

/// In-memory session backend. [pendingAfterHydrate] makes the next sign-in
/// an aal1 session that needs an authenticator code.
class FakeSessionBackend implements SessionBackend {
  Session? session;
  bool pending = false;
  bool pendingAfterHydrate = false;
  bool stillRequiredAfterVerify = false;
  List<String> factors = <String>['factor-1'];
  String validCode = '654321';
  AuthException? verifyError;
  final hydrated = <String>[];
  final challenges = <String>[];
  int refreshes = 0;
  int signOuts = 0;
  final _changes = StreamController<Session?>.broadcast();

  void _set(Session? value) {
    session = value;
    _changes.add(value);
  }

  @override
  Session? get currentSession => session;

  @override
  Stream<Session?> get sessionChanges => _changes.stream;

  @override
  Future<void> hydrate(String refreshToken) async {
    hydrated.add(refreshToken);
    pending = pendingAfterHydrate;
    _set(syntheticSession('p@example.test'));
  }

  @override
  Future<String?> freshAccessToken() async => session?.accessToken;

  @override
  bool needsSecondFactor(Session session) => pending;

  @override
  Future<List<String>> verifiedTotpFactorIds() async => factors;

  @override
  Future<void> challengeAndVerify(String factorId, String code) async {
    challenges.add('challenge-${challenges.length + 1}:$factorId');
    final error = verifyError;
    if (error != null) throw error;
    if (code != validCode) {
      throw const AuthException('Invalid TOTP code', statusCode: '422');
    }
    pending = stillRequiredAfterVerify;
    _set(session);
  }

  @override
  Future<void> refresh() async => refreshes++;

  @override
  Future<void> signOut() async {
    signOuts++;
    pending = false;
    _set(null);
  }
}

final http.Response okSession = FakeBackend.json({
  'session': {'refresh_token': 'synthetic-refresh'},
});

({TuturuuuAuthService auth, FakeSessionBackend session, FakeBackend api})
build({Map<String, http.Response Function()>? routes}) {
  final session = FakeSessionBackend();
  final api = FakeBackend(
    routes ??
        {
          AuthEndpoints.passwordLogin: () => okSession,
          AuthEndpoints.otpSend: () => FakeBackend.json({'success': true}),
          AuthEndpoints.otpVerify: () => okSession,
        },
  );
  final auth = TuturuuuAuthService(
    session: session,
    apiBase: Uri.parse('https://platform.example.test'),
    localeCode: 'vi',
    client: api.client,
    platform: 'android',
  );
  return (auth: auth, session: session, api: api);
}

Map<String, dynamic> bodyOf(http.Request request) =>
    jsonDecode(request.body) as Map<String, dynamic>;

void main() {
  group('security check token', () {
    test('password sign-in sends it with the mobile client fields', () async {
      final t = build();
      await t.auth.passwordLogin('p@example.test', 'pw', captchaToken: 'tk-1');
      expect(bodyOf(t.api.requests.single), {
        'client': 'mobile',
        'locale': 'vi',
        'email': 'p@example.test',
        'password': 'pw',
        'captchaToken': 'tk-1',
      });
    });

    test('code send sends it with the native platform', () async {
      final t = build();
      await t.auth.sendOtp('p@example.test', captchaToken: 'tk-2');
      final body = bodyOf(t.api.requests.single);
      expect(body['captchaToken'], 'tk-2');
      expect(body['platform'], 'android');
      expect(body['signInOnly'], isTrue);
    });

    test('code verify never carries one; missing tokens are omitted', () async {
      final t = build();
      await t.auth.verifyOtp('p@example.test', '123456');
      await t.auth.passwordLogin('p@example.test', 'pw', captchaToken: '');
      await t.auth.sendOtp('p@example.test');
      for (final request in t.api.requests) {
        expect(bodyOf(request).containsKey('captchaToken'), isFalse);
      }
    });
  });

  group('response mapping', () {
    test('only the account_not_found code means an unknown email', () {
      expect(
        mapAuthResponse(
          FakeBackend.json({'code': 'account_not_found', 'error': 'x'}, 404),
        ).failure,
        AuthFailure.accountNotFound,
      );
      expect(
        mapAuthResponse(FakeBackend.json({'error': 'x'}, 404)).failure,
        AuthFailure.invalidCredentials,
      );
    });

    test('rejected check is a security check failure', () {
      expect(
        mapAuthResponse(
          FakeBackend.json({
            'error': 'Turnstile verification is required',
          }, 400),
        ).failure,
        AuthFailure.securityCheck,
      );
      expect(
        mapAuthResponse(
          FakeBackend.json({'error': 'captcha protection: failed'}, 400),
        ).failure,
        AuthFailure.securityCheck,
      );
      expect(
        mapAuthResponse(
          http.Response('', 403, headers: {'x-abuse-challenge': '1'}),
        ).failure,
        AuthFailure.securityCheck,
      );
    });

    test('wrong credentials and rate limits keep their meaning', () {
      expect(
        mapAuthResponse(
          FakeBackend.json({'error': 'Invalid login'}, 400),
        ).failure,
        AuthFailure.invalidCredentials,
      );
      final limited = mapAuthResponse(
        FakeBackend.json({'error': 'x', 'retryAfter': 30}, 429),
      );
      expect(limited.failure, AuthFailure.rateLimited);
      expect(limited.retryAfter, 30);
    });

    test('a rejected check never hydrates a session', () async {
      final t = build(
        routes: {
          AuthEndpoints.passwordLogin: () =>
              FakeBackend.json({'error': 'Turnstile token invalid'}, 400),
        },
      );
      final result = await t.auth.passwordLogin(
        'p@example.test',
        'pw',
        captchaToken: 'expired',
      );
      expect(result.failure, AuthFailure.securityCheck);
      expect(t.session.hydrated, isEmpty);
    });
  });

  group('second step', () {
    test('no factor required: signed in at once', () async {
      final t = build();
      final result = await t.auth.passwordLogin(
        'p@example.test',
        'pw',
        captchaToken: 'tk',
      );
      expect(result.success, isTrue);
      expect(t.session.hydrated, ['synthetic-refresh']);
      expect(t.auth.currentUser?.email, 'p@example.test');
    });

    test('partial session stays hidden from the portal', () async {
      final t = build();
      t.session.pendingAfterHydrate = true;
      final users = <ParentUser?>[];
      final sub = t.auth.userChanges.listen(users.add);
      final result = await t.auth.passwordLogin(
        'p@example.test',
        'pw',
        captchaToken: 'tk',
      );
      await pumpEventQueue();
      expect(result.secondFactor, isTrue);
      expect(result.success, isFalse);
      expect(t.auth.currentUser, isNull);
      expect(await t.auth.accessToken(), isNull);
      expect(t.auth.pendingSecondFactorEmail, 'p@example.test');
      expect(users, [null]);
      await sub.cancel();
    });

    test('each attempt opens a fresh challenge', () async {
      final t = build();
      t.session.pendingAfterHydrate = true;
      await t.auth.verifyOtp('p@example.test', '123456');
      final users = <ParentUser?>[];
      final sub = t.auth.userChanges.listen(users.add);

      final wrong = await t.auth.verifySecondFactor('000000');
      expect(wrong.failure, AuthFailure.mfaInvalidCode);
      expect(t.auth.currentUser, isNull);

      final right = await t.auth.verifySecondFactor('654321');
      await pumpEventQueue();
      expect(right.success, isTrue);
      expect(t.session.challenges, [
        'challenge-1:factor-1',
        'challenge-2:factor-1',
      ]);
      expect(t.auth.currentUser?.email, 'p@example.test');
      expect(users.last?.email, 'p@example.test');
      await sub.cancel();
    });

    test('rate limited code keeps the partial session', () async {
      final t = build();
      t.session.pendingAfterHydrate = true;
      await t.auth.passwordLogin('p@example.test', 'pw', captchaToken: 'tk');
      t.session.verifyError = const AuthException(
        'Too many requests',
        statusCode: '429',
      );
      final result = await t.auth.verifySecondFactor('654321');
      expect(result.failure, AuthFailure.rateLimited);
      expect(t.session.signOuts, 0);
      expect(t.auth.pendingSecondFactorEmail, 'p@example.test');
    });

    test('no authenticator app factor: refused and signed out', () async {
      final t = build();
      t.session
        ..pendingAfterHydrate = true
        ..factors = [];
      final result = await t.auth.passwordLogin(
        'p@example.test',
        'pw',
        captchaToken: 'tk',
      );
      expect(result.failure, AuthFailure.mfaRequired);
      expect(t.session.signOuts, 1);
      expect(t.session.session, isNull);
    });

    test(
      'policy still unmet after the code: refreshed, then signed out',
      () async {
        final t = build();
        t.session
          ..pendingAfterHydrate = true
          ..stillRequiredAfterVerify = true;
        await t.auth.passwordLogin('p@example.test', 'pw', captchaToken: 'tk');
        final result = await t.auth.verifySecondFactor('654321');
        expect(t.session.refreshes, 1);
        expect(result.failure, AuthFailure.mfaRequired);
        expect(t.session.signOuts, 1);
        expect(t.auth.currentUser, isNull);
      },
    );

    test('cancel revokes the partial session', () async {
      final t = build();
      t.session.pendingAfterHydrate = true;
      await t.auth.passwordLogin('p@example.test', 'pw', captchaToken: 'tk');
      await t.auth.cancelSecondFactor();
      expect(t.session.signOuts, 1);
      expect(t.auth.pendingSecondFactorEmail, isNull);
      expect(
        (await t.auth.verifySecondFactor('654321')).failure,
        AuthFailure.sessionLost,
      );
    });

    test('startup discards only an incomplete session', () async {
      final partial = build();
      partial.session.pendingAfterHydrate = true;
      await partial.auth.passwordLogin('p@example.test', 'pw');
      await partial.auth.discardIncompleteSession();
      expect(partial.session.signOuts, 1);

      final complete = build();
      await complete.auth.passwordLogin('p@example.test', 'pw');
      await complete.auth.discardIncompleteSession();
      expect(complete.session.signOuts, 0);
      expect(complete.auth.currentUser, isNotNull);
    });
  });
}
