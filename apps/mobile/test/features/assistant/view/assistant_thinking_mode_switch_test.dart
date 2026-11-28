import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/data/assistant_first_message_creation.dart';
import 'package:mobile/features/assistant/data/assistant_stream_parser.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';

import 'background_reply_harness.dart';

/// Echoes settings selections like the server and records their bodies.
class _SettingsApi extends ApiClient {
  final patches = <Map<String, dynamic>>[];

  @override
  Future<Map<String, dynamic>> patchJsonAcknowledged(
    String path,
    Map<String, dynamic> body, {
    required String actorId,
    required bool Function() isCurrent,
  }) async {
    patches.add(body);
    final segments = Uri.parse(path).pathSegments;
    return {
      'settings': {'conversationId': segments[segments.length - 2], ...body},
    };
  }
}

class _CreationRepository extends ReplyRepository {
  _CreationRepository(this.api) : super(apiClient: api);

  final _SettingsApi api;
  final creations = <AssistantFirstMessageCreation>[];

  @override
  Stream<AssistantStreamEvent> streamFirstChat({
    required AssistantFirstMessageCreation creation,
    required String chatId,
    required String wsId,
    required List<AssistantMessage> messages,
    required String timezone,
    required ApiMutationAdmission admission,
  }) {
    creations.add(creation);
    return super.streamFirstChat(
      creation: creation,
      chatId: chatId,
      wsId: wsId,
      messages: messages,
      timezone: timezone,
      admission: admission,
    );
  }
}

const ValueKey<String> _options = ValueKey('assistant-composer-options');
const ValueKey<String> _mode = ValueKey('assistant-composer-mode');
const ValueKey<String> _model = ValueKey('assistant-composer-model');

Future<void> _openOptions(WidgetTester tester) async {
  await tester.tap(find.byKey(_options));
  await tester.pumpAndSettle();
}

Future<void> _closeOptions(WidgetTester tester) async {
  final sheet = find.byType(AppSheetScaffold);
  if (sheet.evaluate().isNotEmpty) {
    Navigator.of(tester.element(sheet)).pop();
    await tester.pumpAndSettle();
  }
}

AssistantShellCubit _shell(BackgroundReplyHarness h) =>
    h.pageContext.read<AssistantShellCubit>();

