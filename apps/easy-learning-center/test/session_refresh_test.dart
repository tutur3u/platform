// Synthetic fixtures only. No real people, accounts, tokens or projects.
//
// Runs the real gotrue client against a fake server, so these cover how it
// reports refresh failures and not only how this app reacts to them.
import 'dart:async';
import 'dart:convert';

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:easy_learning_center/state/parent_controller.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:http/http.dart' as http;
import 'package:http/testing.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

import 'fakes.dart';

/// Required-MFA policy as the platform writes it to app metadata.
const Map<String, Object?> requiredMfa = {
  'tuturuuu_required_mfa': {'required': true, 'verifiedAfter': 1},
};

Map<String, Object?> sessionJson({
  required bool expired,
  required String aal,
  Map<String, Object?> appMetadata = const {},
}) {
  final now = DateTime.now().millisecondsSinceEpoch ~/ 1000;
  String part(Object value) =>
      base64Url.encode(utf8.encode(jsonEncode(value))).replaceAll('=', '');
  final claims = part({
    'sub': 'user-1',
    'exp': expired ? now - 3600 : now + 3600,
    'aal': aal,
    'session_id': 'session-1',
    'amr': [
      {'method': 'password', 'timestamp': now - 7200},
      if (aal == 'aal2') {'method': 'totp', 'timestamp': now - 7100},
    ],
  });
  final header = part({'alg': 'HS256', 'typ': 'JWT'});
  return {
    'access_token': '$header.$claims.c3ludGhldGlj',
    'token_type': 'bearer',
    'expires_in': 3600,
    'refresh_token': 'synthetic-refresh',
    'user': {
      'id': 'user-1',
      'aud': 'authenticated',
      'email': 'p@example.test',
      'app_metadata': appMetadata,
      'user_metadata': <String, Object?>{},
      'created_at': '2026-01-01T00:00:00Z',
    },
  };
}

typedef Harness = ({
  GoTrueClient client,
  SupabaseSessionBackend backend,
  TuturuuuAuthService auth,
  List<String> paths,
});

/// The state right after a cold start: [stored] restored, not yet refreshed.
Future<Harness> coldStart({
  required Map<String, Object?> stored,
  required Future<http.Response> Function() onRefresh,
}) async {
  final paths = <String>[];
  final client = GoTrueClient(
    url: 'https://auth.example.test',
    autoRefreshToken: false,
    httpClient: MockClient((request) {
      paths.add(request.url.path);
      return request.url.path == '/token'
          ? onRefresh()
          : Future.value(http.Response('', 204));
    }),
  );
  // Refresh failures are also reported on the stream.
  final sub = client.onAuthStateChange.listen((_) {}, onError: (Object _) {});
  addTearDown(sub.cancel);
  await client.setInitialSession(jsonEncode(stored));
  final backend = SupabaseSessionBackend(client);
  final auth = TuturuuuAuthService(
    session: backend,
    apiBase: Uri.parse('https://platform.example.test'),
    localeCode: 'en',
    client: MockClient((_) async => http.Response('', 500)),
    platform: 'android',
  );
  return (client: client, backend: backend, auth: auth, paths: paths);
}

Future<http.Response> offline() =>
    Future.error(http.ClientException('Failed host lookup'));

Future<http.Response> refused() async => FakeBackend.json({
  'code': 'refresh_token_not_found',
  'message': 'Invalid Refresh Token',
}, 400);

/// Runs [future] through gotrue's retry back-off on the fake clock.
Future<({T? value, Object? error})> settle<T>(
  WidgetTester tester,
  Future<T> future,
) async {
  ({T? value, Object? error})? outcome;
  unawaited(
    future.then(
      (value) => outcome = (value: value, error: null),
      onError: (Object error) => outcome = (value: null, error: error),
    ),
  );
  await tester.pump(const Duration(minutes: 1));
  expect(outcome, isNotNull, reason: 'did not finish');
  return outcome!;
}

