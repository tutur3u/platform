part of 'lumen_settings_page.dart';

extension _LumenSettingsDialogs on _LumenSettingsPageState {
  Future<void> _showAddKeyDialog(
    BuildContext context,
    LumenProviderKeyStatus status,
  ) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    final nameCtrl = TextEditingController(
      text: status.slots.isEmpty ? 'Default' : '',
    );
    final secretCtrl = TextEditingController();
    String? error;
    try {
      await showAppDialog<void>(
        context: context,
        builder: (dialogContext) => StatefulBuilder(
          builder: (dialogContext, setDialogState) {
            final tokens = dialogContext.tokens;
            return AppDialog(
              title: l10n.lumenAddKeyTitle(status.label),
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    l10n.lumenKeychainNotice,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.md),
                  AppTextField(
                    controller: nameCtrl,
                    label: l10n.lumenKeyNameLabel,
                    placeholder: l10n.lumenKeyNamePlaceholder,
                  ),
                  const AppGap(AppSpacing.md),
                  AppTextField(
                    controller: secretCtrl,
                    label: l10n.lumenKeySecretLabel,
                    placeholder: l10n.lumenKeySecretPlaceholder,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                  ),
                  if (error != null) ...[
                    const AppGap(AppSpacing.sm),
                    Text(
                      error!,
                      style: tokens.typography.caption.copyWith(
                        color: tokens.colorScheme.destructive,
                      ),
                    ),
                  ],
                ],
              ),
              actions: [
                AppButton.outline(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: Text(l10n.commonCancel),
                ),
                AppButton.primary(
                  onPressed: () async {
                    try {
                      await cubit.addProviderKey(
                        providerId: status.providerId,
                        label: nameCtrl.text,
                        secretValue: secretCtrl.text,
                      );
                      if (dialogContext.mounted) {
                        Navigator.of(dialogContext).pop();
                      }
                    } on Object catch (e) {
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => error = LumenRedactor.instance.redact('$e'),
                        );
                      }
                    }
                  },
                  child: Text(l10n.commonSave),
                ),
              ],
            );
          },
        ),
      );
    } finally {
      nameCtrl.dispose();
      secretCtrl.dispose();
    }
  }

  Future<void> _showEncryptedBackupDialog(BuildContext context) async {
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    final passCtrl = TextEditingController();
    final restoreCtrl = TextEditingController();
    String? message;
    try {
      await showAppDialog<void>(
        context: context,
        builder: (dialogContext) => StatefulBuilder(
          builder: (dialogContext, setDialogState) {
            final tokens = dialogContext.tokens;
            return AppDialog(
              title: l10n.lumenEncryptedBackupTitle,
              content: Column(
                mainAxisSize: MainAxisSize.min,
                crossAxisAlignment: CrossAxisAlignment.stretch,
                children: [
                  Text(
                    l10n.lumenEncryptedBackupNotice,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.md),
                  AppTextField(
                    controller: passCtrl,
                    label: l10n.lumenPassphraseLabel,
                    placeholder: l10n.lumenPassphrasePlaceholder,
                    obscureText: true,
                    autocorrect: false,
                    enableSuggestions: false,
                  ),
                  const AppGap(AppSpacing.md),
                  AppTextField(
                    controller: restoreCtrl,
                    label: l10n.lumenRestoreEnvelopeLabel,
                    placeholder: l10n.lumenRestoreEnvelopePlaceholder,
                    minLines: 3,
                    maxLines: 5,
                  ),
                  if (message != null) ...[
                    const AppGap(AppSpacing.sm),
                    Text(
                      message!,
                      style: tokens.typography.caption.copyWith(
                        color: tokens.colorScheme.primary,
                      ),
                    ),
                  ],
                ],
              ),
              actions: [
                AppButton.outline(
                  onPressed: () => Navigator.of(dialogContext).pop(),
                  child: Text(l10n.commonClose),
                ),
                AppButton.secondary(
                  onPressed: () async {
                    try {
                      final envelope = await cubit.createEncryptedBackup(
                        passCtrl.text,
                      );
                      await Clipboard.setData(ClipboardData(text: envelope));
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => message = l10n.lumenBackupCopiedNotice,
                        );
                      }
                    } on Object catch (e) {
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => message = LumenRedactor.instance.redact('$e'),
                        );
                      }
                    }
                  },
                  child: Text(l10n.lumenCreateBackupAction),
                ),
                AppButton.primary(
                  onPressed: () async {
                    try {
                      final res = await cubit.restoreEncryptedBackup(
                        restoreCtrl.text,
                        passCtrl.text,
                      );
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => message = l10n.lumenImportSuccess(
                            res.records,
                            res.collections,
                          ),
                        );
                      }
                    } on Object catch (e) {
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => message = LumenRedactor.instance.redact('$e'),
                        );
                      }
                    }
                  },
                  child: Text(l10n.lumenRestoreBackupAction),
                ),
              ],
            );
          },
        ),
      );
    } finally {
      passCtrl.dispose();
      restoreCtrl.dispose();
    }
  }
}
