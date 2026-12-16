import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/features/lumen/security/lumen_secret_store.dart';
import 'package:mobile/l10n/l10n.dart';

/// Dialog for creating a custom Dataset with user-defined typed fields.
Future<void> showLumenNewDatasetDialog(BuildContext context) async {
  final l10n = context.l10n;
  final cubit = context.read<LumenWorkspaceCubit>();
  final nameController = TextEditingController();
  final fields = <LumenField>[
    const LumenField(key: 'title', label: 'Title', type: LumenFieldType.text),
    const LumenField(
      key: 'summary',
      label: 'Summary',
      type: LumenFieldType.longtext,
    ),
  ];
  final newFieldLabel = TextEditingController();
  var newFieldType = LumenFieldType.text;

  try {
    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final tokens = dialogContext.tokens;
          return AppDialog(
            title: l10n.lumenNewDatasetTitle,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppTextField(
                  controller: nameController,
                  label: l10n.lumenDatasetNameLabel,
                  placeholder: l10n.lumenDatasetNamePlaceholder,
                ),
                const AppGap(AppSpacing.md),
                Text(
                  l10n.lumenFieldsTitle,
                  style: tokens.typography.caption.copyWith(
                    color: tokens.colorScheme.mutedForeground,
                  ),
                ),
                const AppGap(AppSpacing.xs),
                for (var i = 0; i < fields.length; i++)
                  Row(
                    children: [
                      Expanded(
                        child: Text(
                          '${fields[i].label} (${fields[i].type.name})',
                          style: tokens.typography.bodySm,
                        ),
                      ),
                      if (i > 0)
                        AppIconButton(
                          icon: const Icon(LucideIcons.x, size: 14),
                          tooltip: l10n.commonRemove,
                          onPressed: () =>
                              setDialogState(() => fields.removeAt(i)),
                        ),
                    ],
                  ),
                const AppGap(AppSpacing.sm),
                Row(
                  children: [
                    Expanded(
                      child: AppTextField(
                        controller: newFieldLabel,
                        placeholder: l10n.lumenAddFieldPlaceholder,
                      ),
                    ),
                    const SizedBox(width: AppSpacing.xs),
                    SizedBox(
                      width: 112,
                      child: AppSelect<LumenFieldType>(
                        title: l10n.lumenFieldTypePlaceholder,
                        value: newFieldType,
                        placeholder: l10n.lumenFieldTypePlaceholder,
                        options: [
                          for (final t in LumenFieldType.values)
                            AppSelectOption(value: t, label: t.name),
                        ],
                        onChanged: (v) =>
                            setDialogState(() => newFieldType = v),
                      ),
                    ),
                    const SizedBox(width: AppSpacing.xs),
                    AppIconButton(
                      icon: const Icon(LucideIcons.plus, size: 16),
                      tooltip: l10n.lumenAddFieldAction,
                      onPressed: () {
                        final label = newFieldLabel.text.trim();
                        if (label.isEmpty) return;
                        final key = label
                            .toLowerCase()
                            .replaceAll(RegExp('[^a-z0-9]+'), '_')
                            .replaceAll(RegExp(r'^_+|_+$'), '');
                        if (key.isEmpty || fields.any((f) => f.key == key)) {
                          return;
                        }
                        setDialogState(() {
                          fields.add(
                            LumenField(
                              key: key,
                              label: label,
                              type: newFieldType,
                              options: newFieldType == LumenFieldType.choice
                                  ? const ['low', 'medium', 'high']
                                  : const [],
                            ),
                          );
                          newFieldLabel.clear();
                        });
                      },
                    ),
                  ],
                ),
              ],
            ),
            actions: [
              AppButton.outline(
                onPressed: () => Navigator.of(dialogContext).pop(),
                child: Text(l10n.commonCancel),
              ),
              AppButton.primary(
                onPressed: () {
                  final name = nameController.text.trim();
                  if (name.isEmpty) return;
                  Navigator.of(dialogContext).pop();
                  unawaited(cubit.createDataset(name: name, fields: fields));
                },
                child: Text(l10n.commonCreate),
              ),
            ],
          );
        },
      ),
    );
  } finally {
    nameController.dispose();
    newFieldLabel.dispose();
  }
}

