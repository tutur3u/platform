import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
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
