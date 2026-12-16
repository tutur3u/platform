import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/view/lumen_chat_page.dart';
import 'package:mobile/features/lumen/view/lumen_data_page.dart';
import 'package:mobile/features/lumen/view/lumen_graph_page.dart';
import 'package:mobile/features/lumen/view/lumen_insights_logs_guide_pages.dart';
import 'package:mobile/features/lumen/view/lumen_settings_page.dart';
import 'package:mobile/features/lumen/view/lumen_studio_page.dart';
import 'package:mobile/l10n/l10n.dart';

/// Dedicated AppModule for Lumen, hidden until enabled in
/// Settings -> Experiments.
const lumenModule = AppModule(
  id: 'lumen',
  route: Routes.lumen,
  icon: LucideIcons.sparkles,
  labelBuilder: _labelLumen,
  pageBuilder: _pageLumen,
  isVisible: lumenModuleAccessAvailable,
  miniAppNavItems: [
    MiniAppNavItem(
      id: 'lumen_data',
      route: Routes.lumen,
      icon: LucideIcons.database,
      labelBuilder: _labelData,
    ),
    MiniAppNavItem(
      id: 'lumen_chat',
      route: Routes.lumenChat,
      icon: LucideIcons.messageSquare,
      labelBuilder: _labelChat,
    ),
    MiniAppNavItem(
      id: 'lumen_studio',
      route: Routes.lumenStudio,
      icon: LucideIcons.brain,
      labelBuilder: _labelStudio,
    ),
    MiniAppNavItem(
      id: 'lumen_graph',
      route: Routes.lumenGraph,
      icon: LucideIcons.waypoints,
      labelBuilder: _labelGraph,
    ),
    MiniAppNavItem(
      id: 'lumen_insights',
      route: Routes.lumenInsights,
      icon: LucideIcons.chartNoAxesCombined,
      labelBuilder: _labelInsights,
    ),
    MiniAppNavItem(
      id: 'lumen_logs',
      route: Routes.lumenLogs,
      icon: LucideIcons.scrollText,
      labelBuilder: _labelLogs,
    ),
    MiniAppNavItem(
      id: 'lumen_guide',
      route: Routes.lumenGuide,
      icon: LucideIcons.circleHelp,
      labelBuilder: _labelGuide,
    ),
    MiniAppNavItem(
      id: 'lumen_settings',
      route: Routes.lumenSettings,
      icon: LucideIcons.settings,
      labelBuilder: _labelSettings,
    ),
  ],
);

bool lumenModuleAccessAvailable(BuildContext context, {bool listen = true}) {
  bool check(LumenExperimentCubit? cubit) => cubit?.state.enabled ?? false;
  return listen
      ? context.select<LumenExperimentCubit?, bool>(check)
      : check(context.read<LumenExperimentCubit?>());
}

/// Child routes inside the app shell for Lumen's unified sidebar navigation.
final List<GoRoute> lumenTabRoutes = [
  GoRoute(path: Routes.lumenChat, builder: (_, _) => const LumenChatPage()),
  GoRoute(path: Routes.lumenStudio, builder: (_, _) => const LumenStudioPage()),
  GoRoute(path: Routes.lumenGraph, builder: (_, _) => const LumenGraphPage()),
  GoRoute(
    path: Routes.lumenInsights,
    builder: (_, _) => const LumenInsightsPage(),
  ),
  GoRoute(path: Routes.lumenLogs, builder: (_, _) => const LumenLogsPage()),
  GoRoute(path: Routes.lumenGuide, builder: (_, _) => const LumenGuidePage()),
  GoRoute(
    path: Routes.lumenSettings,
    builder: (_, _) => const LumenSettingsPage(),
  ),
];

String _labelLumen(AppLocalizations l10n) => l10n.lumenTitle;
String _labelData(AppLocalizations l10n) => l10n.lumenNavData;
String _labelChat(AppLocalizations l10n) => l10n.lumenNavChat;
String _labelStudio(AppLocalizations l10n) => l10n.lumenNavStudio;
String _labelGraph(AppLocalizations l10n) => l10n.lumenNavGraph;
String _labelInsights(AppLocalizations l10n) => l10n.lumenNavInsights;
String _labelLogs(AppLocalizations l10n) => l10n.lumenNavLogs;
String _labelGuide(AppLocalizations l10n) => l10n.lumenNavGuide;
String _labelSettings(AppLocalizations l10n) => l10n.lumenNavSettings;

Widget _pageLumen(BuildContext context) => const LumenDataPage();
