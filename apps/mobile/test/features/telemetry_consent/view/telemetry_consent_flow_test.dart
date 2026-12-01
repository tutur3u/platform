import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/observability/telemetry_preference.dart';
import 'package:mobile/core/router/app_router_telemetry_consent.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/features/telemetry_consent/view/telemetry_consent_page.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../helpers/pump_app.dart';

class _FakeTelemetryControls {
  final calls = <String>[];
  bool failNextEnable = false;

  Future<void> apply({required bool enabled}) async {
    if (enabled && failNextEnable) {
      failNextEnable = false;
      throw StateError('Synthetic telemetry toggle failure');
    }
    calls
      ..add('crash:$enabled')
      ..add('analytics:$enabled');
    if (!enabled) calls.add('delete');
  }
}

Future<(TelemetryPreference, _FakeTelemetryControls, GoRouter)> _mountFlow(
  WidgetTester tester, {
  required Locale locale,
  String targetLocation = '/tasks',
}) async {
  SharedPreferences.setMockInitialValues({});
  final controls = _FakeTelemetryControls();
  final preference = TelemetryPreference(
    clock: () => DateTime.utc(2030, 4, 3, 12),
  );
  await preference.initialize(promptEligible: true, apply: controls.apply);
  controls.calls.clear();

  final router = GoRouter(
    initialLocation: targetLocation,
    refreshListenable: preference,
    redirect: (_, state) => resolveTelemetryConsentRedirect(
      preference: preference,
      uri: state.uri,
      matchedLocation: state.matchedLocation,
      hasWorkspace: true,
    ),
    routes: [
      GoRoute(
        path: Routes.telemetryConsent,
        builder: (_, _) => TelemetryConsentPage(preference: preference),
      ),
      GoRoute(
        path: targetLocation,
        builder: (_, _) => const Scaffold(
          body: Center(child: Text('Destination tasks route')),
        ),
      ),
      GoRoute(
        path: Routes.home,
        builder: (_, _) =>
            const Scaffold(body: Center(child: Text('Destination home route'))),
      ),
    ],
  );
  addTearDown(() {
    router.dispose();
    preference.dispose();
  });

  await tester.pumpWidget(routedSorbetTestApp(router: router, locale: locale));
  await tester.pumpAndSettle();
  return (preference, controls, router);
}

AppLocalizations _l10n(WidgetTester tester) =>
    AppLocalizations.of(tester.element(find.byType(TelemetryConsentPage)));

void main() {
  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      '${locale.languageCode} pending consent blocks target route until '
      'Allow persists choice and enables collection',
      (tester) async {
        final (preference, controls, router) = await _mountFlow(
          tester,
          locale: locale,
        );
        final l10n = _l10n(tester);

        expect(
          router.routerDelegate.currentConfiguration.last.matchedLocation,
          Routes.telemetryConsent,
        );
        expect(find.text('Destination tasks route'), findsNothing);
        expect(find.byType(AppBar), findsNothing);
        expect(find.text(l10n.telemetryConsentTitle), findsOneWidget);
        expect(find.text(l10n.telemetryConsentAllow), findsOneWidget);
        expect(find.text(l10n.telemetryConsentDeny), findsOneWidget);
        expect(preference.consentPending, isTrue);

        await tester.ensureVisible(find.text(l10n.telemetryConsentDetails));
        await tester.tap(find.text(l10n.telemetryConsentDetails));
        await tester.pumpAndSettle();
        expect(find.text(l10n.telemetryConsentBody), findsOneWidget);

        await tester.tap(find.text(l10n.telemetryConsentAllow));
        await tester.pumpAndSettle();

        final prefs = await SharedPreferences.getInstance();
        expect(prefs.getBool(TelemetryPreference.choiceKey), isTrue);
        expect(
          prefs.getString(TelemetryPreference.noticeVersionKey),
          TelemetryPreference.currentNoticeVersion,
        );
        expect(
          prefs.getString(TelemetryPreference.copyVersionKey),
          TelemetryPreference.currentCopyVersion,
        );
        expect(prefs.getString(TelemetryPreference.decidedAtKey), isNotNull);
        expect(controls.calls, ['crash:true', 'analytics:true']);
        expect(preference.enabled, isTrue);
        expect(preference.consentPending, isFalse);
        expect(find.text('Destination tasks route'), findsOneWidget);
        expect(
          router.routerDelegate.currentConfiguration.last.matchedLocation,
          '/tasks',
        );
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      '${locale.languageCode} declining keeps collection off and continues '
      'to the blocked destination',
      (tester) async {
        final (preference, controls, router) = await _mountFlow(
          tester,
          locale: locale,
        );
        final l10n = _l10n(tester);

        expect(find.text('Destination tasks route'), findsNothing);
        await tester.tap(find.text(l10n.telemetryConsentDeny));
        await tester.pumpAndSettle();

        final prefs = await SharedPreferences.getInstance();
        expect(prefs.getBool(TelemetryPreference.choiceKey), isFalse);
        expect(controls.calls, ['crash:false', 'analytics:false', 'delete']);
        expect(preference.enabled, isFalse);
        expect(preference.consentPending, isFalse);
        expect(find.text('Destination tasks route'), findsOneWidget);
        expect(
          router.routerDelegate.currentConfiguration.last.matchedLocation,
          '/tasks',
        );
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets(
    'back gesture declines consent, never enables telemetry, and continues',
    (tester) async {
      final (preference, controls, router) = await _mountFlow(
        tester,
        locale: const Locale('en'),
      );

      expect(find.text('Destination tasks route'), findsNothing);
      await tester.binding.handlePopRoute();
      await tester.pumpAndSettle();

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool(TelemetryPreference.choiceKey), isFalse);
      expect(controls.calls, ['crash:false', 'analytics:false', 'delete']);
      expect(preference.enabled, isFalse);
      expect(preference.consentPending, isFalse);
      expect(find.text('Destination tasks route'), findsOneWidget);
      expect(
        router.routerDelegate.currentConfiguration.last.matchedLocation,
        '/tasks',
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'persistence error keeps user on consent screen with localized message',
    (tester) async {
      final (preference, controls, router) = await _mountFlow(
        tester,
        locale: const Locale('vi'),
      );
      final l10n = _l10n(tester);
      controls.failNextEnable = true;

      await tester.tap(find.text(l10n.telemetryConsentAllow));
      await tester.pumpAndSettle();

      expect(find.text(l10n.settingsTelemetryError), findsOneWidget);
      expect(preference.consentPending, isTrue);
      expect(preference.enabled, isFalse);
      expect(find.text('Destination tasks route'), findsNothing);
      expect(
        router.routerDelegate.currentConfiguration.last.matchedLocation,
        Routes.telemetryConsent,
      );
      expect(tester.takeException(), isNull);
    },
  );
}
