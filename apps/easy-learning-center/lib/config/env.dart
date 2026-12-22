/// Build-time configuration, passed with `--dart-define`.
///
/// Nothing here carries a default production key or identifier. Release
/// builds without the Supabase or security check values fail
/// [Env.missingForRelease].
class Env {
  const Env._();

  static const _isRelease = bool.fromEnvironment('dart.vm.product');

  static const supabaseUrl = String.fromEnvironment(
    'NEXT_PUBLIC_SUPABASE_URL',
    defaultValue: _isRelease ? '' : 'http://localhost:54321',
  );

  static const supabasePublishableKey = String.fromEnvironment(
    'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
  );

  /// Platform origin that serves `/api/v1/auth/*` and the parent API.
  static const apiBaseUrl = String.fromEnvironment(
    'API_BASE_URL',
    defaultValue: _isRelease ? 'https://tuturuuu.com' : 'http://localhost:7803',
  );

  /// Public Turnstile site key, the same one apps/mobile is built with.
  static const turnstileSiteKey = String.fromEnvironment('TURNSTILE_SITE_KEY');

  /// The domain registered in the Turnstile widget's allowed domains list,
  /// which the native WebView widget loads from.
  static const turnstileBaseUrl = String.fromEnvironment('TURNSTILE_BASE_URL');

  static bool get isTurnstileConfigured =>
      turnstileSiteKey.isNotEmpty && turnstileBaseUrl.isNotEmpty;

  /// Names of required values that are missing or insecure in this build.
  static List<String> missingForRelease() => missingFor(
    supabaseUrl: supabaseUrl,
    supabasePublishableKey: supabasePublishableKey,
    apiBaseUrl: apiBaseUrl,
    turnstileSiteKey: turnstileSiteKey,
    turnstileBaseUrl: turnstileBaseUrl,
  );

  /// [missingForRelease] for the given values.
  static List<String> missingFor({
    required String supabaseUrl,
    required String supabasePublishableKey,
    required String apiBaseUrl,
    required String turnstileSiteKey,
    required String turnstileBaseUrl,
  }) => [
    if (supabaseUrl.isEmpty || !supabaseUrl.startsWith('https://'))
      'NEXT_PUBLIC_SUPABASE_URL',
    if (supabasePublishableKey.isEmpty) 'NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY',
    if (!apiBaseUrl.startsWith('https://')) 'API_BASE_URL',
    // Production sign-in rejects password and code-send without a token.
    if (turnstileSiteKey.isEmpty) 'TURNSTILE_SITE_KEY',
    if (!turnstileBaseUrl.startsWith('https://')) 'TURNSTILE_BASE_URL',
  ];

  static bool get isRelease => _isRelease;
}
