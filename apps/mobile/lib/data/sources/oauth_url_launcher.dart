import 'package:flutter/services.dart';
import 'package:mobile/core/config/env.dart';
import 'package:mobile/core/platform/device_platform.dart';
import 'package:mobile/data/sources/web_auth_session.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

/// How a provider sign-in launch ended.
enum OAuthLaunchOutcome {
  /// The flow could not start.
  failed,

  /// The browser opened; the session arrives later through the app callback.
  started,

  /// The user closed the sign-in sheet; no session was created.
  cancelled,

  /// The flow finished in the app and the session is stored.
  signedIn,
}

class OAuthUrlLauncher {
  const OAuthUrlLauncher();

  Future<OAuthLaunchOutcome> launchProviderSignIn({
    required GoTrueClient authClient,
    required OAuthProvider provider,
    required String redirectTo,
    required Map<String, String> queryParams,
    String? scopes,
  }) {
    throw UnimplementedError();
  }
}

class SupabaseOAuthUrlLauncher extends OAuthUrlLauncher {
  SupabaseOAuthUrlLauncher({
    required DevicePlatform devicePlatform,
    WebAuthSession webAuthSession = const WebAuthSession(),
    String? authHost,
  }) : _devicePlatform = devicePlatform,
       _webAuthSession = webAuthSession,
       _authHost = authHost ?? Uri.tryParse(Env.supabaseUrl)?.host ?? '',
       super();

  final DevicePlatform _devicePlatform;
  final WebAuthSession _webAuthSession;
  final String _authHost;

  @override
  Future<OAuthLaunchOutcome> launchProviderSignIn({
    required GoTrueClient authClient,
    required OAuthProvider provider,
    required String redirectTo,
    required Map<String, String> queryParams,
    String? scopes,
  }) async {
    if (_devicePlatform.isIOS) {
      final completed = await _signInWithWebAuthSession(
        authClient: authClient,
        provider: provider,
        redirectTo: redirectTo,
        queryParams: queryParams,
        scopes: scopes,
      );
      if (completed != null) return completed;
    }

    final launched = await authClient.signInWithOAuth(
      provider,
      redirectTo: redirectTo,
      authScreenLaunchMode: _devicePlatform.isAndroid
          ? LaunchMode.externalApplication
          : LaunchMode.platformDefault,
      queryParams: queryParams,
      scopes: scopes,
    );
    return launched ? OAuthLaunchOutcome.started : OAuthLaunchOutcome.failed;
  }

  /// SFSafariViewController stays open over the app after the provider
  /// redirects to the app's scheme, so iOS uses ASWebAuthenticationSession
  /// and exchanges the returned PKCE code here. `null` when this build has no
  /// native session or the auth server is not https, so the caller falls back
  /// to the in-app browser.
  Future<OAuthLaunchOutcome?> _signInWithWebAuthSession({
    required GoTrueClient authClient,
    required OAuthProvider provider,
    required String redirectTo,
    required Map<String, String> queryParams,
    String? scopes,
  }) async {
    final response = await authClient.getOAuthSignInUrl(
      provider: provider,
      redirectTo: redirectTo,
      scopes: scopes,
      queryParams: queryParams,
    );
    final url = Uri.parse(response.url);
    // A local http auth server cannot use the session, which takes https only.
    if (url.scheme != 'https') return null;
    final Uri? callback;
    try {
      callback = await _webAuthSession.authenticate(
        url: url,
        allowedHost: _authHost,
        callbackScheme: Uri.parse(redirectTo).scheme,
      );
    } on MissingPluginException {
      return null;
    }
    // Closing the sheet is not an error; the sign-in screen stays as it was.
    if (callback == null) return OAuthLaunchOutcome.cancelled;
    await authClient.getSessionFromUrl(callback);
    return OAuthLaunchOutcome.signedIn;
  }
}
