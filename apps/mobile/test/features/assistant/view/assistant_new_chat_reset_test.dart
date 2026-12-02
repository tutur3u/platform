import 'dart:async';
import 'dart:convert';
import 'dart:io';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:image_picker/image_picker.dart' show XFile;
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/core/utils/gallery_platform_file.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/assistant/cubit/assistant_chat_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_live_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_shell_cubit.dart';
import 'package:mobile/features/assistant/data/assistant_chat_persistence_contract.dart';
import 'package:mobile/features/assistant/data/assistant_live_repository.dart';
import 'package:mobile/features/assistant/data/assistant_preferences.dart';
import 'package:mobile/features/assistant/data/assistant_reset_preferences.dart';
import 'package:mobile/features/assistant/models/assistant_live_failure.dart';
import 'package:mobile/features/assistant/models/assistant_live_models.dart';
import 'package:mobile/features/assistant/models/assistant_models.dart';
import 'package:mobile/features/assistant/view/assistant_page.dart';
import 'package:mobile/features/assistant/widgets/assistant_composer_dock.dart';
import 'package:mobile/features/assistant/widgets/assistant_conversations.dart';
import 'package:mobile/features/assistant/widgets/assistant_creation_hold_banner.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/view/floating_shell_dock.dart';
import 'package:mobile/features/shell/view/shell_chrome_actions.dart';
import 'package:mobile/features/shell/view/shell_dock_slot.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:shared_preferences/shared_preferences.dart';
import 'package:shared_preferences_platform_interface/shared_preferences_platform_interface.dart';

import '../../../helpers/helpers.dart';
import 'background_reply_harness.dart';

part 'assistant_new_chat_reset_harness.dart';

const _actor = '33333333-3333-4333-8333-333333333333';
const _workspace = '22222222-2222-4222-8222-222222222222';
const _other = '55555555-5555-4555-8555-555555555555';
const _saved = '44444444-4444-4444-8444-444444444444';
const _attempt = '66666666-6666-4666-8666-666666666666';
const _liveSaved = 'ai-chat-44444444-4444-4444-8444-444444444444';
const _sessionPath =
    '/api/v1/live/session?wsId=$_workspace&scopeKey=synthetic-scope';
const _envelopeKey = '$_actor::mira-conversation-envelope::v1::$_workspace';

const ValueKey<String> _banner = ValueKey('assistant-creation-hold-banner');
const ValueKey<String> _bannerHistory = ValueKey(
  'assistant-creation-hold-history',
);
const ValueKey<String> _bannerNew = ValueKey('assistant-creation-hold-new');
const ValueKey<String> _bannerDismiss = ValueKey(
  'assistant-creation-hold-dismiss',
);

Future<Map<String, dynamic>> _envelope(_ResetHarness h) async =>
    jsonDecode((await h.host.getAll())['flutter.$_envelopeKey']! as String)
        as Map<String, dynamic>;

