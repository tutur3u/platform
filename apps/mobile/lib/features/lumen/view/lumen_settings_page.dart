import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/router/routes.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_workspace_models.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/features/lumen/view/lumen_data_dialogs.dart';
import 'package:mobile/features/lumen/view/lumen_shell_frame.dart';
import 'package:mobile/l10n/l10n.dart';

/// Lumen's dedicated Settings screen: Projects, BYOK AI Keys (OS keychain,
/// named slots), Local Models (Ollama/LM Studio), Retrieval & Benchmarks,
/// Chat & Memory learning mode, Monthly Budget, and Encrypted Backups.
class LumenSettingsPage extends StatefulWidget {
  const LumenSettingsPage({super.key});

  @override
  State<LumenSettingsPage> createState() => _LumenSettingsPageState();
}

class _LumenSettingsPageState extends State<LumenSettingsPage> {
  final TextEditingController _ollamaController = TextEditingController();
  final TextEditingController _lmStudioController = TextEditingController();
  final TextEditingController _budgetController = TextEditingController();
  bool _syncedControllers = false;

  @override
  void dispose() {
    _ollamaController.dispose();
    _lmStudioController.dispose();
    _budgetController.dispose();
    super.dispose();
  }

  void _syncOnce(LumenSettings settings) {
    if (_syncedControllers) return;
    _syncedControllers = true;
    _ollamaController.text = settings.ollamaBaseUrl;
    _lmStudioController.text = settings.lmStudioBaseUrl;
    _budgetController.text =
        settings.budget.monthlyAlertAmount?.toStringAsFixed(2) ?? '';
  }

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
                      setDialogState(() => error = '$e');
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
                      setDialogState(
                        () => message = l10n.lumenBackupCopiedNotice,
                      );
                    } on Object catch (e) {
                      setDialogState(() => message = '$e');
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
                      setDialogState(
                        () => message = l10n.lumenImportSuccess(
                          res.records,
                          res.collections,
                        ),
                      );
                    } on Object catch (e) {
                      setDialogState(() => message = '$e');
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

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final bottomInset = MediaQuery.paddingOf(context).bottom;

    return LumenShellFrame(
      section: LumenSection.settings,
      location: Routes.lumenSettings,
      child: BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
        builder: (context, state) {
          _syncOnce(state.settings);
          final cubit = context.read<LumenWorkspaceCubit>();
          return Align(
            alignment: Alignment.topCenter,
            child: ConstrainedBox(
              constraints: const BoxConstraints(maxWidth: 768),
              child: ListView(
                padding: EdgeInsets.fromLTRB(
                  AppSpacing.lg,
                  AppSpacing.md,
                  AppSpacing.lg,
                  AppSpacing.xxl + bottomInset,
                ),
                children: [
                  // AI Keys BYOK section.
                  Text(
                    l10n.lumenSettingsKeysSection,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        for (final status in state.providerKeys) ...[
                          Row(
                            children: [
                              Expanded(
                                child: Column(
                                  crossAxisAlignment: CrossAxisAlignment.start,
                                  children: [
                                    Text(
                                      status.label,
                                      style: tokens.typography.ui,
                                    ),
                                    Text(
                                      status.hasActiveKey
                                          ? l10n.lumenKeyStatusActive(
                                              status.slots
                                                      .where((s) => s.active)
                                                      .firstOrNull
                                                      ?.label ??
                                                  'Default',
                                            )
                                          : l10n.lumenKeyStatusNotSet,
                                      style: tokens.typography.caption.copyWith(
                                        color:
                                            tokens.colorScheme.mutedForeground,
                                      ),
                                    ),
                                  ],
                                ),
                              ),
                              AppButton.outline(
                                size: AppButtonSize.small,
                                onPressed: () => unawaited(
                                  _showAddKeyDialog(context, status),
                                ),
                                child: Text(l10n.lumenAddKeyAction),
                              ),
                            ],
                          ),
                          if (status.slots.isNotEmpty) ...[
                            const AppGap(AppSpacing.xs),
                            Wrap(
                              spacing: AppSpacing.xs,
                              runSpacing: AppSpacing.xs,
                              children: [
                                for (final slot in status.slots)
                                  InputChip(
                                    label: Text(slot.label),
                                    selected: slot.active,
                                    onPressed: () => unawaited(
                                      cubit.selectProviderKeySlot(
                                        providerId: status.providerId,
                                        slotId: slot.id,
                                      ),
                                    ),
                                    onDeleted: () => unawaited(
                                      cubit.removeProviderKey(
                                        providerId: status.providerId,
                                        slotId: slot.id,
                                      ),
                                    ),
                                  ),
                              ],
                            ),
                          ],
                          const Divider(height: AppSpacing.lg),
                        ],
                      ],
                    ),
                  ),
                  const AppGap(AppSpacing.lg),
                  // Local Models section.
                  Text(
                    l10n.lumenSettingsLocalModelsSection,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Expanded(
                              child: AppTextField(
                                controller: _ollamaController,
                                label: 'Ollama',
                                placeholder: 'http://localhost:11434/v1',
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            AppButton.outline(
                              size: AppButtonSize.small,
                              onPressed: () async {
                                try {
                                  await cubit.probeLocalProvider(
                                    'ollama',
                                    _ollamaController.text,
                                  );
                                } on Object catch (e) {
                                  if (context.mounted) {
                                    showAppToast(
                                      context,
                                      message: '$e',
                                      variant: AppAlertVariant.destructive,
                                    );
                                  }
                                }
                              },
                              child: Text(l10n.lumenProbeAction),
                            ),
                          ],
                        ),
                        if (state.localProbes['ollama'] != null) ...[
                          const AppGap(AppSpacing.xs),
                          Text(
                            state.localProbes['ollama']!.running
                                ? l10n.lumenLocalRunning(
                                    state.localProbes['ollama']!.models.length,
                                  )
                                : (state.localProbes['ollama']!.error ??
                                      l10n.lumenLocalOffline),
                            style: tokens.typography.caption.copyWith(
                              color: tokens.colorScheme.mutedForeground,
                            ),
                          ),
                        ],
                        const AppGap(AppSpacing.md),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Expanded(
                              child: AppTextField(
                                controller: _lmStudioController,
                                label: 'LM Studio',
                                placeholder: 'http://localhost:1234/v1',
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            AppButton.outline(
                              size: AppButtonSize.small,
                              onPressed: () async {
                                try {
                                  await cubit.probeLocalProvider(
                                    'lmstudio',
                                    _lmStudioController.text,
                                  );
                                } on Object catch (e) {
                                  if (context.mounted) {
                                    showAppToast(
                                      context,
                                      message: '$e',
                                      variant: AppAlertVariant.destructive,
                                    );
                                  }
                                }
                              },
                              child: Text(l10n.lumenProbeAction),
                            ),
                          ],
                        ),
                        if (state.localProbes['lmstudio'] != null) ...[
                          const AppGap(AppSpacing.xs),
                          Text(
                            state.localProbes['lmstudio']!.running
                                ? l10n.lumenLocalRunning(
                                    state
                                        .localProbes['lmstudio']!
                                        .models
                                        .length,
                                  )
                                : (state.localProbes['lmstudio']!.error ??
                                      l10n.lumenLocalOffline),
                            style: tokens.typography.caption.copyWith(
                              color: tokens.colorScheme.mutedForeground,
                            ),
                          ),
                        ],
                      ],
                    ),
                  ),
                  const AppGap(AppSpacing.lg),
                  // Retrieval & Benchmarks section.
                  Text(
                    l10n.lumenSettingsRetrievalSection,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.start,
                      children: [
                        Wrap(
                          spacing: AppSpacing.xs,
                          runSpacing: AppSpacing.xs,
                          children: [
                            for (final mode in LumenRetrievalMode.values)
                              AppChip(
                                label: Text(mode.name),
                                selected: state.settings.retrievalMode == mode,
                                onSelected: (_) => unawaited(
                                  cubit.updateSettings(
                                    state.settings.copyWith(
                                      retrievalMode: mode,
                                    ),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const AppGap(AppSpacing.md),
                        AppButton.outline(
                          size: AppButtonSize.small,
                          onPressed: cubit.runRetrievalBenchmark,
                          child: Text(l10n.lumenRunBenchmarkAction),
                        ),
                        if (state.benchmarks.isNotEmpty) ...[
                          const AppGap(AppSpacing.sm),
                          for (final b in state.benchmarks)
                            Text(
                              '${b.mode.name}: hit '
                              '${(b.hitRate * 100).round()}% · MRR '
                              '${b.mrr.toStringAsFixed(2)} '
                              '(${b.casesEvaluated} cases)',
                              style: tokens.typography.numeric,
                            ),
                        ],
                      ],
                    ),
                  ),
                  const AppGap(AppSpacing.lg),
                  // Chat & Memory + Budget + Data Backups.
                  Text(
                    l10n.lumenSettingsChatBudgetSection,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  AppCard(
                    child: Column(
                      crossAxisAlignment: CrossAxisAlignment.stretch,
                      children: [
                        AppToggleRow(
                          title: Text(l10n.lumenResumeLastChat),
                          value: state.settings.resumeLastChat,
                          onChanged: (v) => unawaited(
                            cubit.updateSettings(
                              state.settings.copyWith(resumeLastChat: v),
                            ),
                          ),
                        ),
                        const AppGap(AppSpacing.sm),
                        Text(
                          l10n.lumenLearningModeLabel,
                          style: tokens.typography.caption.copyWith(
                            color: tokens.colorScheme.mutedForeground,
                          ),
                        ),
                        const AppGap(AppSpacing.xs),
                        Wrap(
                          spacing: AppSpacing.xs,
                          children: [
                            for (final m in LumenLearningMode.values)
                              AppChip(
                                label: Text(m.name),
                                selected: state.settings.learningMode == m,
                                onSelected: (_) => unawaited(
                                  cubit.updateSettings(
                                    state.settings.copyWith(learningMode: m),
                                  ),
                                ),
                              ),
                          ],
                        ),
                        const AppGap(AppSpacing.md),
                        Row(
                          crossAxisAlignment: CrossAxisAlignment.end,
                          children: [
                            Expanded(
                              child: AppTextField(
                                controller: _budgetController,
                                label: l10n.lumenMonthlyBudgetLabel,
                                placeholder: '25.00',
                                keyboardType: TextInputType.number,
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            SizedBox(
                              width: 100,
                              child: AppSelect<String>(
                                title: l10n.lumenMonthlyBudgetLabel,
                                value: state.settings.budget.currency,
                                placeholder: 'USD',
                                options: [
                                  for (final cur
                                      in LumenBudgetConfig.supportedCurrencies)
                                    AppSelectOption(value: cur, label: cur),
                                ],
                                onChanged: (cur) {
                                  unawaited(
                                    cubit.updateSettings(
                                      state.settings.copyWith(
                                        budget: LumenBudgetConfig(
                                          monthlyAlertAmount: state
                                              .settings
                                              .budget
                                              .monthlyAlertAmount,
                                          currency: cur,
                                        ),
                                      ),
                                    ),
                                  );
                                },
                              ),
                            ),
                            const SizedBox(width: AppSpacing.sm),
                            AppButton.outline(
                              size: AppButtonSize.small,
                              onPressed: () {
                                final parsed = double.tryParse(
                                  _budgetController.text.trim(),
                                );
                                unawaited(
                                  cubit.updateSettings(
                                    state.settings.copyWith(
                                      budget: LumenBudgetConfig(
                                        monthlyAlertAmount: parsed,
                                        currency:
                                            state.settings.budget.currency,
                                      ),
                                    ),
                                  ),
                                );
                                showAppToast(
                                  context,
                                  message: l10n.lumenBudgetSaved,
                                );
                              },
                              child: Text(l10n.commonSave),
                            ),
                          ],
                        ),
                        const AppGap(AppSpacing.md),
                        Wrap(
                          spacing: AppSpacing.sm,
                          runSpacing: AppSpacing.sm,
                          children: [
                            AppButton.outline(
                              size: AppButtonSize.small,
                              leading: const Icon(
                                LucideIcons.arrowLeftRight,
                                size: 14,
                              ),
                              onPressed: () => unawaited(
                                showLumenImportExportDialog(
                                  context,
                                  activeCollection:
                                      state.collections.firstOrNull,
                                ),
                              ),
                              child: Text(l10n.lumenImportExportAction),
                            ),
                            AppButton.outline(
                              size: AppButtonSize.small,
                              leading: const Icon(LucideIcons.shield, size: 14),
                              onPressed: () => unawaited(
                                _showEncryptedBackupDialog(context),
                              ),
                              child: Text(l10n.lumenEncryptedBackupTitle),
                            ),
                          ],
                        ),
                      ],
                    ),
                  ),
                ],
              ),
            ),
          );
        },
      ),
    );
  }
}
