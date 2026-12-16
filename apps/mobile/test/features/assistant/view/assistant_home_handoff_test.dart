import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/features/assistant/data/assistant_chat_persistence_contract.dart';
import 'package:mobile/features/assistant/mira_home_handoff.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_dock.dart';

import 'background_reply_harness.dart';

const _workspace = '22222222-2222-4222-8222-222222222222';
const _savedChat = '44444444-4444-4444-8444-444444444444';

class _HandoffRepository extends ReplyRepository {
  final restored = <String>[];

  @override
  Future<AssistantRestoredChat?> restoreChat({
    required String wsId,
    required String chatId,
    bool forceRefresh = false,
    AssistantChatCacheOrigin? cacheOrigin,
  }) async {
    restored.add('$wsId/$chatId');
    return AssistantRestoredChat(
      chat: AssistantChatRecord(id: chatId, title: 'Synthetic history'),
      messages: const [],
      attachmentsByMessageId: const {},
    );
  }
}

/// The real Mira page consumes Home's handoff: a prompt becomes a draft
/// even when it was sent before the page first loaded its workspace, a
/// recent chat opens through history, and a request for a workspace the
/// person has left never applies.
void main() {
  tearDown(MiraHomeHandoff.clear);

  Future<BackgroundReplyHarness> mount(
    WidgetTester tester, {
    ReplyRepository? repository,
  }) async {
    final harness = BackgroundReplyHarness(repository: repository);
    addTearDown(() => harness.dispose(tester));
    await harness.mount(tester);
    return harness;
  }

  String draft(WidgetTester tester) => tester
      .widget<AssistantComposerDock>(find.byType(AssistantComposerDock))
      .controller
      .text;

  testWidgets('a prompt sent before Mira loads lands as an unsent draft', (
    tester,
  ) async {
    MiraHomeHandoff.send(
      const MiraHomePrompt(wsId: _workspace, text: 'Plan my week'),
    );
    final harness = await mount(tester);
    expect(draft(tester), 'Plan my week');
    expect(MiraHomeHandoff.pending.value, isNull);
    expect(harness.repository.starts, 0);
  });

  testWidgets('a prompt sent while Mira is open lands as a draft', (
    tester,
  ) async {
    await mount(tester);
    MiraHomeHandoff.send(
      const MiraHomePrompt(wsId: _workspace, text: 'Summarize my day'),
    );
    await tester.pumpAndSettle();
    expect(draft(tester), 'Summarize my day');
    expect(MiraHomeHandoff.pending.value, isNull);
  });

  testWidgets('a request for another workspace is dropped', (tester) async {
    await mount(tester);
    MiraHomeHandoff.send(
      const MiraHomePrompt(wsId: 'left-workspace', text: 'Stale draft'),
    );
    await tester.pumpAndSettle();
    expect(draft(tester), isEmpty);
    expect(MiraHomeHandoff.pending.value, isNull);
  });

  testWidgets('a recent chat opens through history', (tester) async {
    final repository = _HandoffRepository();
    final harness = await mount(tester, repository: repository);
    MiraHomeHandoff.send(
      const MiraHomeOpenChat(
        wsId: _workspace,
        chat: AssistantChatRecord(id: _savedChat, title: 'Synthetic history'),
      ),
    );
    await tester.pumpAndSettle();
    expect(repository.restored, contains('$_workspace/$_savedChat'));
    expect(harness.chat.state.chat?.id, _savedChat);
    expect(MiraHomeHandoff.pending.value, isNull);
  });
}
