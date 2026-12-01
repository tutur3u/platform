import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent_controller.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent_repository.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent_sheet.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../../helpers/pump_app.dart';

class _FakeConsentApiClient extends ApiClient {
  int getCount = 0;
  final putPayloads = <({String path, Map<String, dynamic> body})>[];
  bool grantedOnServer = false;
  bool failPut = false;

  @override
  Future<Map<String, dynamic>> getJson(
    String path, {
    Map<String, String>? headers,
    bool requiresAuth = true,
  }) async {
    expect(path, MiraAiConsentRepository.path);
    getCount++;
    return {
      'granted': grantedOnServer,
      'policyVersion': miraAiConsentPolicyVersion,
    };
  }

  @override
  Future<Map<String, dynamic>> putJson(
    String path,
    Map<String, dynamic> body, {
    Map<String, String>? headers,
    bool requiresAuth = true,
  }) async {
    expect(path, MiraAiConsentRepository.path);
    if (failPut) {
      throw StateError('Synthetic consent PUT failure');
    }
    putPayloads.add((path: path, body: Map<String, dynamic>.from(body)));
    grantedOnServer = body['granted'] == true;
    return {
      'granted': grantedOnServer,
      'source': body['source'],
      'policyVersion': body['policyVersion'],
    };
  }
}

Future<void> _mountPromptHost(
  WidgetTester tester, {
  required MiraAiConsentController controller,
  required Locale locale,
  required List<bool> answers,
}) async {
  await tester.pumpWidget(
    sorbetTestApp(
      locale: locale,
      home: Builder(
        builder: (context) => Scaffold(
          body: Center(
            child: ElevatedButton(
              key: const ValueKey('trigger-mira-consent'),
              onPressed: () async {
                final allowed = await ensureMiraAiConsent(context, controller);
                answers.add(allowed);
              },
              child: const Text('Continue'),
            ),
          ),
        ),
      ),
    ),
  );
  await tester.pumpAndSettle();
}

void main() {
  const userId = 'consent-actor-1';

  setUp(() => SharedPreferences.setMockInitialValues({}));

  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets(
      '${locale.languageCode} consent blocks continue until Allow records '
      'choice through real repository and controller',
      (tester) async {
        final api = _FakeConsentApiClient();
        final repository = MiraAiConsentRepository(apiClient: api);
        final controller = MiraAiConsentController(
          repository: repository,
          currentUserId: () => userId,
        );
        addTearDown(controller.dispose);
        final answers = <bool>[];

        await _mountPromptHost(
          tester,
          controller: controller,
          locale: locale,
          answers: answers,
        );

        await tester.tap(find.byKey(const ValueKey('trigger-mira-consent')));
        await tester.pumpAndSettle();

        final sheet = find.byKey(const ValueKey('mira-consent-sheet'));
        expect(sheet, findsOneWidget);
        expect(answers, isEmpty);
        expect(api.getCount, 1);
        expect(controller.granted, isFalse);

        final l10n = AppLocalizations.of(tester.element(sheet));
        expect(l10n.localeName, locale.languageCode);
        expect(find.text(l10n.miraConsentTitle), findsOneWidget);
        expect(find.text(l10n.miraConsentAllow), findsOneWidget);
        expect(find.text(l10n.miraConsentNotNow), findsOneWidget);
        expect(find.text(l10n.miraConsentWhatIsSent), findsOneWidget);

        await tester.tap(find.byKey(const ValueKey('mira-consent-allow')));
        await tester.pumpAndSettle();

        expect(sheet, findsNothing);
        expect(answers, [true]);
        expect(controller.granted, isTrue);
        expect(api.putPayloads, hasLength(1));
        expect(api.putPayloads.single.path, MiraAiConsentRepository.path);
        expect(api.putPayloads.single.body, {
          'granted': true,
          'source': MiraAiConsentSource.miraPrompt.code,
          'policyVersion': miraAiConsentPolicyVersion,
        });
        expect(tester.takeException(), isNull);
      },
    );

    testWidgets(
      '${locale.languageCode} Not now and system back decline without '
      'recording consent',
      (tester) async {
        final api = _FakeConsentApiClient();
        final repository = MiraAiConsentRepository(apiClient: api);
        final controller = MiraAiConsentController(
          repository: repository,
          currentUserId: () => userId,
        );
        addTearDown(controller.dispose);
        final answers = <bool>[];

        await _mountPromptHost(
          tester,
          controller: controller,
          locale: locale,
          answers: answers,
        );

        await tester.tap(find.byKey(const ValueKey('trigger-mira-consent')));
        await tester.pumpAndSettle();
        final notNow = find.byKey(const ValueKey('mira-consent-not-now'));
        await tester.ensureVisible(notNow);
        await tester.tap(notNow);
        await tester.pumpAndSettle();

        expect(find.byKey(const ValueKey('mira-consent-sheet')), findsNothing);
        expect(answers, [false]);
        expect(api.putPayloads, isEmpty);
        expect(controller.granted, isFalse);

        await tester.tap(find.byKey(const ValueKey('trigger-mira-consent')));
        await tester.pumpAndSettle();
        expect(
          find.byKey(const ValueKey('mira-consent-sheet')),
          findsOneWidget,
        );

        await tester.binding.handlePopRoute();
        await tester.pumpAndSettle();

        expect(find.byKey(const ValueKey('mira-consent-sheet')), findsNothing);
        expect(answers, [false, false]);
        expect(api.putPayloads, isEmpty);
        expect(controller.granted, isFalse);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('PUT failure keeps consent sheet open with localized error', (
    tester,
  ) async {
    final api = _FakeConsentApiClient()..failPut = true;
    final repository = MiraAiConsentRepository(apiClient: api);
    final controller = MiraAiConsentController(
      repository: repository,
      currentUserId: () => userId,
    );
    addTearDown(controller.dispose);
    final answers = <bool>[];

    await _mountPromptHost(
      tester,
      controller: controller,
      locale: const Locale('vi'),
      answers: answers,
    );

    await tester.tap(find.byKey(const ValueKey('trigger-mira-consent')));
    await tester.pumpAndSettle();

    final sheet = find.byKey(const ValueKey('mira-consent-sheet'));
    final l10n = AppLocalizations.of(tester.element(sheet));
    await tester.tap(find.byKey(const ValueKey('mira-consent-allow')));
    await tester.pumpAndSettle();

    expect(sheet, findsOneWidget);
    expect(find.byKey(const ValueKey('mira-consent-error')), findsOneWidget);
    expect(find.text(l10n.miraConsentSaveFailed), findsOneWidget);
    expect(controller.granted, isFalse);
    expect(answers, isEmpty);
    expect(tester.takeException(), isNull);
  });
}
