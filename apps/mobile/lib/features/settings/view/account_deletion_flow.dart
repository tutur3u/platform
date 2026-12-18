import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/mobile_link_launcher.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/sources/api_exception.dart';
import 'package:mobile/features/auth/cubit/auth_cubit.dart';
import 'package:mobile/features/settings/data/account_deletion_repository.dart';
import 'package:mobile/features/settings/view/settings_delete_account_row.dart';
import 'package:mobile/l10n/l10n.dart';

bool _accountDeletionRunning = false;

/// In-app account deletion (App Store guideline 5.1.1(v)).
///
/// The server precheck decides whether deletion can go ahead; a blocked
/// account is offered the web page, where the blocking plans or managed
/// workspaces are resolved. Otherwise a destructive dialog names the signed-in
/// account's email, and the confirmed request sends that same email, the
/// server's confirmation contract. Both requests are pinned to one user; on
/// success only that account is removed from this device.
Future<void> startAccountDeletion(
  BuildContext context, {
  AccountDeletionRepository? repository,
  MobileLinkLaunch? launch,
}) async {
  if (_accountDeletionRunning) return;
  _accountDeletionRunning = true;
  try {
    await _runAccountDeletion(context, repository, launch);
  } finally {
    _accountDeletionRunning = false;
  }
}

Future<void> _runAccountDeletion(
  BuildContext context,
  AccountDeletionRepository? repository,
  MobileLinkLaunch? launch,
) async {
  final l10n = context.l10n;
  final authCubit = context.read<AuthCubit>();
  final user = authCubit.state.user;
  if (user == null) return;
  final userId = user.id;
  final email = user.email?.trim() ?? '';
  final repo = repository ?? AccountDeletionRepository();

  void fail(String message) {
    if (!context.mounted) return;
    showAppToast(
      context,
      message: message,
      variant: AppAlertVariant.destructive,
    );
  }

  final AccountDeletionPrecheck precheck;
  try {
    precheck = await repo.precheck(userId);
  } on Object {
    fail(l10n.accountDeletionFailed);
    return;
  }
  if (!context.mounted || authCubit.state.user?.id != userId) return;

  if (!precheck.canDelete || email.isEmpty) {
    final message = precheck.lastManagerWorkspaceNames.isNotEmpty
        ? l10n.accountDeletionBlockedLastManager
        : precheck.paidWorkspaceNames.isNotEmpty
        ? l10n.accountDeletionBlockedPaidPlans
        : l10n.accountDeletionBlockedWeb;
    await _offerWebDeletion(context, message, launch);
    return;
  }

  final confirmed = await showAppConfirmDialog(
    context: context,
    title: l10n.accountDeletionConfirmTitle,
    message: l10n.accountDeletionConfirmBody(email),
    confirmLabel: l10n.settingsDeleteAccount,
    cancelLabel: l10n.commonCancel,
    destructive: true,
  );
  if (!confirmed || !context.mounted) return;
  // Stop if the active account changed while the dialog was open.
  if (authCubit.state.user?.id != userId) return;

  try {
    await repo.delete(userId: userId, email: email);
  } on ApiException catch (error) {
    // 400: the server could not match the account email; the web page,
    // signed in there, completes the deletion.
    if (error.statusCode == 400 && context.mounted) {
      await _offerWebDeletion(context, l10n.accountDeletionBlockedWeb, launch);
      return;
    }
    fail(
      error.statusCode == 409 &&
              error.code == AccountDeletionRepository.lastManagerCode
          ? l10n.accountDeletionBlockedLastManager
          : error.statusCode == 409
          ? l10n.accountDeletionBlockedPaidPlans
          : l10n.accountDeletionFailed,
    );
    return;
  } on Object {
    fail(l10n.accountDeletionFailed);
    return;
  }

  if (context.mounted) {
    showAppToast(
      context,
      message: l10n.accountDeletionDone,
      variant: AppAlertVariant.success,
    );
  }
  // Removes only the deleted account from this device, active or not.
  if (authCubit.state.user?.id == userId) {
    await authCubit.signOutCurrentAccount();
  } else {
    await authCubit.removeAccount(userId);
  }
}

Future<void> _offerWebDeletion(
  BuildContext context,
  String message,
  MobileLinkLaunch? launch,
) async {
  final l10n = context.l10n;
  final openWeb = await showAppConfirmDialog(
    context: context,
    title: l10n.accountDeletionBlockedTitle,
    message: message,
    confirmLabel: l10n.accountDeletionOpenWeb,
    cancelLabel: l10n.commonCancel,
  );
  if (openWeb && context.mounted) {
    await openAccountDeletionPage(context, launch: launch);
  }
}
