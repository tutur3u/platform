import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:flutter/foundation.dart' show immutable;
import 'package:http/http.dart' as http;
import 'package:supabase_flutter/supabase_flutter.dart';

/// The signed-in Tuturuuu parent.
@immutable
class ParentUser {
  const ParentUser({required this.id, this.email});

  final String id;
  final String? email;

  @override
  bool operator ==(Object other) =>
      other is ParentUser && other.id == id && other.email == email;

  @override
  int get hashCode => Object.hash(id, email);
}

enum AuthFailure {
  invalidCredentials,

  /// No account uses this email. The center provides accounts; the app never
  /// creates one.
  accountNotFound,
  rateLimited,

  /// The platform rejected or did not receive a security check token.
  securityCheck,

  /// The account needs a second step this app cannot complete (no verified
  /// authenticator app, enrollment pending, or a fresh primary sign-in).
  mfaRequired,

  /// The authenticator code was wrong or expired.
  mfaInvalidCode,

  /// The partial session for the second step is gone.
  sessionLost,
  offline,
  unknown,
}

class AuthResult {
  const AuthResult.ok()
    : failure = null,
      retryAfter = null,
      secondFactor = false;

  /// Primary sign-in worked, but the portal stays closed until the account's
  /// authenticator code is verified with [AuthService.verifySecondFactor].
  const AuthResult.secondFactor()
    : failure = null,
      retryAfter = null,
      secondFactor = true;

  const AuthResult.failed(AuthFailure this.failure, {this.retryAfter})
    : secondFactor = false;

  final AuthFailure? failure;
  final int? retryAfter;
  final bool secondFactor;

  bool get success => failure == null && !secondFactor;
}

/// Native Tuturuuu sign-in, as used by apps/mobile.
abstract class AuthService {
  /// The parent whose session is complete. Null while a second step is
  /// pending, so the portal never opens on a partial session.
  ParentUser? get currentUser;
  Stream<ParentUser?> get userChanges;

  /// Email of the account waiting for its second step, if any.
  String? get pendingSecondFactorEmail;

  /// Current access token for Bearer requests, refreshed when expired. Null
  /// means the session is gone or incomplete. Throws [SessionUnreachable] when
  /// an expired session could not be refreshed for network reasons.
  Future<String?> accessToken();

  /// [captchaToken] is a single-use security check token. Each attempt
  /// needs a fresh one; tokens are never cached or reused.
  Future<AuthResult> passwordLogin(
    String email,
    String password, {
    String? captchaToken,
  });
  Future<AuthResult> sendOtp(String email, {String? captchaToken});
  Future<AuthResult> verifyOtp(String email, String code);

  /// Verifies an authenticator (TOTP) code. Each attempt opens a fresh
  /// challenge with the platform.
  Future<AuthResult> verifySecondFactor(String code);

  /// Abandons a pending second step and revokes the partial session.
  Future<void> cancelSecondFactor();
  Future<void> signOut();
}

/// Paths of the existing mobile auth endpoints on the platform origin.
abstract final class AuthEndpoints {
  static const otpSend = '/api/v1/auth/otp/send';
  static const otpVerify = '/api/v1/auth/otp/verify';
  static const passwordLogin = '/api/v1/auth/password-login';
}

/// Calls the platform auth API with `client: mobile`, then hydrates the
/// Supabase session from the returned refresh token. Tokens stay in the
/// platform keychain through supabase_flutter's secure storage adapter.
class TuturuuuAuthService implements AuthService {
  TuturuuuAuthService({
    required SessionBackend session,
    required Uri apiBase,
    required String localeCode,
    http.Client? client,
    String? platform,
  }) : _session = session,
       _apiBase = apiBase,
       _localeCode = localeCode,
       _http = client ?? http.Client(),
       _platform = platform ?? _nativePlatform();

  final SessionBackend _session;
  final Uri _apiBase;
  final String _localeCode;
  final http.Client _http;
  final String? _platform;

  static const _timeout = Duration(seconds: 20);

  /// Runs before the first frame, so it is short.
  static const _startupTimeout = Duration(seconds: 5);

  static String? _nativePlatform() => Platform.isIOS
      ? 'ios'
      : Platform.isAndroid
      ? 'android'
      : null;

  ParentUser? _completeUser(Session? session) {
    if (session == null || _session.needsSecondFactor(session)) return null;
    return ParentUser(id: session.user.id, email: session.user.email);
  }

