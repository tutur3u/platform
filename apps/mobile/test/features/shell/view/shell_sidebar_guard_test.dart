import 'dart:async';

import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:mobile/core/router/draft_route_guard.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/models/workspace.dart';
import 'package:mobile/data/repositories/workspace_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/apps/widgets/app_launcher_tile.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/cms/cubit/cms_access_cubit.dart';
import 'package:mobile/features/mail/data/mail_repository.dart';
import 'package:mobile/features/mail/view/mail_composer.dart';
import 'package:mobile/features/shell/view/shell_sidebar_account.dart';
import 'package:mobile/features/shell/view/shell_sidebar_workspace_switcher.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mobile/features/workspace/widgets/workspace_picker_body.dart';
import 'package:mobile/features/workspace/widgets/workspace_visibility_sheet.dart';
import 'package:mocktail/mocktail.dart';
import 'package:supabase_flutter/supabase_flutter.dart' show User;

import '../../../helpers/fake_sidebar_preferences.dart';
import 'shell_rail_harness.dart';

class _Cms extends MockCubit<CmsAccessState> implements CmsAccessCubit {}

class _Mail extends Mock implements MailRepository {}

class _Workspaces extends Mock implements WorkspaceRepository {}

const _user = User(
  id: 'fixture',
  email: 'fixture@example.test',
  appMetadata: {},
  userMetadata: {},
  aud: 'authenticated',
  createdAt: '',
);
const _studio = Workspace(id: 'studio', name: 'Studio');
const _sandbox = Workspace(id: 'sandbox', name: 'Sandbox');
const _created = Workspace(id: 'created', name: 'Test workspace');
const _state = WorkspaceState(
  status: WorkspaceStatus.loaded,
  currentWorkspace: _studio,
  workspaces: [_studio, _sandbox],
);

Future<RailShell> _pump(
  WidgetTester tester, {
  CmsAccessCubit? cms,
  GlobalKey<NavigatorState>? mail,
  WorkspaceState scope = _state,
}) {
  useShellWindow(tester, const Size(1440, 900));
  final observer = DraftRouteGuard.instance.toObserver();
  return pumpRailShell(
    tester,
    mail == null ? Routes.apps : Routes.mail,
    authState: const AuthState.authenticated(_user),
    workspaceState: scope,
    cms: cms,
    homePage: (_) => const SizedBox.shrink(),
    page: (route) => route != Routes.mail
        ? railPlaceholderPage(route)
        : ScaffoldMessenger(
            child: Navigator(
              key: mail,
              observers: [observer],
              onGenerateRoute: (_) => MaterialPageRoute<void>(
                builder: (_) => const Scaffold(body: Text('Inbox')),
              ),
            ),
          ),
  );
}

/// Opens the desktop apps dialog from the sidebar brand and finds the tile
/// for [id] in it.
Future<Finder> _openAppTile(WidgetTester tester, String id) async {
  await tester.tap(find.byKey(const ValueKey('sidebar-app-launcher')));
  await settleShell(tester);
  return find
      .descendant(
        of: find.byKey(const ValueKey('apps-picker-dialog')),
        matching: find.byWidgetPredicate(
          (widget) => widget is AppLauncherTile && widget.module.id == id,
        ),
      )
      .first;
}

Finder _appTiles(String id) => find.byWidgetPredicate(
  (widget) => widget is AppLauncherTile && widget.module.id == id,
);

