import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/app_router_access_redirects.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/features/apps/registry/app_registry.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/lumen_module.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/view/lumen_chat_page.dart';
import 'package:mobile/features/lumen/view/lumen_data_page.dart';
import 'package:mobile/features/lumen/view/lumen_graph_page.dart';
import 'package:mobile/features/lumen/view/lumen_settings_page.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_section.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:mobile/l10n/l10n.dart';
import 'package:shared_preferences/shared_preferences.dart';

import 'lumen_test_fakes.dart';

void main() {
  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  group('Lumen experiment gate & router redirect', () {
    test('defaults off and persists toggle via SharedPreferences', () async {
      final cubit = LumenExperimentCubit();
      addTearDown(cubit.close);
      await cubit.load();
      expect(cubit.state.loaded, isTrue);
      expect(cubit.state.enabled, isFalse);

      expect(
        shouldRedirectDisabledLumenRoutes(Routes.lumen, cubit.state),
        isTrue,
      );
      expect(
        shouldRedirectDisabledLumenRoutes(Routes.lumenGraph, cubit.state),
        isTrue,
      );

      await cubit.setEnabled(true);
      expect(cubit.state.enabled, isTrue);
      expect(
        shouldRedirectDisabledLumenRoutes(Routes.lumen, cubit.state),
        isFalse,
      );

      final prefs = await SharedPreferences.getInstance();
      expect(prefs.getBool(lumenExperimentPreferenceKey), isTrue);
    });

    testWidgets('Settings Experiments toggles Lumen visibility reactively', (
      tester,
    ) async {
      final expCubit = LumenExperimentCubit(initiallyLoaded: true);
      addTearDown(expCubit.close);

      var visible = false;
      await tester.pumpWidget(
        BlocProvider.value(
          value: expCubit,
          child: MaterialApp(
            localizationsDelegates: AppLocalizations.localizationsDelegates,
            supportedLocales: AppLocalizations.supportedLocales,
            home: Scaffold(
              body: Builder(
                builder: (context) {
                  visible = lumenModuleAccessAvailable(context);
                  return Column(
                    children: [
                      const ExperimentsSettingsSection(),
                      Text('visible:$visible'),
                    ],
                  );
                },
              ),
            ),
          ),
        ),
      );
      await tester.pumpAndSettle();
      expect(find.text('visible:false'), findsOneWidget);
      expect(find.text('Lumen'), findsOneWidget);

      await tester.tap(find.byKey(const ValueKey('settings-experiment-lumen')));
      await tester.pumpAndSettle();
      expect(expCubit.state.enabled, isTrue);
      expect(find.text('visible:true'), findsOneWidget);
      expect(AppRegistry.moduleById('lumen'), isNotNull);
    });
  });

  group('Lumen unified sidebar and core views', () {
    testWidgets(
      'registers Back first + Data nav item in ShellMiniNav and renders Data',
      (tester) async {
        final miniNavCubit = ShellMiniNavCubit();
        final titleCubit = ShellTitleOverrideCubit();
        final workspaceCubit = LumenWorkspaceCubit(
          storeOpener: LumenStore.inMemory,
          secretStore: LumenSecretStore(storage: InMemorySecureStorage()),
        );
        addTearDown(miniNavCubit.close);
        addTearDown(titleCubit.close);
        await workspaceCubit.ensureInitialized();

        final router = GoRouter(
          initialLocation: Routes.lumen,
          routes: [
            GoRoute(
              path: Routes.lumen,
              builder: (_, _) => const Scaffold(body: LumenDataPage()),
            ),
            GoRoute(
              path: Routes.lumenChat,
              builder: (_, _) => const Scaffold(body: LumenChatPage()),
            ),
            GoRoute(
              path: Routes.lumenGraph,
              builder: (_, _) => const Scaffold(body: LumenGraphPage()),
            ),
            GoRoute(
              path: Routes.lumenSettings,
              builder: (_, _) => const Scaffold(body: LumenSettingsPage()),
            ),
          ],
        );
        addTearDown(router.dispose);

        await tester.pumpWidget(
          MultiBlocProvider(
            providers: [
              BlocProvider.value(value: miniNavCubit),
              BlocProvider.value(value: titleCubit),
              BlocProvider.value(value: workspaceCubit),
            ],
            child: MaterialApp.router(
              localizationsDelegates: AppLocalizations.localizationsDelegates,
              supportedLocales: AppLocalizations.supportedLocales,
              routerConfig: router,
            ),
          ),
        );
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));

        final reg = miniNavCubit.state.resolveForLocation(Routes.lumen);
        expect(reg, isNotNull);
        expect(reg!.items.first.id, 'back');
        expect(reg.items.map((i) => i.id), [
          'back',
          'lumen-data',
          'lumen-chat',
          'lumen-studio',
          'lumen-graph',
          'lumen-insights',
          'lumen-logs',
          'lumen-guide',
          'lumen-settings',
        ]);

        // Load starter scenario and confirm records render across Lumen tabs.
        await workspaceCubit.loadStarterScenario();
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.text('Local-First Architecture'), findsOneWidget);

        router.go(Routes.lumenGraph);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.textContaining('Review'), findsOneWidget);

        router.go(Routes.lumenChat);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.text('Ask your local records'), findsOneWidget);

        router.go(Routes.lumenSettings);
        await tester.pump();
        await tester.pump(const Duration(milliseconds: 200));
        expect(find.text('AI provider keys (OS keychain)'), findsOneWidget);

        await tester.pumpWidget(const SizedBox.shrink());
        await workspaceCubit.close();
      },
    );
  });
}
