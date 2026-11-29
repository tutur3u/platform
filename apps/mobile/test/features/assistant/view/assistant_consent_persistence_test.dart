import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/assistant/consent/mira_ai_consent.dart';

import '../consent/mira_ai_consent_fakes.dart';
import 'background_reply_harness.dart';

const ValueKey<String> _editor = ValueKey('assistant-composer-editor');
const ValueKey<String> _send = ValueKey('assistant-send');
const ValueKey<String> _sheet = ValueKey('mira-consent-sheet');
const ValueKey<String> _allow = ValueKey('mira-consent-allow');
const ValueKey<String> _notNow = ValueKey('mira-consent-not-now');

class _HeldConsentRepository extends FakeMiraAiConsentRepository {
  final saveEntered = Completer<void>();
  final release = Completer<void>();

  @override
  Future<MiraAiConsent> save(
    String userId, {
    required bool granted,
    required MiraAiConsentSource source,
  }) async {
    saveEntered.complete();
    await release.future;
    return await super.save(userId, granted: granted, source: source);
  }
}

void main() {
  testWidgets('Mira sends only after saved consent, including after reopen', (
    tester,
  ) async {
    final repository = _HeldConsentRepository();
    final controller = fakeConsentController(repository);
    final first = BackgroundReplyHarness();
    final reopened = BackgroundReplyHarness();
    final restoredController = fakeConsentController(repository);
    addTearDown(controller.dispose);
    addTearDown(restoredController.dispose);
    addTearDown(() => reopened.dispose(tester));
    addTearDown(() => first.dispose(tester));

    await first.mount(tester, aiConsent: controller);
    await tester.enterText(find.byKey(_editor), 'Private draft');
    await tester.pump();
    await tester.tap(find.byKey(_send));
    await tester.pumpAndSettle();
    expect(find.text('Share data with Google Gemini?'), findsOneWidget);
    expect(first.repository.starts, 0);

    await tester.tap(find.byKey(_notNow));
    await tester.pumpAndSettle();
    expect(find.byKey(_sheet), findsNothing);
    expect(find.text('Private draft'), findsOneWidget);
    expect(repository.saves, isEmpty);
    expect(repository.server.granted, isFalse);
    expect(first.repository.starts, 0);

    await tester.tap(find.byKey(_send));
    await tester.pumpAndSettle();
    await tester.tap(find.byKey(_allow));
    await tester.pump();
    expect(repository.saveEntered.isCompleted, isTrue);
    expect(find.byKey(_sheet), findsOneWidget);
    expect(controller.granted, isFalse);
    expect(first.repository.starts, 0);
    expect(find.text('Private draft', skipOffstage: false), findsOneWidget);

    repository.release.complete();
    await tester.pumpAndSettle();
    expect(repository.saves, [(granted: true, source: 'mobile_mira_prompt')]);
    expect(find.byKey(_sheet), findsNothing);
    expect(first.repository.starts, 1);

    await tester.pumpWidget(const SizedBox.shrink());
    await tester.pump();
    expect(restoredController.known, isFalse);
    final readsBeforeReopen = repository.fetches;
    await reopened.mount(tester, aiConsent: restoredController);
    expect(repository.fetches, readsBeforeReopen + 1);
    expect(restoredController.granted, isTrue);
    await reopened.send(tester);
    expect(find.byKey(_sheet), findsNothing);
    expect(repository.saves, hasLength(1));
    expect(tester.takeException(), isNull);
  });
}
