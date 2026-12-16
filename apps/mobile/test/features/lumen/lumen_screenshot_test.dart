import 'dart:io';
import 'dart:ui' as ui;

import 'package:flutter/material.dart';
import 'package:flutter/rendering.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:flutter_test/flutter_test.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/theme/sorbet/sorbet_preferences.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/data/lumen_store.dart';
import 'package:mobile/features/lumen/lumen_module.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/view/lumen_data_page.dart';
import 'package:mobile/features/settings/view/experiments/experiments_settings_section.dart';
import 'package:mobile/features/shell/cubit/shell_mini_nav_cubit.dart';
import 'package:mobile/features/shell/cubit/shell_title_override_cubit.dart';
import 'package:shared_preferences/shared_preferences.dart';

import '../../helpers/pump_app.dart';
import 'lumen_test_fakes.dart';

Future<void> _captureIfRequested(
  WidgetTester tester,
  GlobalKey boundaryKey,
  String fileName,
) async {
  final outDir = Platform.environment['LUMEN_CAPTURE_SCREENSHOTS_DIR'];
  if (outDir == null || outDir.isEmpty) return;
  await tester.runAsync(() async {
    final boundary = tester.renderObject<RenderRepaintBoundary>(
      find.byKey(boundaryKey),
    );
    final image = await boundary.toImage();
    final bytes = await image.toByteData(format: ui.ImageByteFormat.png);
    image.dispose();
    if (bytes == null) return;
    final dir = Directory(outDir)..createSync(recursive: true);
    File('${dir.path}/$fileName').writeAsBytesSync(bytes.buffer.asUint8List());
  });
}

void main() {
  setUpAll(() async {
    await (FontLoader(
      'Nunito',
    )..addFont(rootBundle.load('assets/fonts/Nunito-Variable.ttf'))).load();
    await (FontLoader(
      'NotoSans',
    )..addFont(rootBundle.load('assets/fonts/NotoSans.ttf'))).load();
    await (FontLoader('JetBrainsMono')
          ..addFont(rootBundle.load('assets/fonts/JetBrainsMono-Variable.ttf')))
        .load();
    await (FontLoader(
      'LucideIcons',
    )..addFont(rootBundle.load('assets/fonts/lucide/LucideIcons.otf'))).load();
  });

  setUp(() {
    SharedPreferences.setMockInitialValues({});
  });

  testWidgets('renders Sorbet desktop and mobile screens cleanly', (
    tester,
  ) async {
    final expCubit = LumenExperimentCubit(
      initialEnabled: true,
      initiallyLoaded: true,
    );
    final miniNav = ShellMiniNavCubit();
    final titleCubit = ShellTitleOverrideCubit();
    final workspace = LumenWorkspaceCubit(
      storeOpener: LumenStore.inMemory,
      secretStore: LumenSecretStore(storage: InMemorySecureStorage()),
    );
    addTearDown(expCubit.close);
    addTearDown(miniNav.close);
    addTearDown(titleCubit.close);

    await workspace.ensureInitialized();
    await workspace.loadStarterScenario();

    Future<void> pumpRoute({
      required Size size,
      required String location,
      required String name,
    }) async {
      final key = GlobalKey();
      tester.view
        ..physicalSize = size
        ..devicePixelRatio = 1;

      final router = GoRouter(
        initialLocation: location,
        routes: [
          GoRoute(
            path: Routes.settingsExperiments,
            builder: (_, _) => routedTestPage(
              const Scaffold(
                body: SingleChildScrollView(
                  padding: EdgeInsets.all(24),
                  child: ExperimentsSettingsSection(),
                ),
              ),
            ),
          ),
          GoRoute(
            path: Routes.lumen,
            builder: (_, _) =>
                routedTestPage(const Scaffold(body: LumenDataPage())),
          ),
          for (final route in lumenTabRoutes)
            GoRoute(
              path: route.path,
              builder: (context, state) => routedTestPage(
                Scaffold(body: route.builder!(context, state)),
              ),
            ),
        ],
      );

      await tester.pumpWidget(
        MultiBlocProvider(
          providers: [
            BlocProvider.value(value: expCubit),
            BlocProvider.value(value: miniNav),
            BlocProvider.value(value: titleCubit),
            BlocProvider.value(value: workspace),
          ],
          child: routedSorbetTestApp(
            router: router,
            locale: const Locale('en'),
            sorbet: const SorbetTheme(),
            boundaryKey: key,
          ),
        ),
      );
      await tester.pump();
      await tester.pump(const Duration(milliseconds: 200));
      expect(tester.takeException(), isNull);
      await _captureIfRequested(tester, key, name);
      await tester.pumpWidget(const SizedBox.shrink());
      router.dispose();
    }

    addTearDown(tester.view.reset);

    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.settingsExperiments,
      name: 'settings_experiments_desktop.png',
    );
    await pumpRoute(
      size: const Size(390, 844),
      location: Routes.settingsExperiments,
      name: 'settings_experiments_mobile.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumen,
      name: 'lumen_data_desktop.png',
    );
    await pumpRoute(
      size: const Size(390, 844),
      location: Routes.lumen,
      name: 'lumen_data_mobile.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumenChat,
      name: 'lumen_chat_desktop.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumenGraph,
      name: 'lumen_graph_desktop.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumenStudio,
      name: 'lumen_studio_desktop.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumenInsights,
      name: 'lumen_insights_desktop.png',
    );
    await pumpRoute(
      size: const Size(1280, 800),
      location: Routes.lumenSettings,
      name: 'lumen_settings_desktop.png',
    );
    await workspace.close();
  });
}
