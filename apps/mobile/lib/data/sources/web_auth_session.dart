import 'package:flutter/services.dart';

/// iOS browser sign-in in ASWebAuthenticationSession (`WebAuthSessionPlugin`
/// in the Runner). The system sheet closes itself when the provider
/// redirects to the callback scheme, so the user always lands back in the app.
class WebAuthSession {
  const WebAuthSession({MethodChannel? channel})
    : _channel = channel ?? const MethodChannel('mobile/web_auth_session');

  final MethodChannel _channel;

  /// The callback URL, or `null` when the user closed the sheet.
  ///
  /// The native side refuses a start URL that is not https on [allowedHost]
  /// and a callback scheme other than the app's bundle identifier. Throws
  /// [PlatformException] on failure and [MissingPluginException] when the
  /// running build has no native session.
  Future<Uri?> authenticate({
    required Uri url,
    required String allowedHost,
    required String callbackScheme,
  }) async {
    if (url.scheme != 'https' || url.host.isEmpty || url.host != allowedHost) {
      throw PlatformException(code: 'invalid_arguments');
    }
    try {
      final callback = await _channel.invokeMethod<String>('authenticate', {
        'url': url.toString(),
        'allowedHost': allowedHost,
        'callbackScheme': callbackScheme,
      });
      if (callback == null) {
        throw PlatformException(code: 'failed');
      }
      final uri = Uri.parse(callback);
      if (uri.scheme != callbackScheme) {
        throw PlatformException(code: 'failed');
      }
      return uri;
    } on PlatformException catch (error) {
      if (error.code == 'canceled') return null;
      // Rethrow without the native message or details.
      throw PlatformException(code: error.code);
    }
  }
}
