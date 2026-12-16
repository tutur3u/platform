import 'dart:convert';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/features/lumen/security/lumen_redactor.dart';
import 'package:mobile/l10n/l10n.dart';

/// Shows dataset profiling (Analyze): missing values, unique counts, top
/// repeated values, and numeric distributions.
Future<void> showLumenAnalyzeSheet(
  BuildContext context, {
  required LumenCollection collection,
  required List<LumenRecord> records,
}) async {
  final l10n = context.l10n;
  final cubit = context.read<LumenWorkspaceCubit>();
  final profile = cubit.graphService.profileCollection(collection, records);
  await showAppSheet<void>(
    context: context,
    builder: (sheetContext) {
      final tokens = sheetContext.tokens;
      return AppSheetScaffold(
        title: l10n.lumenAnalyzeTitle(collection.name),
        child: ListView(
          padding: const EdgeInsets.all(AppSpacing.lg),
          children: [
            AppCard(
              child: Row(
                children: [
                  Expanded(
                    child: Text(
                      l10n.lumenAnalyzeSummary(
                        profile.totalRecords,
                        profile.syntheticCount,
                      ),
                      style: tokens.typography.ui,
                    ),
                  ),
                ],
              ),
            ),
            const AppGap(AppSpacing.md),
            for (final field in profile.fields) ...[
              AppCard(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Row(
                      children: [
                        Text(
                          field.fieldLabel,
                          style: tokens.typography.heading,
                        ),
                        const SizedBox(width: AppSpacing.sm),
                        AppBadge.outline(child: Text(field.fieldType.name)),
                      ],
                    ),
                    const AppGap(AppSpacing.xs),
                    Text(
                      l10n.lumenAnalyzeFieldStats(
                        field.filledCount,
                        field.missingCount,
                        field.uniqueCount,
                      ),
                      style: tokens.typography.caption.copyWith(
                        color: tokens.colorScheme.mutedForeground,
                      ),
                    ),
                    if (field.minNumber != null) ...[
                      const AppGap(AppSpacing.xs),
                      Text(
                        l10n.lumenAnalyzeNumericStats(
                          field.minNumber!.toStringAsFixed(1),
                          field.avgNumber!.toStringAsFixed(1),
                          field.maxNumber!.toStringAsFixed(1),
                        ),
                        style: tokens.typography.numeric,
                      ),
                    ],
                    if (field.topValues.isNotEmpty) ...[
                      const AppGap(AppSpacing.sm),
                      Wrap(
                        spacing: AppSpacing.xs,
                        runSpacing: AppSpacing.xs,
                        children: [
                          for (final top in field.topValues)
                            AppBadge(
                              child: Text('${top.value} (${top.count})'),
                            ),
                        ],
                      ),
                    ],
                  ],
                ),
              ),
              const AppGap(AppSpacing.sm),
            ],
          ],
        ),
      );
    },
  );
}

/// Shows JSON / CSV Import & Export modal (compatible with `tutur3u/lumen`).
Future<void> showLumenImportExportDialog(
  BuildContext context, {
  required LumenCollection? activeCollection,
}) async {
  final l10n = context.l10n;
  final cubit = context.read<LumenWorkspaceCubit>();
  final pasteController = TextEditingController();
  String? statusText;

  try {
    await showAppDialog<void>(
      context: context,
      builder: (dialogContext) => StatefulBuilder(
        builder: (dialogContext, setDialogState) {
          final tokens = dialogContext.tokens;
          return AppDialog(
            title: l10n.lumenImportExportTitle,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                Wrap(
                  spacing: AppSpacing.sm,
                  runSpacing: AppSpacing.sm,
                  children: [
                    AppButton.outline(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.download, size: 14),
                      onPressed: () async {
                        final json = await cubit.exportProjectJson();
                        await Clipboard.setData(ClipboardData(text: json));
                        setDialogState(
                          () => statusText = l10n.lumenExportCopiedJson,
                        );
                      },
                      child: Text(l10n.lumenExportJson),
                    ),
                    if (activeCollection != null)
                      AppButton.outline(
                        size: AppButtonSize.small,
                        leading: const Icon(
                          LucideIcons.fileSpreadsheet,
                          size: 14,
                        ),
                        onPressed: () async {
                          final csv = cubit.dataTransfer.exportCollectionCsv(
                            activeCollection,
                            cubit.state.recordsForCollection(
                              activeCollection.id,
                            ),
                          );
                          await Clipboard.setData(ClipboardData(text: csv));
                          setDialogState(
                            () => statusText = l10n.lumenExportCopiedCsv,
                          );
                        },
                        child: Text(l10n.lumenExportCsv),
                      ),
                  ],
                ),
                const AppGap(AppSpacing.md),
                AppTextField(
                  controller: pasteController,
                  label: l10n.lumenImportPasteLabel,
                  placeholder: l10n.lumenImportPastePlaceholder,
                  minLines: 4,
                  maxLines: 8,
                ),
                if (statusText != null) ...[
                  const AppGap(AppSpacing.sm),
                  Text(
                    statusText!,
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
              AppButton.primary(
                onPressed: () async {
                  final text = pasteController.text.trim();
                  if (text.isEmpty) return;
                  try {
                    if (text.startsWith('{')) {
                      final parsed = jsonDecode(text);
                      if (parsed is Map && parsed['format'] == 'lumen-export') {
                        final res = await cubit.importProjectJson(text);
                        setDialogState(
                          () => statusText = l10n.lumenImportSuccess(
                            res.records,
                            res.collections,
                          ),
                        );
                        return;
                      }
                    }
                    if (activeCollection != null) {
                      final res = await cubit.importCollectionCsv(
                        activeCollection,
                        text,
                      );
                      setDialogState(
                        () => statusText = l10n.lumenImportSuccess(
                          res.records,
                          res.collections,
                        ),
                      );
                    }
                  } on Object catch (error) {
                    if (dialogContext.mounted) {
                      setDialogState(
                        () => statusText = LumenRedactor.instance.redact(
                          '$error',
                        ),
                      );
                    }
                  }
                },
                child: Text(l10n.lumenImportAction),
              ),
            ],
          );
        },
      ),
    );
  } finally {
    pasteController.dispose();
  }
}