void main() {
  testWidgets('a new chat carries the switched mode in its creation', (
    tester,
  ) async {
    final repository = _CreationRepository(_SettingsApi());
    final h = BackgroundReplyHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.fast);

    await _openOptions(tester);
    await tester.tap(find.byKey(_mode));
    await tester.pumpAndSettle();
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.thinking);
    // A new chat has no conversation to update yet.
    expect(repository.api.patches, isEmpty);

    await h.send(tester);
    expect(repository.creations.single.settings.thinkingMode, 'thinking');
    unawaited(h.repository.stream.close());
    await tester.pumpAndSettle();
  });

  testWidgets('an open conversation acknowledges the new mode', (tester) async {
    final repository = _CreationRepository(_SettingsApi());
    final h = BackgroundReplyHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    await h.send(tester);
    unawaited(h.repository.stream.close());
    await tester.pumpAndSettle();
    expect(h.chat.state.isBusy, isFalse);

    await _openOptions(tester);
    await tester.tap(find.byKey(_mode));
    await tester.pumpAndSettle();
    expect(repository.api.patches.single['thinkingMode'], 'thinking');
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.thinking);
  });

  testWidgets('the mode waits while a reply is in flight', (tester) async {
    final repository = _CreationRepository(_SettingsApi());
    final h = BackgroundReplyHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    await h.send(tester);
    expect(h.chat.state.isBusy, isTrue);

    await _openOptions(tester);
    final toggle = tester.widget<AppOptionTile>(find.byKey(_mode));
    expect(toggle.onTap, isNull);
    await tester.tap(find.byKey(_mode), warnIfMissed: false);
    await tester.pump();
    // The reply keeps streaming and nothing changes until it settles.
    expect(h.repository.stream.hasListener, isTrue);
    expect(h.chat.state.isBusy, isTrue);
    expect(repository.api.patches, isEmpty);
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.fast);
    await _closeOptions(tester);

    unawaited(h.repository.stream.close());
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    await _closeOptions(tester);
  });

  testWidgets('the mode waits while messages are queued', (tester) async {
    final repository = _CreationRepository(_SettingsApi());
    final h = BackgroundReplyHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    expect(h.chat.state.isBusy, isFalse);
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    await _closeOptions(tester);

    // A queued message with no reply in flight still holds the mode.
    h.chat.emit(h.chat.state.copyWith(queuedMessages: const ['Next']));
    await tester.pumpAndSettle();
    expect(h.chat.state.isBusy, isFalse);
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNull);
    await tester.tap(find.byKey(_mode), warnIfMissed: false);
    await tester.pump();
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.fast);
    await _closeOptions(tester);

    h.chat.emit(h.chat.state.copyWith(queuedMessages: const []));
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    await _closeOptions(tester);
  });

  testWidgets('a legacy conversation switches the mode without a write', (
    tester,
  ) async {
    final repository = _CreationRepository(_SettingsApi());
    final h = BackgroundReplyHarness(repository: repository);
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    // A legacy conversation sends the mode with each request.
    h.chat.emit(
      h.chat.state.copyWith(
        storedChatId: 'ai-chat-11111111-1111-4111-8111-111111111111',
      ),
    );
    await tester.pumpAndSettle();
    await _openOptions(tester);
    final mode = find.byKey(_mode);
    expect(tester.widget<AppOptionTile>(mode).onTap, isNotNull);

    await tester.tap(mode);
    await tester.pumpAndSettle();
    expect(_shell(h).state.thinkingMode, AssistantThinkingMode.thinking);
    await _openOptions(tester);
    expect(
      find.descendant(of: mode, matching: find.textContaining('Thinking')),
      findsOneWidget,
    );
    await _closeOptions(tester);
    expect(repository.api.patches, isEmpty);
  });

  testWidgets('model and mode controls wait while settings load', (
    tester,
  ) async {
    final h = BackgroundReplyHarness(
      repository: _CreationRepository(_SettingsApi()),
    );
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    final model = find.byKey(_model);
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    await _closeOptions(tester);

    final shell = _shell(h);
    final loaded = shell.state.copyWith(
      availableModels: const [
        AssistantGatewayModel(
          value: 'google/gemini-3-flash',
          label: 'Gemini 3 Flash',
          provider: 'google',
        ),
      ],
    );
    shell.emit(loaded);
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(model).onTap, isNotNull);
    await _closeOptions(tester);

    shell.emit(loaded.copyWith(status: AssistantShellStatus.loading));
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNull);
    expect(tester.widget<AppOptionTile>(model).onTap, isNull);
    await _closeOptions(tester);

    shell.emit(loaded);
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    expect(tester.widget<AppOptionTile>(model).onTap, isNotNull);
    await _closeOptions(tester);
  });

  testWidgets('model and mode controls follow settings readiness', (
    tester,
  ) async {
    final h = BackgroundReplyHarness(
      repository: _CreationRepository(_SettingsApi()),
    );
    addTearDown(() => h.dispose(tester));
    await h.mount(tester);
    final shell = _shell(h);
    final model = find.byKey(_model);
    final loaded = shell.state.copyWith(
      availableModels: const [
        AssistantGatewayModel(
          value: 'google/gemini-3-flash',
          label: 'Gemini 3 Flash',
          provider: 'google',
        ),
      ],
    );
    shell.emit(loaded);
    await tester.pumpAndSettle();
    expect(shell.settingsReady, isTrue);
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(model).onTap, isNotNull);
    await _closeOptions(tester);

    // A failed settings load or change is not ready.
    shell.emit(loaded.copyWith(status: AssistantShellStatus.error));
    await tester.pumpAndSettle();
    expect(shell.settingsReady, isFalse);
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNull);
    expect(tester.widget<AppOptionTile>(model).onTap, isNull);
    await _closeOptions(tester);

    shell.emit(loaded);
    await tester.pumpAndSettle();
    await _openOptions(tester);
    expect(tester.widget<AppOptionTile>(find.byKey(_mode)).onTap, isNotNull);
    expect(tester.widget<AppOptionTile>(model).onTap, isNotNull);
    await _closeOptions(tester);
  });
}
