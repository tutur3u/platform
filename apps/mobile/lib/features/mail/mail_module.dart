import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:go_router/go_router.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/features/apps/models/app_module.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/mail/data/mail_access.dart';
import 'package:mobile/features/mail/data/mail_push_destination.dart';
import 'package:mobile/features/mail/view/mail_page.dart';
import 'package:mobile/l10n/l10n.dart';

const mailModule = AppModule(
  id: 'mail',
  route: Routes.mail,
  icon: Icons.mail_outline,
  labelBuilder: _label,
  pageBuilder: _page,
  isVisible: mailModuleAccessAvailable,
  miniAppNavItems: [
    MiniAppNavItem(
      id: 'mail_inbox',
      route: Routes.mail,
      icon: Icons.inbox_outlined,
      labelBuilder: _label,
    ),
  ],
);

String _label(AppLocalizations l10n) => l10n.mailTitle;
Widget _page(BuildContext context) => MailPage(
  destination: MailPushDestination.parse(
    GoRouterState.of(context).uri.queryParameters,
  ),
);
bool mailModuleAccessAvailable(BuildContext context, {bool listen = true}) {
  bool available(AuthCubit? cubit) {
    final user = cubit?.state.user;
    return canDiscoverMail(user?.email, appMetadata: user?.appMetadata);
  }

  return listen
      ? context.select<AuthCubit?, bool>(available)
      : available(context.read<AuthCubit?>());
}
