import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/assistant/data/assistant_stream_parser.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_launcher.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_size_reporter.dart';
import 'package:mobile/features/assistant/widgets/assistant_transcript_bubble.dart';
import 'package:mobile/features/shell/view/floating_shell_dock.dart';
import 'package:mobile/features/shell/view/persistent_shell_dock.dart';

import '../../../helpers/fake_sidebar_preferences.dart';
import '../../../helpers/mobile_screen_test_harness.dart';
import 'assistant_s5_shell_harness.dart';

class _EmptyShellRepository extends AssistantShellFixtureRepository {
  @override
  Future<List<AssistantChatRecord>> fetchRecentChats({
    String? wsId,
    int? limit,
    bool forceRefresh = false,
  }) async => const [];
}

void _configurePhoneViewport(WidgetTester tester) {
  tester.view
    ..devicePixelRatio = 1
    ..physicalSize = const Size(390, 844)
    ..padding = const FakeViewPadding(top: 28, bottom: 24)
    ..viewPadding = const FakeViewPadding(top: 28, bottom: 24);
  addTearDown(tester.view.reset);
}

void main() {
  useFakeSidebarPreferences();
  setUpAssistantShellHarness();

  setUp(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('flutter_timezone'),
          (_) async => 'UTC',
        );
  });

  tearDown(() {
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('flutter_timezone'),
          null,
        );
  });

  for (final locale in const [Locale('en'), Locale('vi')]) {
    testWidgets('${locale.languageCode} empty Mira renders first-run prompts, '
        'composer above dock, and obeys shell chrome rules', (tester) async {
      _configurePhoneViewport(tester);
      await pumpAssistantShell(
        tester,
        repository: _EmptyShellRepository(),
        locale: locale,
        storedId: null,
      );

      final l10n = screenL10n(tester);
      expect(l10n.localeName, locale.languageCode);
      expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);

      expect(find.text(l10n.assistantEmptyGreeting('Mira')), findsOneWidget);
      expect(find.byType(AssistantTranscriptBubble), findsNothing);
      expect(find.text(l10n.assistantQuickLabelCalendar), findsOneWidget);
      expect(find.text(l10n.assistantQuickLabelTasks), findsOneWidget);
      expect(find.text(l10n.assistantQuickLabelFocus), findsOneWidget);
      expect(find.text(l10n.assistantQuickLabelExpense), findsOneWidget);

      final composerOutline = find.byKey(
        const ValueKey('assistant-composer-outline'),
      );
      final editor = find.byKey(const ValueKey('assistant-composer-editor'));
      expect(composerOutline, findsOneWidget);
      expect(editor.hitTestable(), findsOneWidget);

      final dockRect = tester.getRect(find.byType(PersistentShellDock));
      final composerRect = tester.getRect(composerOutline);
      expect(
        composerRect.bottom,
        lessThanOrEqualTo(dockRect.top + 1),
        reason: 'Composer must stay above the floating dock',
      );
      expect(
        composerRect.bottom,
        lessThanOrEqualTo(844 - 24),
        reason: 'Composer must clear the shell bottom viewPadding',
      );

      await tester.tap(
        find.byKey(const ValueKey('assistant-quick-action-calendar')),
      );
      await tester.pump();

      expect(find.text(l10n.assistantQuickPromptCalendar), findsOneWidget);
      expect(
        find.byKey(const ValueKey('assistant-send')).hitTestable(),
        findsOneWidget,
      );
      expect(tester.takeException(), isNull);
    });

    testWidgets(
      '${locale.languageCode} Mira error state offers retry that invokes '
      'the retry path and recovers in the shell',
      (tester) async {
        _configurePhoneViewport(tester);
        final repository = _EmptyShellRepository();
        addTearDown(() async {
          if (!repository.stream.isClosed) {
            await repository.stream.close();
          }
          if (!repository.replacement.isClosed) {
            await repository.replacement.close();
          }
        });

        await pumpAssistantShell(
          tester,
          repository: repository,
          locale: locale,
          storedId: null,
        );

        final l10n = screenL10n(tester);
        final editor = find.byKey(const ValueKey('assistant-composer-editor'));
        await tester.enterText(editor, 'Check launch status');
        await tester.pump();
        await tester.tap(find.byKey(const ValueKey('assistant-send')));
        for (var i = 0; i < 10 && repository.starts == 0; i++) {
          await tester.pump(const Duration(milliseconds: 50));
        }
        expect(repository.starts, 1);

        repository.stream.addError(
          const ApiException(message: 'synthetic 503', statusCode: 503),
        );
        unawaited(repository.stream.close());
        await tester.pumpAndSettle();

        expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);
        final failureCard = find.byKey(
          const ValueKey('assistant-reply-failure-card'),
        );
        expect(failureCard, findsOneWidget);
        expect(find.textContaining('synthetic 503'), findsNothing);

        final retryButton = find.descendant(
          of: failureCard,
          matching: find.byTooltip(l10n.commonRetry),
        );
        expect(retryButton, findsOneWidget);
        await tester.ensureVisible(retryButton);
        await tester.tap(retryButton);
        for (var i = 0; i < 10 && repository.starts < 2; i++) {
          await tester.pump(const Duration(milliseconds: 50));
        }

        expect(repository.starts, 2);
        repository.replacement
          ..add(const AssistantJsonStreamEvent({'type': 'start'}))
          ..add(
            const AssistantJsonStreamEvent({
              'type': 'text-delta',
              'id': 'retry-ok',
              'delta': 'Launch checklist is green.',
            }),
          );
        unawaited(repository.replacement.close());
        await tester.pumpAndSettle();

        expect(failureCard, findsNothing);
        expect(find.text('Launch checklist is green.'), findsOneWidget);
        expect(find.text('Check launch status'), findsOneWidget);
        expect(tester.takeException(), isNull);
      },
    );
  }

  testWidgets('long Mira thread scrolls, keeps latest reply visible, and keeps '
      'composer reachable above floating dock and bottom padding', (
    tester,
  ) async {
    _configurePhoneViewport(tester);
    await pumpAssistantShell(
      tester,
      repository: AssistantShellFixtureRepository()..longTranscript = true,
    );

    expectSingleTopNavbarAndDockBack(tester, expectDockBack: false);
    expect(find.byType(FloatingShellDock), findsOneWidget);

    final thread = find.byType(CustomScrollView);
    final scrollable = find.descendant(
      of: thread,
      matching: find.byType(Scrollable),
    );
    final position = tester.state<ScrollableState>(scrollable).position;
    expect(position.maxScrollExtent, greaterThan(100));
    expect(position.extentAfter, closeTo(0, 1));

    final composer = find.byType(AssistantComposerSizeReporter);
    final composerOutline = find.byKey(
      const ValueKey('assistant-composer-outline'),
    );
    final editor = find.byKey(const ValueKey('assistant-composer-editor'));
    final dockRect = tester.getRect(find.byType(PersistentShellDock));
    final composerRect = tester.getRect(composerOutline);
    final lastReply = find.ancestor(
      of: find.textContaining('I drafted the next steps'),
      matching: find.byType(AssistantTranscriptBubble),
    );

    expect(lastReply, findsOneWidget);
    expect(
      tester.getBottomLeft(lastReply).dy,
      lessThanOrEqualTo(tester.getTopLeft(composer).dy + 1),
    );
    expect(composerRect.bottom, lessThanOrEqualTo(dockRect.top + 1));
    expect(composerRect.bottom, lessThanOrEqualTo(844 - 24));
    expect(editor.hitTestable(), findsOneWidget);

    await tester.drag(thread, const Offset(0, 420));
    await tester.pumpAndSettle();
    expect(position.extentAfter, greaterThan(100));

    final jumpButton = find.descendant(
      of: find.byType(AssistantScrollToBottomFab),
      matching: find.byType(AppButton),
    );
    expect(jumpButton.hitTestable(), findsOneWidget);
    expect(editor.hitTestable(), findsOneWidget);

    await tester.tap(jumpButton);
    await tester.pump();
    await tester.pump(const Duration(milliseconds: 250));
    await tester.pumpAndSettle();

    expect(position.extentAfter, closeTo(0, 1));
    expect(lastReply, findsOneWidget);
    expect(
      tester.getBottomLeft(lastReply).dy,
      lessThanOrEqualTo(tester.getTopLeft(composer).dy + 1),
    );
    expect(tester.takeException(), isNull);
  });
}
