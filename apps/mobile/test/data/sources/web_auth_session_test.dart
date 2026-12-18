import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/platform/device_platform.dart';
import 'package:mobile/data/sources/oauth_url_launcher.dart';
import 'package:mobile/data/sources/web_auth_session.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

class _MockGoTrueClient extends Mock implements GoTrueClient {}

class _FakeSession implements WebAuthSession {
  _FakeSession(this.reply);

  final Future<Uri?> Function() reply;
  final calls = <(Uri, String, String)>[];

  @override
  Future<Uri?> authenticate({
    required Uri url,
    required String allowedHost,
    required String callbackScheme,
  }) {
    calls.add((url, allowedHost, callbackScheme));
    return reply();
  }
}

class _Platform implements DevicePlatform {
  const _Platform({this.ios = false});

  final bool ios;

  @override
  bool get isAndroid => !ios;

  @override
  bool get isIOS => ios;
}

const _host = 'project.supabase.co';
const _redirect = 'com.tuturuuu.app.mobile://login-callback';
final Uri _authorize = Uri.parse(
  'https://$_host/auth/v1/authorize?provider=google',
);
final Uri _callback = Uri.parse('$_redirect?code=abc');

void main() {
  TestWidgetsFlutterBinding.ensureInitialized();

  group('WebAuthSession', () {
    const channel = MethodChannel('mobile/web_auth_session');
    final messenger =
        TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger;
    late List<MethodCall> calls;

    void reply(Object? Function(MethodCall call) handler) {
      calls = [];
      messenger.setMockMethodCallHandler(channel, (call) async {
        calls.add(call);
        return handler(call);
      });
    }

    tearDown(() => messenger.setMockMethodCallHandler(channel, null));

    Future<Uri?> run(Uri url) => const WebAuthSession().authenticate(
      url: url,
      allowedHost: _host,
      callbackScheme: 'com.tuturuuu.app.mobile',
    );

    test('returns the callback on the app scheme', () async {
      reply((_) => _callback.toString());
      expect(await run(_authorize), _callback);
      expect(calls.single.arguments, {
        'url': _authorize.toString(),
        'allowedHost': _host,
        'callbackScheme': 'com.tuturuuu.app.mobile',
      });
    });

    test('closing the sheet returns null', () async {
      reply((_) => throw PlatformException(code: 'canceled'));
      expect(await run(_authorize), isNull);
    });

    test('refuses a start URL off the auth host or without https', () async {
      reply((_) => _callback.toString());
      for (final url in [
        Uri.parse('https://evil.example/auth/v1/authorize'),
        Uri.parse('http://$_host/auth/v1/authorize'),
      ]) {
        await expectLater(run(url), throwsA(isA<PlatformException>()));
      }
      expect(calls, isEmpty);
    });

    test('refuses a callback on another scheme', () async {
      reply((_) => 'https://evil.example/?code=abc');
      await expectLater(run(_authorize), throwsA(isA<PlatformException>()));
    });

    test('drops native message and details from failures', () async {
      reply(
        (_) => throw PlatformException(
          code: 'failed',
          message: 'code=abc',
          details: 'verifier',
        ),
      );
      await expectLater(
        run(_authorize),
        throwsA(
          isA<PlatformException>()
              .having((e) => e.code, 'code', 'failed')
              .having((e) => e.message, 'message', isNull)
              .having((e) => e.details, 'details', isNull),
        ),
      );
    });
  });

  group('SupabaseOAuthUrlLauncher on iOS', () {
    late _MockGoTrueClient auth;

    setUpAll(() => registerFallbackValue(Uri()));

    setUp(() {
      auth = _MockGoTrueClient();
      when(
        () => auth.getOAuthSignInUrl(
          provider: OAuthProvider.google,
          redirectTo: _redirect,
          queryParams: const {'prompt': 'consent'},
        ),
      ).thenAnswer(
        (_) async => OAuthResponse(
          provider: OAuthProvider.google,
          url: _authorize.toString(),
        ),
      );
    });

    Future<OAuthLaunchOutcome> launch(WebAuthSession session) =>
        SupabaseOAuthUrlLauncher(
          devicePlatform: const _Platform(ios: true),
          webAuthSession: session,
          authHost: _host,
        ).launchProviderSignIn(
          authClient: auth,
          provider: OAuthProvider.google,
          redirectTo: _redirect,
          queryParams: const {'prompt': 'consent'},
        );

    test('exchanges the returned code for a session', () async {
      when(() => auth.getSessionFromUrl(_callback)).thenAnswer(
        (_) async => AuthSessionUrlResponse(
          session: Session(
            accessToken: 'a',
            tokenType: 'bearer',
            user: const User(
              id: 'u',
              appMetadata: {},
              userMetadata: {},
              aud: 'authenticated',
              createdAt: '',
            ),
          ),
          redirectType: null,
        ),
      );
      final session = _FakeSession(() async => _callback);

      expect(await launch(session), OAuthLaunchOutcome.signedIn);
      expect(session.calls.single, (
        _authorize,
        _host,
        'com.tuturuuu.app.mobile',
      ));
      verify(() => auth.getSessionFromUrl(_callback)).called(1);
    });

    test('closing the sheet creates no session and no error', () async {
      expect(
        await launch(_FakeSession(() async => null)),
        OAuthLaunchOutcome.cancelled,
      );
      verifyNever(() => auth.getSessionFromUrl(any()));
    });

    test('a refused exchange fails the sign-in', () async {
      when(
        () => auth.getSessionFromUrl(_callback),
      ).thenThrow(const AuthException('invalid flow state'));

      await expectLater(
        launch(_FakeSession(() async => _callback)),
        throwsA(isA<AuthException>()),
      );
    });
  });
}