/// Dialog for generating records (offline sample / BYOK cloud / local Ollama or
/// LM Studio) with Review-before-adding preview.
Future<void> showLumenGenerateDialog(
  BuildContext context, {
  required LumenCollection collection,
}) async {
  final l10n = context.l10n;
  final cubit = context.read<LumenWorkspaceCubit>();
  final promptController = TextEditingController();
  final countController = TextEditingController(text: '3');
  var selectedProvider = cubit.state.settings.selectedProvider;
  var selectedModel = cubit.state.settings.selectedModel;
  var reviewBeforeAdding = true;
  List<Map<String, dynamic>>? previewRows;
  final selectedPreviewIndexes = <int>{};
  String? errorText;
  var running = false;

  try {
    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final tokens = dialogContext.tokens;
          final providerOptions = <AppSelectOption<String>>[
            AppSelectOption(
              value: 'sample',
              label: l10n.lumenProviderOfflineSample,
            ),
            for (final spec in lumenCloudProviders)
              AppSelectOption(value: spec.id, label: spec.label),
            AppSelectOption(
              value: 'ollama',
              label: l10n.lumenLocalProviderLabel('Ollama'),
            ),
            AppSelectOption(
              value: 'lmstudio',
              label: l10n.lumenLocalProviderLabel('LM Studio'),
            ),
          ];

          return AppDialog(
            title: l10n.lumenGenerateTitle(collection.name),
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppSelect<String>(
                  title: l10n.lumenProviderPlaceholder,
                  value: selectedProvider,
                  placeholder: l10n.lumenProviderPlaceholder,
                  options: providerOptions,
                  onChanged: (value) {
                    setDialogState(() {
                      selectedProvider = value;
                      final spec = lumenCloudProviders
                          .where((p) => p.id == value)
                          .firstOrNull;
                      if (value == 'sample') {
                        selectedModel = 'offline-sample';
                      } else if (spec != null) {
                        selectedModel = spec.defaultModel;
                      } else {
                        final probed = cubit.state.localProbes[value]?.models;
                        selectedModel = (probed != null && probed.isNotEmpty)
                            ? probed.first
                            : 'llama3.2';
                      }
                    });
                  },
                ),
                const AppGap(AppSpacing.md),
                AppTextField(
                  controller: promptController,
                  label: l10n.lumenGeneratePromptLabel,
                  placeholder: l10n.lumenGeneratePromptPlaceholder,
                  minLines: 2,
                  maxLines: 4,
                ),
                const AppGap(AppSpacing.md),
                AppTextField(
                  controller: countController,
                  label: l10n.lumenGenerateCountLabel,
                  placeholder: '3',
                  keyboardType: TextInputType.number,
                ),
                const AppGap(AppSpacing.sm),
                AppToggleRow(
                  title: Text(l10n.lumenReviewBeforeAdding),
                  value: reviewBeforeAdding,
                  onChanged: (v) =>
                      setDialogState(() => reviewBeforeAdding = v),
                ),
                if (errorText != null) ...[
                  const AppGap(AppSpacing.sm),
                  Text(
                    errorText!,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.destructive,
                    ),
                  ),
                ],
                if (previewRows != null) ...[
                  const AppGap(AppSpacing.md),
                  Text(
                    l10n.lumenPreviewCount(previewRows!.length),
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                  const AppGap(AppSpacing.xs),
                  for (var i = 0; i < previewRows!.length; i++)
                    AppCheckboxRow(
                      value: selectedPreviewIndexes.contains(i),
                      title: Text(
                        previewRows![i].values.isNotEmpty
                            ? '${previewRows![i].values.first}'
                            : '#${i + 1}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                      ),
                      onChanged: (checked) => setDialogState(() {
                        if (checked == true) {
                          selectedPreviewIndexes.add(i);
                        } else {
                          selectedPreviewIndexes.remove(i);
                        }
                      }),
                    ),
                ],
              ],
            ),
            actions: [
              AppButton.outline(
                onPressed: () => Navigator.of(dialogContext).pop(),
                child: Text(l10n.commonCancel),
              ),
              if (previewRows != null)
                AppButton.primary(
                  onPressed: selectedPreviewIndexes.isEmpty
                      ? null
                      : () async {
                          final chosen = [
                            for (final idx in selectedPreviewIndexes)
                              previewRows![idx],
                          ];
                          await cubit.commitGeneratedRecords(
                            collectionId: collection.id,
                            records: chosen,
                          );
                          if (dialogContext.mounted) {
                            Navigator.of(dialogContext).pop();
                          }
                        },
                  child: Text(
                    l10n.lumenKeepSelected(selectedPreviewIndexes.length),
                  ),
                )
              else
                AppButton.primary(
                  loading: running,
                  onPressed: () async {
                    setDialogState(() {
                      running = true;
                      errorText = null;
                    });
                    try {
                      final count = int.tryParse(countController.text) ?? 3;
                      final locale = Localizations.localeOf(
                        context,
                      ).languageCode;
                      final res = await cubit.previewGenerate(
                        collection: collection,
                        prompt: promptController.text,
                        count: count,
                        provider: selectedProvider,
                        model: selectedModel,
                        locale: locale,
                      );
                      if (!reviewBeforeAdding) {
                        await cubit.commitGeneratedRecords(
                          collectionId: collection.id,
                          records: res.records,
                        );
                        if (dialogContext.mounted) {
                          Navigator.of(dialogContext).pop();
                        }
                        return;
                      }
                      setDialogState(() {
                        previewRows = res.records;
                        selectedPreviewIndexes
                          ..clear()
                          ..addAll(
                            List<int>.generate(res.records.length, (i) => i),
                          );
                      });
                    } on Object catch (error) {
                      if (dialogContext.mounted) {
                        setDialogState(
                          () => errorText = LumenRedactor.instance.redact(
                            '$error',
                          ),
                        );
                      }
                    } finally {
                      if (dialogContext.mounted) {
                        setDialogState(() => running = false);
                      }
                    }
                  },
                  child: Text(l10n.lumenGenerateAction),
                ),
            ],
          );
        },
      ),
    );
  } finally {
    promptController.dispose();
    countController.dispose();
  }
}
