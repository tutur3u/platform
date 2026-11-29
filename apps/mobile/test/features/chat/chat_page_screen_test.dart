import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/sources/api_client.dart';
import 'package:mobile/features/chat/cubit/chat_cubit.dart';
import 'package:mobile/features/chat/data/chat_realtime_client.dart';
import 'package:mobile/features/chat/models/chat_models.dart';
import 'package:mobile/features/chat/view/chat_page.dart';
import 'package:mobile/features/chat/widgets/chat_composer.dart';
import 'package:mobile/features/shell/view/persistent_shell_dock.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../../helpers/mobile_screen_test_harness.dart';
import '../../helpers/pump_app.dart';
import 'chat_render_fixtures.dart';

class _Realtime extends Mock implements ChatRealtimeClient {}

class _Repository extends ChatFixtureRepository {
  _Repository(super.api);

  final firstLoad = Completer<ChatConversationPage>();
  int loads = 0;

  @override
  Future<ChatConversationPage> listConversations(
    String wsId, {
    ChatArchivedFilter archived = ChatArchivedFilter.active,
    int limit = 40,
    int offset = 0,
    bool forceRefresh = false,
  }) => switch (++loads) {
    1 => firstLoad.future,
    2 => Future.value(const ChatConversationPage(conversations: [])),
    _ => super.listConversations(
      wsId,
      archived: archived,
      limit: limit,
      offset: offset,
      forceRefresh: forceRefresh,
    ),
  };
}

void main() {
  setUpAll(initScreenTestSupabase);

  testWidgets('Chat recovers, enters a thread and returns via dock Back', (
    tester,
  ) async {
    final api = ChatFixtureApi();
    when(() => api.getJson(any())).thenAnswer((_) async => <String, dynamic>{});
    when(() => api.postJson(any(), any())).thenAnswer((_) async => {});
    final repo = _Repository(api);
    final realtime = _Realtime();
    when(
      () =>
          realtime.connect(any(), conversationId: any(named: 'conversationId')),
    ).thenAnswer((_) => const Stream.empty());
    when(realtime.dispose).thenReturn(null);
    const workspace = Workspace(id: 'ws-1', name: 'Chat Studio');
    final handle = await pumpScreenInShell(
      tester,
      initialLocation: Routes.chat,
      locale: const Locale('vi'),
      workspaceState: const WorkspaceState(
        status: WorkspaceStatus.loaded,
        currentWorkspace: workspace,
        workspaces: [workspace],
      ),
      routes: [
        GoRoute(
          path: Routes.chat,
          builder: (_, _) => routedTestPage(
            ChatPage(
              cubitFactory: (actor) => ChatCubit(
                repository: repo,
                realtimeClient: realtime,
                currentUserId: () => actor,
              ),
            ),
          ),
        ),
      ],
    );
    final l10n = screenL10n(tester);
    expect(l10n.localeName, 'vi');
    final loading = find.byType(AppSkeletonRows);
    final retry = find.text(l10n.chatRetry);
    final empty = find.text(l10n.chatNoConversationsTitle);
    expect(loading, findsOneWidget);
    expect(empty, findsNothing);

    repo.firstLoad.completeError(
      const ApiException(
        message: 'Synthetic chat unavailable',
        statusCode: 503,
      ),
    );
    await pumpScreenFrames(tester);
    expect(retry, findsOneWidget);
    expect(loading, findsNothing);
    await tester.tap(retry);
    await pumpScreenFrames(tester);
    expect(empty, findsOneWidget);
    expect(retry, findsNothing);

    await tester.drag(find.byType(Scrollable), const Offset(0, 300));
    await pumpScreenFrames(tester);
    final conversation = find.text('design-review');
    expect(conversation, findsOneWidget);
    expect(repo.loads, 3);
    await expectPhoneScreenMatrix(tester);

    final search = find.byKey(const ValueKey('shell-search-query'));
    await tapScreenShellAction(
      tester,
      id: 'chat-search',
      label: l10n.chatSearch,
    );
    expect(tester.widget<AppSearchField>(search).placeholder, l10n.chatSearch);
    expect(find.byType(EditableText), findsOneWidget);
    await tester.tap(
      find.byTooltip(
        MaterialLocalizations.of(tester.element(search)).closeButtonTooltip,
      ),
    );
    await pumpScreenFrames(tester);
    expect(search, findsNothing);

    await tester.tap(conversation);
    await pumpScreenFrames(tester);
    expect(handle.router.state.uri.queryParameters['conversationId'], 'design');
    final composer = find.byType(ChatComposer);
    final messageField = find.descendant(
      of: composer,
      matching: find.byType(AppTextField),
    );
    expect(
      tester.widget<AppTextField>(messageField).placeholder,
      l10n.chatMessagePlaceholder,
    );
    expect(find.byType(EditableText), findsOneWidget);
    await expectPhoneScreenMatrix(tester);
    expect(
      tester.getBottomLeft(composer).dy,
      lessThanOrEqualTo(
        tester.getTopLeft(find.byType(PersistentShellDock)).dy + 1,
      ),
    );

    await tester.tap(find.byKey(const ValueKey('shell-dock-back')));
    await pumpScreenFrames(tester);
    expect(handle.router.state.uri.queryParameters['conversationId'], isNull);
    expect(composer, findsNothing);
    expect(conversation, findsOneWidget);
    expectNoLayoutOrFrameworkErrors(tester);
  });
}