void main() {
  useFakeSidebarPreferences();
  setUpAll(() => registerFallbackValue(() {}));
  setUp(mockShellBackChannel);

  test('late creation cannot populate the next account or its cache', () async {
    final repo = _Workspaces();
    final creation = Completer<WorkspaceCreationResult>();
    when(() => repo.authenticatedUserId).thenReturn('fixture');
    when(
      () => repo.createWorkspace(
        'Test workspace',
        expectedUserId: 'fixture',
        checkScope: any(named: 'checkScope'),
      ),
    ).thenAnswer((_) => creation.future);
    when(repo.clearSelectedWorkspace).thenAnswer((_) async {});
    final workspace = WorkspaceCubit(workspaceRepository: repo);
    addTearDown(workspace.close);
    final pending = workspace.createWorkspace('Test workspace');
    await workspace.clearWorkspaces();
    when(() => repo.authenticatedUserId).thenReturn('another');
    creation.complete(
      const WorkspaceCreationResult(
        workspace: _created,
        avatarUploadFailed: false,
      ),
    );
    await expectLater(pending, throwsA(isA<WorkspaceCreationCancelled>()));
    expect(workspace.state.workspaces, isEmpty);
    expect(workspace.state.isCreating, isFalse);
    verifyNever(() => repo.saveCachedWorkspaces(any()));
  });

  testWidgets('unresolved workspace modules cannot launch from the sidebar', (
    tester,
  ) async {
    final shell = await _pump(
      tester,
      scope: _state.copyWith(
        currentWorkspace: _sandbox,
        moduleVisibilityStatus: WorkspaceStatus.loading,
      ),
    );
    expect(find.byKey(const ValueKey('sidebar-app-tasks')), findsNothing);
    final launcher = find.byKey(const ValueKey('sidebar-app-launcher'));
    final tabs = tester.element(launcher).read<AppTabCubit>();
    await tester.tap(launcher);
    await settleShell(tester);
    expect(shell.path, Routes.apps);
    expect(tabs.state.shouldAutoFocus, isFalse);
    expect(tabs.state.selectedId, isNull);
  });

  testWidgets(
    'visibility revoked before a rebuild blocks a stale app tile',
    (tester) async {
      final shell = await _pump(tester);
      final row = await _openAppTile(tester, 'tasks');
      final tabs = tester.element(row).read<AppTabCubit>();
      final workspace = tester.element(row).read<WorkspaceCubit>();
      when(() => workspace.state).thenReturn(
        _state.copyWith(moduleVisibilityStatus: WorkspaceStatus.loading),
      );
      await tester.tap(row);
      await settleShell(tester);
      expect(shell.path, Routes.apps);
      expect(tabs.state.selectedId, isNull);
    },
  );

  testWidgets('a disabled CMS refresh leaves Tasks launchable', (tester) async {
    final cms = _Cms();
    final states = StreamController<CmsAccessState>();
    addTearDown(states.close);
    whenListen(
      cms,
      states.stream,
      initialState: const CmsAccessState(status: CmsAccessStatus.loading),
    );
    final shell = await _pump(tester, cms: cms);
    states.add(
      const CmsAccessState(status: CmsAccessStatus.loaded, wsId: 'studio'),
    );
    await settleShell(tester);
    expect(cms.state.isUnavailable, isTrue);
    final tasks = await _openAppTile(tester, 'tasks');
    expect(_appTiles('cms'), findsNothing);
    await tester.tap(tasks);
    await settleShell(tester);
    expect(shell.path, Routes.tasks);
  });

  testWidgets('revoked CMS cannot launch before the next build', (
    tester,
  ) async {
    final cms = _Cms();
    whenListen(
      cms,
      const Stream<CmsAccessState>.empty(),
      initialState: const CmsAccessState(
        status: CmsAccessStatus.loaded,
        enabled: true,
        wsId: 'studio',
      ),
    );
    final shell = await _pump(tester, cms: cms);
    final row = await _openAppTile(tester, 'cms');
    final tabs = tester.element(row).read<AppTabCubit>();
    when(() => cms.state).thenReturn(
      const CmsAccessState(status: CmsAccessStatus.loaded, wsId: 'studio'),
    );
    await tester.tap(row);
    await settleShell(tester);
    expect(shell.path, Routes.apps);
    expect(tabs.state.selectedId, isNull);
  });

  testWidgets(
    'Mail draft survives sidebar exits, switching, creation and Manage',
    (tester) async {
      final mail = GlobalKey<NavigatorState>();
      final shell = await _pump(tester, mail: mail);
      final repository = _Mail();
      when(
        () => repository.saveDraft(
          any(),
          any(),
          any(),
          draftId: any(named: 'draftId'),
        ),
      ).thenThrow(StateError('offline'));
      unawaited(
        mail.currentState!.push(
          MailComposerRoute(
            builder: (_) => MailComposer(
              repository: repository,
              workspaceId: 'studio',
              mailboxId: 'inbox',
              fromAddress: 'fixture@example.test',
            ),
          ),
        ),
      );
      await settleShell(tester);
      final l10n = shellL10n(tester);
      const draft = 'Preserve this subject';
      await tester.enterText(
        find
            .descendant(
              of: find.byType(MailComposer),
              matching: find.byType(TextField),
            )
            .at(3),
        draft,
      );
      await settleShell(tester);
      expect(DraftRouteGuard.instance.hasBlockingRoute, isTrue);
      final switcher = find.byKey(shellSidebarWorkspaceSwitcherKey);
      final workspace = tester.element(switcher).read<WorkspaceCubit>();
      final tabs = tester.element(switcher).read<AppTabCubit>();
      for (final key in [
        'sidebar-brand-home',
        'sidebar-app-launcher',
        'sidebar-settings',
      ]) {
        await tester.tap(find.byKey(ValueKey(key)));
        await settleShell(tester);
        expect(shell.path, Routes.mail);
        expect(find.text(draft), findsOneWidget);
      }
      expect(tabs.state.shouldAutoFocus, isFalse);
      for (final key in [
        workspacePickerRowKey(_sandbox.id),
        const ValueKey('workspace-picker-create'),
        const ValueKey('workspace-picker-manage'),
      ]) {
        await tester.tap(switcher);
        await settleShell(tester);
        await tester.tap(find.byKey(key));
        await settleShell(tester);
        expect(find.byKey(workspacePickerFilterKey), findsNothing);
        expect(find.text(l10n.workspaceCreateTitle), findsNothing);
        expect(find.byType(WorkspaceVisibilitySheet), findsNothing);
        expect(find.text(draft), findsOneWidget);
      }
      verifyNever(() => workspace.selectWorkspace(_sandbox));
      for (final label in [
        l10n.profileTitle,
        l10n.accountFeedback,
        l10n.notificationsTitle,
        l10n.authManageAccounts,
        l10n.authLogOut,
      ]) {
        await tester.tap(find.byTooltip(l10n.authAccountsTitle));
        await settleShell(tester);
        if (label == l10n.profileTitle) {
          await tester.tap(find.byKey(shellAccountMenuHeaderKey));
          await settleShell(tester);
        }
        await tester.tap(
          find.descendant(
            of: find.byType(MenuItemButton),
            matching: find.text(label),
          ),
        );
        await settleShell(tester);
        expect(shell.path, Routes.mail);
        expect(find.text(draft), findsOneWidget);
        expect(find.text(l10n.authLogOutConfirmDialogTitle), findsNothing);
      }
      verifyNever(shell.auth.signOutCurrentAccount);
      await tester.longPress(railItem(l10n.navBack));
      await settleShell(tester);
      expect(find.text(draft), findsOneWidget);
      // Regular Back uses the composer's PopScope. An offline save vetoes exit.
      await tester.tap(railItem(l10n.navBack));
      await settleShell(tester);
      verify(
        () => repository.saveDraft(
          any(),
          any(),
          any(),
          draftId: any(named: 'draftId'),
        ),
      ).called(1);
      expect(find.text(draft), findsOneWidget);
      expect(shell.path, Routes.mail);
      expect(tester.takeException(), isNull);
    },
  );

  testWidgets(
    'creation completing after a workspace switch cannot select its result',
    (tester) async {
      await _pump(tester);
      final l10n = shellL10n(tester);
      final switcher = find.byKey(shellSidebarWorkspaceSwitcherKey);
      final workspace = tester.element(switcher).read<WorkspaceCubit>();
      final creation = Completer<WorkspaceCreationResult>();
      when(
        () => workspace.createWorkspace('Test workspace'),
      ).thenAnswer((_) => creation.future);
      await tester.tap(switcher);
      await settleShell(tester);
      await tester.tap(find.byKey(const ValueKey('workspace-picker-create')));
      await settleShell(tester);
      await tester.enterText(find.byType(EditableText).last, 'Test workspace');
      await tester.tap(find.text(l10n.workspaceCreateSubmit).last);
      await settleShell(tester);
      verify(() => workspace.createWorkspace('Test workspace')).called(1);
      when(
        () => workspace.state,
      ).thenReturn(_state.copyWith(currentWorkspace: _sandbox));
      creation.complete(
        const WorkspaceCreationResult(
          workspace: _created,
          avatarUploadFailed: false,
        ),
      );
      await settleShell(tester);
      verifyNever(() => workspace.selectWorkspace(_created));
      expect(find.text(l10n.workspaceCreateTitle), findsNothing);
      expect(tester.takeException(), isNull);
    },
  );
}
