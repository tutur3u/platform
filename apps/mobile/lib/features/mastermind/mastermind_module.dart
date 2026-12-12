import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/icons/app_icons.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/mastermind/access/mastermind_access_cubit.dart';
import 'package:mobile/features/mastermind/fleet/view/fleet_today_page.dart';
import 'package:mobile/l10n/l10n.dart';

/// The Apps Hub entry. Visibility comes from
/// the access cubit (root or personal workspace, `manage_mastermind` in root,
/// configured source). That is cosmetic; the hub's owner allowlist and the
/// server-side permission checks are the authority.
const mastermindModule = AppModule(
  id: 'mastermind',
  route: Routes.mastermind,
  icon: LucideIcons.brainCircuit,
  labelBuilder: _label,
  pageBuilder: _page,
  isVisible: mastermindOwnerVisible,
  miniAppNavItems: [
    MiniAppNavItem(
      id: 'mastermind_home',
      route: Routes.mastermind,
      icon: LucideIcons.house,
      labelBuilder: _labelHome,
    ),
    MiniAppNavItem(
      id: 'mastermind_inbox',
      route: Routes.mastermindInbox,
      icon: LucideIcons.inbox,
      labelBuilder: _labelInbox,
    ),
    // Projects keeps the Work tab's id and path so saved tabs and links
    // still open it. The hub-based Threads preview stays reachable by link
    // only.
    MiniAppNavItem(
      id: 'mastermind_work',
      route: Routes.mastermindWork,
      icon: LucideIcons.folder,
      labelBuilder: _labelProjects,
    ),
    MiniAppNavItem(
      id: 'mastermind_ship',
      route: Routes.mastermindShip,
      icon: LucideIcons.rocket,
      labelBuilder: _labelShip,
    ),
    MiniAppNavItem(
      id: 'mastermind_insights',
      route: Routes.mastermindInsights,
      icon: LucideIcons.chartLine,
      labelBuilder: _labelInsights,
    ),
  ],
);

String _label(AppLocalizations l10n) => l10n.mastermindAppName;
String _labelHome(AppLocalizations l10n) => l10n.mastermindTabHome;
String _labelInbox(AppLocalizations l10n) => l10n.mastermindTabInbox;
String _labelProjects(AppLocalizations l10n) => l10n.mastermindTabProjects;
String _labelShip(AppLocalizations l10n) => l10n.mastermindTabShip;
String _labelInsights(AppLocalizations l10n) => l10n.mastermindTabInsights;
Widget _page(BuildContext context) => const FleetTodayPage();

bool mastermindOwnerVisible(BuildContext context, {bool listen = true}) {
  bool available(MastermindAccessCubit? cubit) =>
      cubit?.state.status == MastermindAccessStatus.loaded &&
      cubit?.state.visible == true;
  return listen
      ? context.select<MastermindAccessCubit?, bool>(available)
      : available(context.read<MastermindAccessCubit?>());
}
