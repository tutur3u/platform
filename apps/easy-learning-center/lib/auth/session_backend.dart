import 'package:easy_learning_center/auth/required_mfa_policy.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// The auth server could not be reached to refresh an expired session. The
/// session is kept: this says nothing about whether it is still valid.
class SessionUnreachable implements Exception {
  const SessionUnreachable();
  @override
  String toString() => 'SessionUnreachable()';
}

/// The Supabase session operations sign-in needs, behind one seam so the
/// sign-in and second-step rules are testable without a live project.
abstract class SessionBackend {
  Session? get currentSession;

  /// Every session change: sign-in, refresh, step-up and sign-out.
  Stream<Session?> get sessionChanges;

  /// Replaces the local session with one from a platform refresh token.
  Future<void> hydrate(String refreshToken);

  /// The current access token, refreshed when expired. Null when there is no
  /// session or the server refused the refresh. Throws [SessionUnreachable]
  /// when the refresh could not reach the server.
  Future<String?> freshAccessToken();

  /// Whether [session] still needs an authenticator step before it is
  /// complete: the account requires MFA by policy, or it has a verified
  /// factor and the session is still at aal1.
  bool needsSecondFactor(Session session);

  /// Ids of the account's verified authenticator-app (TOTP) factors.
  Future<List<String>> verifiedTotpFactorIds();

  /// Opens a new challenge for [factorId] and verifies [code] against it.
  Future<void> challengeAndVerify(String factorId, String code);

  /// Refreshes the session so app metadata (required-MFA policy) is current.
  Future<void> refresh();

  /// Revokes this device's session and clears it locally, even offline.
  Future<void> signOut();
}

class SupabaseSessionBackend implements SessionBackend {
  SupabaseSessionBackend(this._auth);

  final GoTrueClient _auth;

  @override
  Session? get currentSession => _auth.currentSession;

  @override
  Stream<Session?> get sessionChanges =>
      _auth.onAuthStateChange.map((event) => event.session);

  @override
  Future<void> hydrate(String refreshToken) => _auth.setSession(refreshToken);

  @override
  Future<String?> freshAccessToken() async {
    final session = _auth.currentSession;
    if (session == null) return null;
    if (!session.isExpired) return session.accessToken;
    try {
      final refreshed = await _auth.refreshSession();
      return refreshed.session?.accessToken;
    } on AuthRetryableFetchException {
      // gotrue reports network failures and 5xx this way and keeps the session.
      throw const SessionUnreachable();
    } on AuthException {
      return null;
    }
  }

  @override
  bool needsSecondFactor(Session session) {
    if (requiresAccountMfa(session)) return true;
    try {
      final aal = _auth.mfa.getAuthenticatorAssuranceLevel();
      return aal.currentLevel == AuthenticatorAssuranceLevels.aal1 &&
          aal.nextLevel == AuthenticatorAssuranceLevels.aal2;
    } on Exception {
      // Unknown assurance: keep the portal closed.
      return true;
    }
  }

  @override
  Future<List<String>> verifiedTotpFactorIds() async {
    final response = await _auth.mfa.listFactors();
    return [
      for (final factor in response.totp)
        if (factor.status == FactorStatus.verified) factor.id,
    ];
  }

  @override
  Future<void> challengeAndVerify(String factorId, String code) async {
    final challenge = await _auth.mfa.challenge(factorId: factorId);
    await _auth.mfa.verify(
      factorId: factorId,
      challengeId: challenge.id,
      code: code,
    );
  }

  @override
  Future<void> refresh() => refreshRequiredMfa(_auth);

  @override
  Future<void> signOut() async {
    try {
      await _auth.signOut();
    } on AuthException {
      // Revocation can fail offline; the local session is cleared regardless.
      await _auth.signOut();
    }
  }
}