void main() {
  group('expired token while offline', () {
    testWidgets('the backend reports unreachable and keeps the session', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(expired: true, aal: 'aal1'),
        onRefresh: offline,
      );
      final result = await settle(tester, t.backend.freshAccessToken());
      expect(result.error, isA<SessionUnreachable>());
      expect(t.client.currentSession, isNotNull);
    });

    testWidgets('a server error on refresh also keeps the session', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(expired: true, aal: 'aal1'),
        onRefresh: () async => http.Response('', 503),
      );
      final result = await settle(tester, t.backend.freshAccessToken());
      expect(result.error, isA<SessionUnreachable>());
      expect(t.client.currentSession, isNotNull);
    });

    testWidgets('loading data shows offline and never signs out', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(expired: true, aal: 'aal1'),
        onRefresh: offline,
      );
      final api = FakeBackend({});
      var sessionLost = 0;
      final controller = ParentController(
        api: ParentApi(
          apiBase: Uri.parse('https://api.example.test'),
          token: t.auth.accessToken,
          client: api.client,
        ),
        onSessionLost: () async => sessionLost++,
      );
      addTearDown(controller.dispose);
      await settle(tester, controller.refresh());
      expect(controller.failure, ApiFailure.offline);
      expect(sessionLost, 0);
      expect(api.requests, isEmpty);
      expect(t.client.currentSession, isNotNull);
      expect(t.auth.currentUser?.id, 'user-1');
    });

    testWidgets('a refused refresh still ends the session', (tester) async {
      final t = await coldStart(
        stored: sessionJson(expired: true, aal: 'aal1'),
        onRefresh: refused,
      );
      final result = await settle(tester, t.auth.accessToken());
      expect(result.error, isNull);
      expect(result.value, isNull);
      expect(t.client.currentSession, isNull);
    });
  });

  group('cold start under required MFA', () {
    testWidgets('an expired verified session is refreshed and kept', (
      tester,
    ) async {
      final fresh = sessionJson(
        expired: false,
        aal: 'aal2',
        appMetadata: requiredMfa,
      );
      final t = await coldStart(
        stored: sessionJson(
          expired: true,
          aal: 'aal2',
          appMetadata: requiredMfa,
        ),
        onRefresh: () async => FakeBackend.json(fresh),
      );
      await settle(tester, t.auth.discardIncompleteSession());
      expect(t.paths, ['/token']);
      expect(t.auth.currentUser?.id, 'user-1');
      final token = await settle(tester, t.auth.accessToken());
      expect(token.value, fresh['access_token']);
    });

    testWidgets('a refresh without the second step is still blocked', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(
          expired: true,
          aal: 'aal1',
          appMetadata: requiredMfa,
        ),
        onRefresh: () async => FakeBackend.json(
          sessionJson(expired: false, aal: 'aal1', appMetadata: requiredMfa),
        ),
      );
      await settle(tester, t.auth.discardIncompleteSession());
      expect(t.paths, ['/token', '/logout']);
      expect(t.client.currentSession, isNull);
      expect(t.auth.currentUser, isNull);
      expect((await settle(tester, t.auth.accessToken())).value, isNull);
    });

    testWidgets('an unexpired partial session is ended without a refresh', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(
          expired: false,
          aal: 'aal1',
          appMetadata: requiredMfa,
        ),
        onRefresh: offline,
      );
      expect((await settle(tester, t.auth.accessToken())).value, isNull);
      await settle(tester, t.auth.discardIncompleteSession());
      expect(t.paths, ['/logout']);
      expect(t.client.currentSession, isNull);
    });

    for (final (name, onRefresh) in [
      ('offline', offline),
      ('a hung connection', () => Completer<http.Response>().future),
    ]) {
      testWidgets('$name keeps the session but not portal access', (
        tester,
      ) async {
        final t = await coldStart(
          stored: sessionJson(
            expired: true,
            aal: 'aal2',
            appMetadata: requiredMfa,
          ),
          onRefresh: onRefresh,
        );
        final start = await settle(tester, t.auth.discardIncompleteSession());
        expect(start.error, isNull);
        expect(t.client.currentSession, isNotNull);
        expect(t.auth.currentUser, isNull);
        final token = await settle(tester, t.auth.accessToken());
        expect(token.value, isNull);
        expect(token.error, isA<SessionUnreachable>());
      });
    }

    testWidgets('a policy turned on since the last refresh is enforced', (
      tester,
    ) async {
      final t = await coldStart(
        stored: sessionJson(expired: true, aal: 'aal1'),
        onRefresh: () async => FakeBackend.json(
          sessionJson(expired: false, aal: 'aal1', appMetadata: requiredMfa),
        ),
      );
      final token = await settle(tester, t.auth.accessToken());
      expect(token.error, isNull);
      expect(token.value, isNull);
      expect(t.auth.currentUser, isNull);
    });
  });
}
