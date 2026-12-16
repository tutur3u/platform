import 'package:flutter/widgets.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/lumen/cubit/lumen_experiment_cubit.dart';
import 'package:mobile/features/lumen/view/lumen_chat_page.dart';
import 'package:mobile/features/lumen/view/lumen_data_page.dart';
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
];

String _labelLumen(AppLocalizations l10n) => l10n.lumenTitle;
String _labelData(AppLocalizations l10n) => l10n.lumenNavData;
String _labelChat(AppLocalizations l10n) => l10n.lumenNavChat;

Widget _pageLumen(BuildContext context) => const LumenDataPage();