void main() {
  testWidgets('An unconfirmed first send opens with a banner and no modal', (
    tester,
  ) async {
    final h = await _mount(tester, chatOpen: false);
    expect(find.byKey(_banner), findsOneWidget);
    expect(find.textContaining('may not have been saved'), findsOneWidget);
    expect(find.byType(AppDialog), findsNothing);
    expect(find.text('Check your chat history'), findsNothing);
    expect(h.chat.state.creationOutcomeUnknown, isTrue);
    expect(h.chat.state.unresolvedCreationAttempt, _attempt);
    expect(h.host.writes, 0);
    expect(
      await h.preferences.resetStore(_workspace).hasUnknownCreation(),
      isTrue,
    );
    expect(tester.takeException(), isNull);
  });
  testWidgets('An open chat hides the unsaved-chat banner', (tester) async {
    final h = await _mount(tester);
    expect(h.chat.state.storedChatId, _saved);
    expect(h.chat.state.creationOutcomeUnknown, isTrue);
    expect(find.byKey(_banner), findsNothing);
  });
  testWidgets('Resume keeps the banner and raises no modal', (tester) async {
    final h = await _mount(tester, chatOpen: false);
    [
      AppLifecycleState.inactive,
      AppLifecycleState.hidden,
      AppLifecycleState.paused,
      AppLifecycleState.hidden,
      AppLifecycleState.inactive,
      AppLifecycleState.resumed,
    ].forEach(tester.binding.handleAppLifecycleStateChanged);
    await tester.pumpAndSettle();
    expect(find.byKey(_banner), findsOneWidget);
    expect(find.byType(AppDialog), findsNothing);
    expect(h.host.writes, 0);
  });
  for (final chatOpen in [true, false]) {
    testWidgets('Fresh open without a failed send shows no banner '
        '(chat open: $chatOpen)', (tester) async {
      final h = await _mount(tester, held: false, chatOpen: chatOpen);
      expect(find.byKey(_banner), findsNothing);
      expect(find.byType(AppDialog), findsNothing);
      expect(h.chat.state.creationOutcomeUnknown, isFalse);
      expect(h.chat.state.unresolvedCreationAttempt, isNull);
    });
  }
  testWidgets('A stored hold with no attempt is released on open', (
    tester,
  ) async {
    final h = _ResetHarness(held: false, chatOpen: false);
    addTearDown(() => h.dispose(tester));
    await h.host.setValue(
      'String',
      'flutter.$_envelopeKey',
      jsonEncode({
        ..._ResetHost._record(chatOpen: false),
        'creation': {'status': 'unknown', 'attemptId': null},
      }),
    );
    h.host.writes = 0;
    await h.mount(tester);
    expect(find.byKey(_banner), findsNothing);
    expect(h.chat.state.unresolvedCreationAttempt, isNull);
    // The release, then the chat the fixture's attachment creates once no
    // creation is held.
    expect(h.host.writes, 2);
    final envelope = await _envelope(h);
    expect((envelope['creation'] as Map)['status'], 'clear');
    expect(envelope['selectedChatId'], h.chat.state.storedChatId);
  });
  testWidgets('Banner Check history opens history only', (tester) async {
    final h = await _mount(tester, chatOpen: false);
    await tester.tap(find.byKey(_bannerHistory));
    await tester.pumpAndSettle();
    expect(find.byType(AssistantConversations), findsOneWidget);
    expect(find.byType(AppDialog), findsNothing);
    expect(h.host.writes, 0);
    expect(h.chat.state.creationOutcomeUnknown, isTrue);
    expect(h.chat.state.storedChatId, isNull);
  });
  testWidgets('Banner dismiss hides it for this attempt in this session', (
    tester,
  ) async {
    final h = await _mount(tester, chatOpen: false);
    await tester.tap(find.byKey(_bannerDismiss));
    await tester.pumpAndSettle();
    expect(find.byKey(_banner), findsNothing);
    // The durable hold and every stored byte are untouched.
    expect(h.host.writes, 0);
    expect(h.chat.state.creationOutcomeUnknown, isTrue);
    expect((await _envelope(h))['creation'], {
      'status': 'unknown',
      'attemptId': _attempt,
    });
    // Reopening the tab in the same session keeps it dismissed.
    await h.chat.loadWorkspace(_workspace);
    await tester.pumpAndSettle();
    expect(find.byKey(_banner), findsNothing);
    // A new app session has no dismissal memory.
    AssistantCreationHoldBanner.resetDismissals();
    await h.chat.loadWorkspace(_workspace);
    await tester.pumpAndSettle();
    expect(find.byKey(_banner), findsOneWidget);
  });
  testWidgets('Opening another chat keeps the creation hold', (tester) async {
    final h = await _mount(tester);
    await h.openHistory(tester);
    await h.selectHistory(tester, _other);
    await tester.pumpAndSettle();
    expect(h.chat.state.creationOutcomeUnknown, isTrue);
    expect(find.byKey(_banner), findsNothing);
    expect(
      await h.preferences.resetStore(_workspace).hasUnknownCreation(),
      isTrue,
    );
    expect(((await _envelope(h))['creation'] as Map)['status'], 'unknown');
  });
  for (final viaBanner in [false, true]) {
    testWidgets('Start a new chat from ${viaBanner ? 'banner' : 'history'} '
        'resolves the hold for good', (tester) async {
      final h = await _mount(tester, chatOpen: !viaBanner);
      final draft = h.controller.text;
      if (viaBanner) {
        await tester.tap(find.byKey(_bannerNew));
        await tester.pumpAndSettle();
        // The banner tap is the explicit consent; no second prompt appears.
        expect(find.byType(AppDialog), findsNothing);
      } else {
        await h.openHistory(tester);
        await h.begin(tester);
        expect(find.byType(AppDialog), findsOneWidget);
        await h.confirm(tester);
      }
      expect(h.host.writes, 2);
      expect(h.chat.state.storedChatId, isNull);
      final record = await _envelope(h);
      expect(record['selectedChatId'], isNull);
      expect(record['creation'], {'status': 'clear', 'attemptId': null});
      final consent = record['resetConsent'] as Map<String, dynamic>;
      expect(consent['informed'], isTrue);
      expect(consent['phase'], 'committed');
      expect(consent['operationId'], isNotEmpty);
      expect(consent['priorHold'], containsPair('status', 'unknown'));
      if (viaBanner) expect(h.controller.text, draft);
      // Reopening after an app restart finds nothing unsaved.
      AssistantCreationHoldBanner.resetDismissals();
      AssistantResetPreferences.revokeConsent(_envelopeKey);
      await h.chat.loadWorkspace(_workspace);
      await tester.pumpAndSettle();
      expect(h.chat.state.creationOutcomeUnknown, isFalse);
      expect(find.byKey(_banner), findsNothing);
    });
  }
  testWidgets('Unheld reset skips consent', (tester) async {
    final h = await _mount(tester, held: false);
    await h.openHistory(tester);
    await h.begin(tester);
    expect(find.byType(AppDialog), findsNothing);
    expect(h.host.writes, 2);
    expect(h.chat.state.storedChatId, isNull);
    expect(h.controller.text, isEmpty);
    expect(tester.takeException(), isNull);
  });
  for (final choice in ['Cancel', 'Check history']) {
    testWidgets('History $choice retains origin', (tester) async {
      final h = await _mount(tester);
      final draft = h.controller.value;
      final attachments = h.chat.state.composerAttachments;
      await h.openHistory(tester);
      await h.begin(tester);
      expect(h.host.writes, 0);
      await tester.tap(find.widgetWithText(AppButton, choice));
      await tester.pumpAndSettle();
      expect(h.controller.value, draft);
      expect(h.chat.state.composerAttachments, attachments);
      expect(h.chat.state.storedChatId, _saved);
      expect(await h.preferences.loadChatId(_workspace), _saved);
      expect(h.host.writes, 0);
      expect(find.byType(AssistantConversations), findsOneWidget);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('Cancel retains live presentation', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    await h.openHistory(tester);
    h.chrome.enterLiveMode(); // Synthetic presentation; no provider session.
    await tester.pumpAndSettle();
    await h.begin(tester);
    await tester.tap(find.widgetWithText(AppButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(h.chrome.state.isLiveMode, isTrue);
    expect(h.controller.value, draft);
    expect(h.chat.state.storedChatId, _saved);
    expect(h.host.writes, 0);
    expect(find.byType(AssistantConversations), findsOneWidget);
  });
  testWidgets('Actor ABA refuses stale consent', (tester) async {
    final h = await _mount(tester);
    await h.openHistory(tester);
    await h.begin(tester);
    final original = h.auth.state;
    h.auth.change(const AuthState.unauthenticated());
    await tester.pump();
    h.auth.change(original);
    await tester.pumpAndSettle();
    final afterScopeTransition = h.controller.value;
    await h.confirm(tester);
    expect(h.host.writes, 0);
    expect(h.controller.value, afterScopeTransition);
    expect(tester.takeException(), isNull);
  });
  testWidgets('Duplicate actions require one consent', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    await h.openHistory(tester);
    final newConversation = tester
        .widget<AppButton>(
          find.byKey(
            const ValueKey('shell-action-button-assistant-history-new'),
          ),
        )
        .onPressed!;
    // Invoke the actual navbar caller twice before presentation can mask it.
    newConversation();
    newConversation();
    await tester.pumpAndSettle();
    expect(find.byType(AppDialog), findsOneWidget);
    expect(h.host.writes, 0);
    await tester.tap(find.widgetWithText(AppButton, 'Cancel'));
    await tester.pumpAndSettle();
    expect(h.controller.value, draft);
    expect(h.host.writes, 0);
  });
  testWidgets('Edited draft keeps committed-stale UI', (tester) async {
    final h = await _mount(tester);
    h.host.holdAt = 2;
    final attachments = h.chat.state.composerAttachments;
    await h.openHistory(tester);
    await h.begin(tester);
    await h.confirm(tester);
    expect(h.host.entered.isCompleted, isTrue);
    h.controller.text = 'Synthetic newer draft';
    h.host.release.complete();
    await tester.pumpAndSettle();
    expect(h.controller.text, 'Synthetic newer draft');
    expect(h.chat.state.storedChatId, _saved);
    expect(h.chat.state.composerAttachments, attachments);
    expect(h.host.writes, 2);
    expect(
      find.textContaining('reset was saved for the earlier context'),
      findsOneWidget,
    );
    expect(find.byType(AssistantConversations), findsOneWidget);
  });
  testWidgets('Changed hold rejects prior consent', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    await h.openHistory(tester);
    await h.begin(tester);
    await h.host.replaceHeldRecord();
    await h.confirm(tester);
    expect(h.host.writes, 0);
    expect(h.controller.value, draft);
    expect(h.chat.state.storedChatId, _saved);
    expect(find.textContaining('A new chat was not started'), findsOneWidget);
  });
  testWidgets('Observed hold ABA rejects consent', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    final attachments = h.chat.state.composerAttachments;
    await h.openHistory(tester);
    await h.begin(tester);
    await h.host.replaceHeldRecord();
    expect(await h.preferences.loadChatId(_workspace), _saved);
    await h.host.replaceHeldRecord(revision: 1);
    await h.confirm(tester);
    expect(h.host.writes, 0);
    expect(h.controller.value, draft);
    expect(h.chat.state.composerAttachments, attachments);
    expect(h.chat.state.storedChatId, _saved);
    expect(find.textContaining('A new chat was not started'), findsOneWidget);
  });
  testWidgets('Unreadable hold retains origin', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    final attachments = h.chat.state.composerAttachments;
    await h.openHistory(tester);
    h.host.unreadable = true;
    await h.begin(tester);
    expect(find.widgetWithText(AppButton, 'Start a new chat'), findsNothing);
    expect(find.byType(AppDialog), findsOneWidget);
    expect(h.host.writes, 0);
    expect(h.controller.value, draft);
    expect(h.chat.state.composerAttachments, attachments);
    expect(h.chat.state.storedChatId, _saved);
    expect(
      find.textContaining('The reset could not be confirmed'),
      findsOneWidget,
    );
    h.host.unreadable = false;
  });
  testWidgets('Same-scope lock replacement denies', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    final attachments = h.chat.state.composerAttachments;
    await h.openHistory(tester);
    await h.begin(tester);
    await tester.runAsync(() async {
      h.lockRelease = Completer<void>();
      h.lockWork = AssistantResetPreferences.serialized(_envelopeKey, () async {
        await h.lockRelease!.future;
        await h.host.replaceHeldRecord();
        h.lockCompleted = true;
      });
    });
    await h.confirm(tester);
    await tester.runAsync(() async {
      h.lockRelease!.complete();
      await h.lockWork;
    });
    await tester.pumpAndSettle();
    expect(h.lockCompleted, isTrue);
    expect(h.host.writes, 0);
    expect(h.controller.value, draft);
    expect(h.chat.state.composerAttachments, attachments);
    expect(h.chat.state.storedChatId, _saved);
    expect(find.textContaining('A new chat was not started'), findsOneWidget);
  });
  testWidgets(
    'Leaving Conversations during reset preserves the committed receipt',
    (tester) async {
      final h = await _mount(tester);
      h.host.holdAt = 2;
      await h.openHistory(tester);
      await h.begin(tester);
      await h.confirm(tester);
      expect(h.host.entered.isCompleted, isTrue);
      h.router.go(Routes.assistant);
      await tester.pumpAndSettle();
      h.host.release.complete();
      await tester.pumpAndSettle();
      expect(h.chat.state.storedChatId, isNull);
      expect(await h.preferences.loadChatId(_workspace), isNull);
      expect(h.controller.text, isEmpty);
      expect(h.host.writes, 2);
      expect(
        h.router.routeInformationProvider.value.uri.path,
        Routes.assistant,
      );
      expect(tester.takeException(), isNull);
    },
  );
  for (final mode
      in 'failure| history| history ABA| context ABA| '
              'ACK committed| ACK false| ACK throw| '
              'ACK B| ACK ABA| ACK no-op| ACK legacy'
          .split('| ')) {
    testWidgets('Real reset boundary: $mode', (tester) async {
      final ack = mode.startsWith('ACK');
      final fault = mode == 'ACK false' || mode == 'ACK throw';
      final current = mode == 'ACK committed';
      final api = _CleanupApi(
        hold: !ack && mode != 'failure',
        fail: mode == 'failure',
      );
      final h = await _mount(tester, api: api);
      final messenger = tester.binding.defaultBinaryMessenger;
      const pcm = MethodChannel('flutter_pcm_sound/methods');
      final pcmCalls = <String>[];
      messenger.setMockMethodCallHandler(pcm, (call) async {
        pcmCalls.add(call.method);
        if (call.method == 'setup') {
          throw PlatformException(code: 'synthetic-audio-admission');
        }
        return true;
      });
      addTearDown(() => messenger.setMockMethodCallHandler(pcm, null));
      addTearDown(() {
        if (!api.release.isCompleted) api.release.complete();
      });
      final element = tester.element(
        find.byKey(const ValueKey('assistant-workspace-content')),
      );
      final live = element.read<AssistantLiveCubit>();
      final shell = element.read<AssistantShellCubit>();
      var networkAttempts = 0;
      var preparationCompleted = false;
      final preparing = HttpOverrides.runZoned(
        () => live.prepareSession(wsId: _workspace, chatId: _saved),
        createHttpClient: (_) {
          networkAttempts++;
          throw StateError('Provider connection forbidden in this fixture');
        },
      ).whenComplete(() => preparationCompleted = true);
      await tester.pumpAndSettle();
      expect(preparationCompleted, isTrue);
      await preparing;
      expect(pcmCalls, contains('setup'));
      expect(live.state.status, AssistantLiveConnectionStatus.error);
      expect(live.state.scopeKey, 'synthetic-scope');
      expect(live.state.error, AssistantLiveFailure.unknown);
      expect(networkAttempts, 0);
      expect(api.posts, 1);
      final baseline = h.host.writes;
      expect(baseline, 1);
      final before = h.chat.state;
      final draft = h.controller.value;
      if (ack) h.host.holdAt = baseline + 2;
      if (fault) {
        h.host.faultAt = baseline + 2;
        h.host.throws = mode == 'ACK throw';
      }
      await h.openHistory(tester);
      h.chrome.enterLiveMode();
      await tester.pumpAndSettle();
      await h.begin(tester);
      await h.confirm(tester);
      expect(h.host.writes - baseline, 2);
      final resetIds = h.repository.ids;
      final saves = <Future<void>>[];
      Future<bool>? legacyReset;
      var userWrites = 0;
      String? selected;
      if (ack) {
        expect(h.host.entered.isCompleted, isTrue);
        expect(h.controller.value, draft);
        expect(h.chat.state.composerAttachments, before.composerAttachments);
        expect(h.chat.state.storedChatId, _liveSaved);
        if (!current && !fault) {
          if (mode == 'ACK legacy') {
            legacyReset = shell.resetWorkspaceContextAcknowledged(
              'personal',
              () => true,
            );
          } else {
            saves.add(
              shell.setWorkspaceContextId(
                mode == 'ACK no-op' ? 'personal' : 'synthetic-B',
              ),
            );
            await tester.pumpAndSettle();
            if (mode == 'ACK ABA') {
              saves.add(shell.setWorkspaceContextId('personal'));
            }
          }
          userWrites = mode == 'ACK ABA' ? 2 : 1;
        }
        await tester.pumpAndSettle();
        expect(h.host.writes - baseline, 2);
        h.host.release.complete();
        await tester.pumpAndSettle();
        for (final save in saves) {
          await save;
        }
        if (legacyReset != null) {
          final accepted = await legacyReset;
          expect(accepted, isTrue);
        }
        selected = current ? null : _liveSaved;
      } else if (mode.startsWith('history')) {
        await h.selectHistory(tester, _other);
        if (mode == 'history ABA') {
          await h.openHistory(tester);
          await h.selectHistory(tester, _saved);
        }
        selected = mode == 'history' ? _other : _saved;
        userWrites = mode == 'history' ? 1 : 2;
      } else if (mode == 'context ABA') {
        await shell.setWorkspaceContextId('synthetic-other-context');
        await shell.setWorkspaceContextId('personal');
        await tester.pumpAndSettle();
        userWrites = 2;
      }
      if (api.hold) {
        api.release.complete();
        await tester.pumpAndSettle();
      }
      expect(h.repository.ids, resetIds + (current ? 1 : 0));
      final persisted = ack ? (fault ? _liveSaved : null) : selected;
      expect(await h.preferences.loadChatId(_workspace), persisted);
      expect(h.chat.state.storedChatId, selected);
      expect(h.host.writes - baseline, 2 + userWrites);
      expect(api.deletes, ack && !current ? <String>[] : [_sessionPath]);
      expect(api.entered, !ack || current);
      expect(
        live.state.status,
        ack && !current
            ? AssistantLiveConnectionStatus.error
            : AssistantLiveConnectionStatus.disconnected,
      );
      expect(h.controller.text, current ? '' : draft.text);
      if (!current) expect(h.controller.value, draft);
      if (current) expect(h.chat.state.composerAttachments, isEmpty);
      if (ack && !current) {
        expect(h.chat.state.composerAttachments, before.composerAttachments);
        expect(h.chat.state.fallbackChatId, before.fallbackChatId);
        expect(h.chrome.state.isLiveMode, isTrue);
      }
      expect(
        find.byType(AssistantConversations),
        current || mode.startsWith('history') ? findsNothing : findsOneWidget,
      );
      if (!current) {
        final message = mode == 'failure'
            ? 'reset was saved, but finishing this screen failed'
            : fault
            ? 'The reset could not be confirmed'
            : 'reset was saved for the earlier context';
        expect(find.textContaining(message), findsOneWidget);
        expect(find.textContaining('private fixture'), findsNothing);
        await tester.tap(find.widgetWithText(AppButton, 'Done'));
        await tester.pumpAndSettle();
      }
      expect(api.deletes, hasLength(ack && !current ? 0 : 1));
      expect(h.host.writes - baseline, 2 + userWrites);
      expect(tester.takeException(), isNull);
    });
  }
  testWidgets('Draft ABA retains origin', (tester) async {
    final h = await _mount(tester);
    final draft = h.controller.value;
    await h.openHistory(tester);
    await h.begin(tester);
    h.controller.text = 'Synthetic edited draft';
    h.controller.value = draft;
    await h.confirm(tester);
    expect(h.host.writes, 0);
    expect(h.controller.value, draft);
    expect(h.chat.state.storedChatId, _saved);
  });
}
