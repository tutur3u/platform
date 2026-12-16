import 'package:bloc_test/bloc_test.dart';
import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/data/repositories/settings_repository.dart';
import 'package:mobile/features/apps/cubit/app_tab_cubit.dart';
import 'package:mobile/features/assistant/cubit/assistant_chrome_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/auth/cubit/auth_state.dart';
import 'package:mobile/features/mail/view/mail_page.dart';
import 'package:mobile/features/mail/view/mail_reader.dart';
import 'package:mobile/features/shell/cubit/shell_chrome_actions_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_profile_state.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/features/shell/view/shell_page.dart';
import 'package:mobile/features/shell/view/shell_route_transition.dart';
import 'package:mobile/features/workspace/cubit/workspace_cubit.dart';
import 'package:mobile/features/workspace/cubit/workspace_state.dart';
import 'package:mocktail/mocktail.dart';

import '../../helpers/design_render_harness.dart';
import '../../helpers/pump_app.dart';
import 'mail_preview_harness.dart';

class _Auth extends MockCubit<AuthState> implements AuthCubit {}

class _Workspaces extends MockCubit<WorkspaceState> implements WorkspaceCubit {}

class _Profile extends MockCubit<ShellProfileState>
    implements ShellProfileCubit {}

/// Mail inside the real shell at desktop window sizes: the wide labelled
/// sidebar and the narrow icon rail. Writes PNGs only when
/// `DESIGN_RENDER_DIR` is set; otherwise it checks the desktop anatomy.
void main() {
  setUpAll(() async {
    await DesignRender.loadFonts();
    if (DesignRender.outputDir != null) {
      // shadcn text styles name the package's Geist family.
      final geist = FontLoader('packages/shadcn_flutter/GeistSans');
      for (final weight in ['Regular', 'Medium', 'SemiBold', 'Bold']) {
        geist.addFont(
          rootBundle.load(
            'packages/shadcn_flutter/lib/fonts/Geist-$weight.otf',
          ),
        );
      }
      await geist.load();
    }
    TestDefaultBinaryMessengerBinding.instance.defaultBinaryMessenger
        .setMockMethodCallHandler(
          const MethodChannel('mobile/shell_back'),
          (_) async => null,
        );
  });

  for (final (name, size) in [
    ('wide', const Size(1440, 900)),
    ('narrow', const Size(1024, 720)),
  ]) {
    testWidgets('desktop mail $name: one sidebar, edge-to-edge reader', (
      tester,
    ) async {
      useMailKeyboardPlatform();
      setMailSurface(tester, size);
      final repository = MailPreviewRepository();
      stubMailPreview(repository, latency: Duration.zero);
      when(() => repository.organization('ws', 'box')).thenAnswer(
        (_) async => {
          'labels': [
            {'id': 'security', 'name': 'Security', 'color': 'red'},
            {'id': 'billing', 'name': 'Billing', 'color': 'blue'},
          ],
        },
      );

      final auth = _Auth();
      final workspaces = _Workspaces();
      final profile = _Profile();
      final tabs = AppTabCubit(settingsRepository: SettingsRepository());
      final titles = ShellTitleOverrideCubit();
      whenListen(
        auth,
        const Stream<AuthState>.empty(),
        initialState: const AuthState.unauthenticated(),
      );
      whenListen(
        workspaces,
        const Stream<WorkspaceState>.empty(),
        initialState: const WorkspaceState(),
      );
      whenListen(
        profile,
        const Stream<ShellProfileState>.empty(),
        initialState: const ShellProfileState(),
      );
      final router = GoRouter(
        initialLocation: Routes.mail,
        routes: [
          ShellRoute(
            builder: (context, state, child) => BlocProvider(
              create: (_) => AssistantChromeCubit(),
              child: ShellPage(
                matchedLocation: state.uri.path,
                routePattern: state.fullPath,
                enableDebugLogs: false,
                homePageBuilder: (_) => const SizedBox.shrink(),
                child: child,
              ),
            ),
            routes: shellTransitionRoutes([
              GoRoute(
                path: Routes.home,
                builder: (_, _) => const SizedBox.shrink(),
              ),
              GoRoute(
                path: Routes.mail,
                builder: (_, _) => Navigator(
                  onGenerateRoute: (_) => MaterialPageRoute<void>(
                    builder: (_) => MailWorkspace(
                      workspaceId: 'ws',
                      repository: repository,
                    ),
                  ),
                ),
              ),
            ]),
          ),
        ],
      );
      addTearDown(router.dispose);
      await tester.pumpAppRouter(
        router,
        wrap: (app) => MultiBlocProvider(
          providers: [
            BlocProvider.value(value: tabs),
            BlocProvider<AuthCubit>.value(value: auth),
            BlocProvider<WorkspaceCubit>.value(value: workspaces),
            BlocProvider<ShellProfileCubit>.value(value: profile),
            BlocProvider(create: (_) => ShellMiniNavCubit()),
            BlocProvider.value(value: titles),
            BlocProvider(create: (_) => ShellChromeActionsCubit()),
          ],
          child: RepaintBoundary(key: DesignRenderApp.boundaryKey, child: app),
        ),
      );
      await settleMail(tester);
      expect(tester.takeException(), isNull);
      await DesignRender.capture(tester, 'mail-desktop/$name-inbox');

      await tester.tap(find.text('Synthetic subject 0').first);
      await settleMail(tester);
      expect(find.byType(MailReader), findsOneWidget);
      expect(tester.takeException(), isNull);
      await DesignRender.capture(tester, 'mail-desktop/$name-reader');

      await tester.sendKeyEvent(LogicalKeyboardKey.keyE);
      await settleMail(tester);
      expect(tester.takeException(), isNull);
      await DesignRender.capture(tester, 'mail-desktop/$name-archived');

      // The one sidebar resizes with snapping and collapses to icons.
      final handle = find.byKey(const ValueKey('sidebar-resize-handle'));
      expect(handle, findsOneWidget);
      await tester.drag(handle, const Offset(64, 0));
      await settleMail(tester);
      await DesignRender.capture(tester, 'mail-desktop/$name-sidebar-wide');
      await tester.drag(handle, const Offset(-400, 0));
      await settleMail(tester);
      expect(find.text('Compose'), findsNothing);
      await DesignRender.capture(tester, 'mail-desktop/$name-sidebar-icons');

      // Collapsed to icons, the logo opens the apps switcher over the page.
      await tester.tap(find.byKey(const ValueKey('sidebar-brand-home')));
      await settleMail(tester);
      expect(find.byKey(const ValueKey('apps-picker-dialog')), findsOneWidget);
      await DesignRender.capture(tester, 'mail-desktop/$name-apps-dialog');
      await tester.sendKeyEvent(LogicalKeyboardKey.escape);
      await settleMail(tester);

      await drain(tester);
      await tabs.close();
      await titles.close();
    });
  }
}
