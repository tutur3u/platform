import 'dart:ui';

import 'package:easy_learning_center/auth/auth_service.dart';
import 'package:easy_learning_center/auth/secure_session_storage.dart';
import 'package:easy_learning_center/auth/security_check.dart';
import 'package:easy_learning_center/auth/session_backend.dart';
import 'package:easy_learning_center/config/env.dart';
import 'package:easy_learning_center/data/parent_api.dart';
import 'package:easy_learning_center/ui/app.dart';
import 'package:material_ui/material_ui.dart';
import 'package:supabase_flutter/supabase_flutter.dart';

Future<void> main() async {
  WidgetsFlutterBinding.ensureInitialized();
  final missing = Env.isRelease ? Env.missingForRelease() : <String>[];
  await Supabase.initialize(
    url: Env.supabaseUrl.isEmpty
        ? 'https://invalid.localhost'
        : Env.supabaseUrl,
    publishableKey: Env.supabasePublishableKey,
    authOptions: FlutterAuthClientOptions(
      localStorage: SecureSessionStorage(),
      pkceAsyncStorage: SecurePkceStorage(),
      // Sign-in never uses links, so no intent may supply a session.
      detectSessionInUri: false,
    ),
  );
  final apiBase = Uri.parse(Env.apiBaseUrl);
  final auth = TuturuuuAuthService(
    session: SupabaseSessionBackend(Supabase.instance.client.auth),
    apiBase: apiBase,
    localeCode: PlatformDispatcher.instance.locale.languageCode == 'vi'
        ? 'vi'
        : 'en',
  );
  // A session left waiting for its second step never opens the portal.
  await auth.discardIncompleteSession();
  runApp(
    EasyApp(
      auth: auth,
      challenge: Env.isTurnstileConfigured
          ? const TurnstileSecurityChallenge(
              siteKey: Env.turnstileSiteKey,
              baseUrl: Env.turnstileBaseUrl,
            )
          : const DisabledSecurityChallenge(),
      missingConfig: missing,
      apiFactory: (auth) =>
          ParentApi(apiBase: apiBase, token: auth.accessToken),
    ),
  );
}