  @override
  ParentUser? get currentUser => _completeUser(_session.currentSession);

  @override
  Stream<ParentUser?> get userChanges =>
      _session.sessionChanges.map(_completeUser);

  @override
  String? get pendingSecondFactorEmail {
    final session = _session.currentSession;
    if (session == null || !_session.needsSecondFactor(session)) return null;
    return session.user.email;
  }

  @override
  Future<String?> accessToken() async {
    // Refresh first: the required-MFA policy rejects every expired token, and
    // the refreshed session carries the current policy.
    await _refreshIfExpired(_timeout);
    // A partial session never reaches the parent API. The token returned is
    // the one that was checked.
    final session = _session.currentSession;
    if (session == null || _session.needsSecondFactor(session)) return null;
    return session.accessToken;
  }

  /// Refreshes an expired session and waits at most [limit] for the result.
  Future<void> _refreshIfExpired(Duration limit) async {
    if (!(_session.currentSession?.isExpired ?? false)) return;
    try {
      await _session.freshAccessToken().timeout(limit);
    } on TimeoutException {
      throw const SessionUnreachable();
    }
  }

  /// Ends a session left waiting for its second step (for example, the app
  /// was closed during it). The parent signs in again from the start.
  ///
  /// An expired session always looks incomplete under the required-MFA policy,
  /// so it is refreshed before that verdict counts. If the server cannot be
  /// reached the session is kept, and [currentUser] stays null until a refresh
  /// proves the session complete.
  Future<void> discardIncompleteSession() async {
    if (!_isIncomplete) return;
    try {
      await _refreshIfExpired(_startupTimeout);
    } on SessionUnreachable {
      return;
    }
    if (_isIncomplete) await signOut();
  }

  bool get _isIncomplete {
    final session = _session.currentSession;
    return session != null && _session.needsSecondFactor(session);
  }

  @override
  Future<AuthResult> passwordLogin(
    String email,
    String password, {
    String? captchaToken,
  }) => _signIn(AuthEndpoints.passwordLogin, {
    'email': email,
    'password': password,
    'captchaToken': ?_nonEmpty(captchaToken),
  });

  @override
  Future<AuthResult> sendOtp(String email, {String? captchaToken}) async {
    final outcome = await _post(AuthEndpoints.otpSend, {
      'email': email,
      'platform': ?_platform,
      'signInOnly': true,
      'captchaToken': ?_nonEmpty(captchaToken),
    });
    return outcome.result;
  }

  @override
  Future<AuthResult> verifyOtp(String email, String code) => _signIn(
    AuthEndpoints.otpVerify,
    {'email': email, 'otp': code, 'platform': ?_platform},
  );

  static String? _nonEmpty(String? value) =>
      value == null || value.isEmpty ? null : value;

  Future<AuthResult> _signIn(String path, Map<String, Object?> body) async {
    final outcome = await _post(path, body);
    if (!outcome.result.success) return outcome.result;
    final session = outcome.json['session'];
    final refreshToken = session is Map ? session['refresh_token'] : null;
    if (refreshToken is! String || refreshToken.isEmpty) {
      return const AuthResult.failed(AuthFailure.unknown);
    }
    try {
      await _session.hydrate(refreshToken);
    } on AuthException catch (error) {
      return _authFailure(error, AuthFailure.invalidCredentials);
    }
    final current = _session.currentSession;
    if (current == null) return const AuthResult.failed(AuthFailure.unknown);
    if (!_session.needsSecondFactor(current)) return const AuthResult.ok();
    final factors = await _verifiedFactors();
    if (factors == null) {
      await signOut();
      return const AuthResult.failed(AuthFailure.offline);
    }
    if (factors.isEmpty) {
      // Enrollment, recovery or a non-TOTP method is not available here.
      await signOut();
      return const AuthResult.failed(AuthFailure.mfaRequired);
    }
    return const AuthResult.secondFactor();
  }

  Future<List<String>?> _verifiedFactors() async {
    try {
      return await _session.verifiedTotpFactorIds();
    } on AuthException {
      return null;
    } on SocketException {
      return null;
    }
  }

