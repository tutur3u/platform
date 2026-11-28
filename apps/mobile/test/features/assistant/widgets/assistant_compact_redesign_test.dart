import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/assistant/cubit/assistant_chat_cubit.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_chat_feedback.dart';
import 'package:mobile/features/assistant/widgets/assistant_conversation_row.dart';
import 'package:mobile/features/assistant/widgets/assistant_quick_actions.dart';
import 'package:mobile/features/assistant/widgets/assistant_recent_conversations.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';

import '../../../helpers/pump_app.dart';
import '../view/assistant_s5_shell_harness.dart';

void main() {
  setUpAssistantShellHarness();

  testWidgets(
    'recent conversations deduplicate identical titles and show relative time',
    (tester) async {
      final now = DateTime(2030, 4, 3, 14, 30);
      final history = [
        AssistantChatRecord(
          id: 'chat-1',
          title: "Today's focus",
          preview: "Today's focus",
          updatedAt: DateTime(2030, 4, 3, 14, 25),
        ),
        AssistantChatRecord(
          id: 'chat-2',
          title: "  today's   focus ",
          preview: 'Another preview',
          updatedAt: DateTime(2030, 4, 3, 12),
        ),
        AssistantChatRecord(
          id: 'chat-3',
          title: 'Budget review',
          preview: 'Budget review',
          updatedAt: DateTime(2030, 4, 1, 9),
        ),
      ];

      await tester.pumpApp(
        Scaffold(
          body: AssistantRecentConversations(
            history: history,
            status: AssistantHistoryStatus.ready,
            now: now,
            onSelect: (_) {},
            onSeeAll: () {},
            onRetry: () async {},
          ),
        ),
      );

      expect(find.byType(AssistantConversationRow), findsNWidgets(2));
      expect(find.text("Today's focus"), findsOneWidget);
      expect(find.text('Budget review'), findsOneWidget);
      expect(find.text('5m ago'), findsOneWidget);
      expect(find.text('2d ago'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('assistant-recent-see-all')),
        findsOneWidget,
      );
    },
  );

  testWidgets('full conversation row omits preview when it duplicates title', (
    tester,
  ) async {
    final now = DateTime(2030, 4, 3, 14, 30);
    await tester.pumpApp(
      Scaffold(
        body: AssistantConversationRow(
          chat: AssistantChatRecord(
            id: 'chat-1',
            title: "Today's focus",
            preview: "Today's focus",
            updatedAt: DateTime(2030, 4, 3, 14, 20),
          ),
          selected: false,
          period: AssistantConversationPeriod.today,
          now: now,
          onTap: () {},
        ),
      ),
    );

    expect(find.text("Today's focus"), findsOneWidget);
  });

  testWidgets(
    'phone Mira top bar keeps at most 2 page actions and puts history in '
    'overflow',
    (tester) async {
      tester.view
        ..physicalSize = const Size(390, 844)
        ..devicePixelRatio = 1;
      addTearDown(tester.view.reset);

      await pumpAssistantShell(
        tester,
        repository: AssistantShellFixtureRepository(),
        storedId: null,
      );

      final actions = tester
          .element(find.byKey(const ValueKey('assistant-home')))
          .read<ShellChromeActionsCubit>()
          .state
          .resolveForLocation('/assistant');

      expect(actions.map((a) => a.id).toList(), [
        'assistant-new-conversation',
        'assistant-more',
      ]);

      await tester.tap(
        find.byKey(const ValueKey('shell-action-button-assistant-more')),
      );
      await tester.pumpAndSettle();
      expect(
        find.byKey(const ValueKey('assistant-more-conversations')),
        findsOneWidget,
      );
      expect(
        find.byKey(const ValueKey('assistant-more-settings')),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'quick actions use single-line labels with 44pt+ tap targets and pass '
    'full prompt',
    (tester) async {
      String? selectedPrompt;
      await tester.pumpApp(
        Scaffold(
          body: SizedBox(
            width: 358,
            child: AssistantQuickActionGrid(
              onSelected: (prompt) => selectedPrompt = prompt,
            ),
          ),
        ),
      );

      for (final id in ['calendar', 'tasks', 'focus', 'finance']) {
        final rect = tester.getRect(
          find.byKey(ValueKey('assistant-quick-action-$id')),
        );
        expect(rect.height, greaterThanOrEqualTo(44));
      }

      expect(find.text('My calendar'), findsOneWidget);
      await tester.tap(
        find.byKey(const ValueKey('assistant-quick-action-calendar')),
      );
      expect(selectedPrompt, 'Summarize my calendar for today');
    },
  );

  testWidgets('compact inline error renders with accessible retry tap target', (
    tester,
  ) async {
    var retried = 0;
    await tester.pumpApp(
      Scaffold(
        body: AssistantChatFeedback(
          state: const AssistantChatState(
            fallbackChatId: 'chat-1',
            status: AssistantChatStatus.error,
            error: 'network',
          ),
          onRetry: () => retried++,
        ),
      ),
    );

    final retry = find.byTooltip('Retry');
    expect(retry, findsOneWidget);
    final tapTarget = find
        .descendant(of: retry, matching: find.byType(AppTapTarget))
        .first;
    expect(tester.getSize(tapTarget).shortestSide, greaterThanOrEqualTo(44));
    await tester.tap(retry);
    expect(retried, 1);
  });
}
