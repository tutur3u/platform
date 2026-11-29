import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/assistant/data/assistant_stream_parser.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_launcher.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_size_reporter.dart';
import 'package:mobile/features/assistant/widgets/assistant_transcript_bubble.dart';
import 'package:mobile/features/shell/view/floating_shell_dock.dart';

import '../../../helpers/fake_sidebar_preferences.dart';
import 'assistant_s5_shell_harness.dart';
import 'background_reply_harness.dart';

class _EmptyRepository extends AssistantShellFixtureRepository {
  @override
  Future<List<AssistantChatRecord>> fetchRecentChats({
    String? wsId,
    int? limit,
    bool forceRefresh = false,
  }) async => const [];
}

void _phone(WidgetTester tester, double textScale) {
  tester.view
    ..devicePixelRatio = 1
    ..physicalSize = const Size(320, 568)
    ..padding = const FakeViewPadding(top: 28, bottom: 24)
    ..viewPadding = const FakeViewPadding(top: 28, bottom: 24);
  tester.platformDispatcher.textScaleFactorTestValue = textScale;
  addTearDown(tester.view.reset);
  addTearDown(tester.platformDispatcher.clearTextScaleFactorTestValue);
}

void main() {
  useFakeSidebarPreferences();
  setUpAssistantShellHarness();

  for (final scale in [1.0, 2.0]) {
    testWidgets('empty Mira offers a compose field at ${scale}x text', (
      tester,
    ) async {
      _phone(tester, scale);
      await pumpAssistantShell(
        tester,
        repository: _EmptyRepository(),
        storedId: null,
      );

      expect(find.text("Hi, I'm Mira"), findsOneWidget);
      expect(find.byType(AssistantTranscriptBubble), findsNothing);
      expect(
        find.byKey(const ValueKey('assistant-recent-conversations')),
        findsNothing,
      );
      expect(
        find.byKey(const ValueKey('assistant-quick-action-calendar')),
        findsOneWidget,
      );
      final input = find.byKey(const ValueKey('assistant-composer-editor'));
      expect(input.hitTestable(), findsOneWidget);
      await tester.enterText(input, 'Plan my morning');
      await tester.pump();
      expect(find.text('Plan my morning'), findsOneWidget);
      expect(
        find.byKey(const ValueKey('assistant-send')).hitTestable(),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets('long Mira thread jumps to its last reply at ${scale}x text', (
      tester,
    ) async {
      _phone(tester, scale);
      await pumpAssistantShell(
        tester,
        repository: AssistantShellFixtureRepository()..longTranscript = true,
      );

      final thread = find.byType(CustomScrollView);
      final lastReply = find.ancestor(
        of: find.textContaining('I drafted the next steps'),
        matching: find.byType(AssistantTranscriptBubble),
      );
      final composer = find.byType(AssistantComposerSizeReporter);
      final position = tester
          .state<ScrollableState>(
            find.descendant(of: thread, matching: find.byType(Scrollable)),
          )
          .position;
      expect(find.byType(FloatingShellDock), findsOneWidget);
      expect(position.extentAfter, closeTo(0, 1));

      await tester.drag(thread, const Offset(0, 360));
      await tester.pumpAndSettle();
      expect(position.extentAfter, greaterThan(100));

      final jump = find.bySemanticsLabel('Jump to latest');
      expect(jump, findsOneWidget);
      final jumpButton = find.descendant(
        of: find.byType(AssistantScrollToBottomFab),
        matching: find.byType(AppButton),
      );
      expect(jumpButton.hitTestable(), findsOneWidget);
      await tester.tap(jumpButton);
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 250));
      await tester.pumpAndSettle();

      expect(position.extentAfter, closeTo(0, 1));
      expect(jump, findsNothing);
      expect(lastReply, findsOneWidget);
      expect(
        tester.getBottomLeft(lastReply).dy,
        greaterThan(tester.getTopLeft(thread).dy),
      );
      expect(
        tester.getBottomLeft(lastReply).dy,
        lessThanOrEqualTo(tester.getTopLeft(composer).dy),
      );
      expect(tester.takeException(), isNull);
    });
  }

  testWidgets('reply failure keeps one question and retries it in place', (
    tester,
  ) async {
    final harness = BackgroundReplyHarness();
    addTearDown(() => harness.dispose(tester));
    await harness.mount(tester);
    await harness.send(tester);

    harness.repository.stream.addError(
      const ApiException(message: 'synthetic 503', statusCode: 503),
    );
    unawaited(harness.repository.stream.close());
    await tester.pumpAndSettle();

    final failure = find.byKey(const ValueKey('assistant-reply-failure-card'));
    final question = find.text('Synthetic question');
    expect(failure, findsOneWidget);
    expect(find.textContaining('synthetic 503'), findsNothing);
    expect(question, findsOneWidget);
    expect(harness.repository.starts, 1);

    final retry = find.descendant(
      of: failure,
      matching: find.byTooltip('Retry'),
    );
    await tester.ensureVisible(retry);
    await tester.tap(retry);
    await tester.pumpAndSettle();
    expect(harness.repository.starts, 2);
    expect(question, findsOneWidget);

    harness.repository.replacement.add(
      const AssistantJsonStreamEvent({'type': 'start'}),
    );
    harness.repository.replacement.add(
      const AssistantJsonStreamEvent({
        'type': 'text-delta',
        'id': 'retry',
        'delta': 'Recovered reply',
      }),
    );
    unawaited(harness.repository.replacement.close());
    await tester.pumpAndSettle();
    expect(
      find.text('Recovered reply'),
      findsOneWidget,
      reason:
          'status=${harness.chat.state.status} '
          'error=${harness.chat.state.error}',
    );
    expect(failure, findsNothing);
    expect(question, findsOneWidget);
    expect(tester.takeException(), isNull);
  });
}
