import 'dart:async';

import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/assistant/models/assistant_live_failure.dart';
import 'package:mobile/features/assistant/models/assistant_live_ui_state.dart';
import 'package:mobile/l10n/gen/app_localizations_en.dart';
import 'package:mobile/l10n/gen/app_localizations_vi.dart';

ApiException _api(int status, [String? code]) =>
    ApiException(message: 'server detail', statusCode: status, code: code);

void main() {
  group('classifyAssistantLiveFailure', () {
    test('maps the token route admission codes', () {
      expect(
        classifyAssistantLiveFailure(_api(503, 'LIVE_MINT_DISABLED')),
        AssistantLiveFailure.paused,
      );
      expect(
        classifyAssistantLiveFailure(
          _api(429, 'FREE_LIVE_DAILY_BUDGET_EXHAUSTED'),
        ),
        AssistantLiveFailure.dailyLimit,
      );
      expect(
        classifyAssistantLiveFailure(_api(429, 'LIVE_MINT_ACTOR_LIMIT')),
        AssistantLiveFailure.dailyLimit,
      );
      expect(
        classifyAssistantLiveFailure(_api(429, 'LIVE_MINT_CONCURRENCY_LIMIT')),
        AssistantLiveFailure.busy,
      );
      expect(
        classifyAssistantLiveFailure(_api(402, 'INSUFFICIENT_CREDITS')),
        AssistantLiveFailure.credits,
      );
      expect(
        classifyAssistantLiveFailure(_api(403)),
        AssistantLiveFailure.notAllowed,
      );
      expect(
        classifyAssistantLiveFailure(_api(401)),
        AssistantLiveFailure.signedOut,
      );
      expect(
        classifyAssistantLiveFailure(_api(502)),
        AssistantLiveFailure.server,
      );
    });

    test('shows paused only for an operator stop', () {
      const cases = <(int, String?), String>{
        (503, 'LIVE_MINT_DISABLED'): AssistantLiveFailure.paused,
        (503, 'LIVE_BLOCKED'): AssistantLiveFailure.paused,
        (503, 'LIVE_MINT_STORE_UNAVAILABLE'): AssistantLiveFailure.server,
        (503, 'LIVE_MINT_STORE_INVALID'): AssistantLiveFailure.server,
        (503, 'LIVE_MINT_CONFIG_INVALID'): AssistantLiveFailure.server,
        (503, 'LIVE_BILLING_SCOPE_FAILED'): AssistantLiveFailure.server,
        (503, 'provider_not_configured'): AssistantLiveFailure.server,
        (503, null): AssistantLiveFailure.server,
        (500, null): AssistantLiveFailure.server,
        (403, 'LIVE_BLOCKED'): AssistantLiveFailure.notAllowed,
        (402, 'LIVE_BLOCKED'): AssistantLiveFailure.credits,
        (403, 'LIVE_MODEL_NOT_ALLOWED'): AssistantLiveFailure.notAllowed,
        (429, 'SOMETHING_ELSE'): AssistantLiveFailure.busy,
        (408, null): AssistantLiveFailure.timeout,
        (504, null): AssistantLiveFailure.timeout,
        (418, null): AssistantLiveFailure.unknown,
      };
      for (final MapEntry(key: (status, code), :value) in cases.entries) {
        expect(
          classifyAssistantLiveFailure(_api(status, code)),
          value,
          reason: '$status $code',
        );
      }
    });

    test('server failures offer a retry; a pause does not', () {
      expect(
        AssistantLiveFailure.isRetryable(
          classifyAssistantLiveFailure(
            _api(503, 'LIVE_MINT_STORE_UNAVAILABLE'),
          ),
        ),
        isTrue,
      );
      expect(
        AssistantLiveFailure.isRetryable(
          classifyAssistantLiveFailure(_api(503, 'LIVE_MINT_DISABLED')),
        ),
        isFalse,
      );
    });

    test('maps transport, timeout and unknown failures', () {
      expect(
        classifyAssistantLiveFailure(
          const ApiException.transport(message: 'socket'),
        ),
        AssistantLiveFailure.offline,
      );
      expect(
        classifyAssistantLiveFailure(TimeoutException('slow')),
        AssistantLiveFailure.timeout,
      );
      expect(
        classifyAssistantLiveFailure(const FormatException('bad')),
        AssistantLiveFailure.unknown,
      );
    });

    test('only transient failures offer a plain retry', () {
      expect(
        AssistantLiveFailure.isRetryable(AssistantLiveFailure.offline),
        isTrue,
      );
      expect(
        AssistantLiveFailure.isRetryable(AssistantLiveFailure.paused),
        isFalse,
      );
      expect(
        AssistantLiveFailure.needsSettings(
          AssistantLiveFailure.microphonePermission,
        ),
        isTrue,
      );
    });
  });

  for (final l10n in [AppLocalizationsEn(), AppLocalizationsVi()]) {
    test('every failure token has its own ${l10n.localeName} label', () {
      const tokens = [
        AssistantLiveFailure.paused,
        AssistantLiveFailure.dailyLimit,
        AssistantLiveFailure.busy,
        AssistantLiveFailure.credits,
        AssistantLiveFailure.notAllowed,
        AssistantLiveFailure.signedOut,
        AssistantLiveFailure.offline,
        AssistantLiveFailure.timeout,
        AssistantLiveFailure.server,
        AssistantLiveFailure.dropped,
        AssistantLiveFailure.microphonePermission,
        AssistantLiveFailure.cameraPermission,
        AssistantLiveFailure.noWorkspace,
        AssistantLiveFailure.unknown,
      ];
      final labels = {
        for (final token in tokens) assistantLiveErrorLabel(l10n, token),
      };
      expect(labels, hasLength(tokens.length));
      expect(labels, isNot(contains(l10n.assistantLiveDescriptionError)));
    });
  }
}