  @override
  Future<AuthResult> verifySecondFactor(String code) async {
    final session = _session.currentSession;
    if (session == null) {
      return const AuthResult.failed(AuthFailure.sessionLost);
    }
    if (!_session.needsSecondFactor(session)) return const AuthResult.ok();
    final factors = await _verifiedFactors();
    if (factors == null) return const AuthResult.failed(AuthFailure.offline);
    if (factors.isEmpty) {
      await signOut();
      return const AuthResult.failed(AuthFailure.mfaRequired);
    }
    AuthResult? lastFailure;
    var verified = false;
    for (final factor in factors) {
      try {
        // A fresh challenge for every attempt; challenge ids are not reused.
        await _session.challengeAndVerify(factor, code);
        verified = true;
        break;
      } on AuthException catch (error) {
        final mapped = _authFailure(error, AuthFailure.mfaInvalidCode);
        if (mapped.failure != AuthFailure.mfaInvalidCode) return mapped;
        lastFailure = mapped;
      } on SocketException {
        return const AuthResult.failed(AuthFailure.offline);
      }
    }
    if (!verified) {
      return lastFailure ?? const AuthResult.failed(AuthFailure.mfaInvalidCode);
    }
    var after = _session.currentSession;
    if (after != null && _session.needsSecondFactor(after)) {
      // Read the account's required-MFA policy fresh before deciding.
      await _session.refresh();
      after = _session.currentSession;
    }
    if (after == null) return const AuthResult.failed(AuthFailure.sessionLost);
    if (_session.needsSecondFactor(after)) {
      await signOut();
      return const AuthResult.failed(AuthFailure.mfaRequired);
    }
    return const AuthResult.ok();
  }

  @override
  Future<void> cancelSecondFactor() => signOut();

  static AuthResult _authFailure(AuthException error, AuthFailure fallback) {
    if (error is AuthRetryableFetchException) {
      return const AuthResult.failed(AuthFailure.offline);
    }
    if (error.statusCode == '429') {
      return const AuthResult.failed(AuthFailure.rateLimited);
    }
    return AuthResult.failed(fallback);
  }

  Future<({AuthResult result, Map<String, dynamic> json})> _post(
    String path,
    Map<String, Object?> body,
  ) async {
    try {
      final response = await _http
          .post(
            _apiBase.resolve(path),
            headers: const {
              'Content-Type': 'application/json',
              'Accept': 'application/json',
            },
            body: jsonEncode({
              'client': 'mobile',
              'locale': _localeCode,
              ...body,
            }),
          )
          .timeout(_timeout);
      return (result: mapAuthResponse(response), json: _decode(response.body));
    } on SocketException {
      return (
        result: const AuthResult.failed(AuthFailure.offline),
        json: const <String, dynamic>{},
      );
    } on TimeoutException {
      return (
        result: const AuthResult.failed(AuthFailure.offline),
        json: const <String, dynamic>{},
      );
    } on http.ClientException {
      return (
        result: const AuthResult.failed(AuthFailure.offline),
        json: const <String, dynamic>{},
      );
    }
  }

  @override
  Future<void> signOut() => _session.signOut();
}

Map<String, dynamic> _decode(String body) {
  try {
    final value = jsonDecode(body);
    return value is Map<String, dynamic> ? value : const {};
  } on FormatException {
    return const {};
  }
}

final _securityCheckError = RegExp('captcha|turnstile', caseSensitive: false);

/// Maps an auth endpoint response to a result. Body text is only matched to
/// classify a rejected security check; it is never shown.
AuthResult mapAuthResponse(http.Response response) {
  final json = _decode(response.body);
  final retryAfter = json['retryAfter'] is int
      ? json['retryAfter'] as int
      : int.tryParse(response.headers['retry-after'] ?? '');
  if (response.headers['x-abuse-challenge'] != null) {
    return const AuthResult.failed(AuthFailure.securityCheck);
  }
  if (response.statusCode == 429) {
    return AuthResult.failed(AuthFailure.rateLimited, retryAfter: retryAfter);
  }
  if (response.statusCode >= 200 &&
      response.statusCode < 300 &&
      json['error'] == null) {
    return const AuthResult.ok();
  }
  if (response.statusCode == 404 && json['code'] == 'account_not_found') {
    return const AuthResult.failed(AuthFailure.accountNotFound);
  }
  final error = json['error'];
  if (response.statusCode == 400 &&
      error is String &&
      _securityCheckError.hasMatch(error)) {
    return const AuthResult.failed(AuthFailure.securityCheck);
  }
  if (response.statusCode >= 500) {
    return const AuthResult.failed(AuthFailure.unknown);
  }
  return const AuthResult.failed(AuthFailure.invalidCredentials);
}
