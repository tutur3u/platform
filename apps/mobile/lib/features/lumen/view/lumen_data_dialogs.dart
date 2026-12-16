import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:flutter_bloc/flutter_bloc.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_cubit.dart';
import 'package:mobile/features/lumen/cubit/lumen_workspace_state.dart';
import 'package:mobile/features/lumen/models/lumen_models.dart';
import 'package:mobile/l10n/l10n.dart';

export 'lumen_dataset_dialogs.dart';
export 'lumen_transfer_dialogs.dart';

/// Opens the record editor / inspector sheet (fields, wikilinks, direct
/// relationships, revision history, duplicate, copy, delete).
Future<void> showLumenRecordInspector(
  BuildContext context, {
  required LumenCollection collection,
  LumenRecord? record,
}) async {
  final cubit = context.read<LumenWorkspaceCubit>();
  await showAppSheet<void>(
    context: context,
    builder: (_) => BlocProvider.value(
      value: cubit,
      child: _LumenRecordInspectorSheet(
        collection: collection,
        initialRecord: record,
      ),
    ),
  );
}

class _LumenRecordInspectorSheet extends StatefulWidget {
  const _LumenRecordInspectorSheet({
    required this.collection,
    this.initialRecord,
  });

  final LumenCollection collection;
  final LumenRecord? initialRecord;

  @override
  State<_LumenRecordInspectorSheet> createState() =>
      _LumenRecordInspectorSheetState();
}

class _LumenRecordInspectorSheetState
    extends State<_LumenRecordInspectorSheet> {
  final Map<String, TextEditingController> _controllers = {};
  final Map<String, bool> _boolValues = {};
  final Map<String, String?> _choiceValues = {};
  bool _saving = false;

  @override
  void initState() {
    super.initState();
    final data = widget.initialRecord?.data ?? const <String, dynamic>{};
    for (final field in widget.collection.fields) {
      if (field.type == LumenFieldType.boolean) {
        _boolValues[field.key] = data[field.key] == true;
      } else if (field.type == LumenFieldType.choice) {
        _choiceValues[field.key] = data[field.key] as String?;
      } else {
        _controllers[field.key] = TextEditingController(
          text: data[field.key] == null ? '' : '${data[field.key]}',
        );
      }
    }
  }

  @override
  void dispose() {
    for (final controller in _controllers.values) {
      controller.dispose();
    }
    super.dispose();
  }

  Map<String, dynamic> _collectData() {
    final data = <String, dynamic>{};
    for (final field in widget.collection.fields) {
      switch (field.type) {
        case LumenFieldType.boolean:
          data[field.key] = _boolValues[field.key] ?? false;
        case LumenFieldType.choice:
          final v = _choiceValues[field.key];
          if (v != null && v.isNotEmpty) data[field.key] = v;
        case LumenFieldType.number:
          final text = _controllers[field.key]?.text.trim() ?? '';
          final parsed = num.tryParse(text);
          if (parsed != null) data[field.key] = parsed;
        case LumenFieldType.text:
        case LumenFieldType.longtext:
        case LumenFieldType.date:
        case LumenFieldType.relation:
          final text = _controllers[field.key]?.text.trim() ?? '';
          if (text.isNotEmpty) data[field.key] = text;
      }
    }
    return data;
  }

  Future<void> _save() async {
    if (_saving) return;
    setState(() => _saving = true);
    try {
      final cubit = context.read<LumenWorkspaceCubit>();
      final data = _collectData();
      if (widget.initialRecord == null) {
        await cubit.addRecord(collectionId: widget.collection.id, data: data);
      } else {
        await cubit.updateRecord(widget.initialRecord!.id, data);
      }
      if (mounted) Navigator.of(context).pop();
    } finally {
      if (mounted) setState(() => _saving = false);
    }
  }

  Future<void> _linkAnotherRecord(
    BuildContext context,
    LumenWorkspaceState state,
  ) async {
    final existing = widget.initialRecord;
    if (existing == null) return;
    final l10n = context.l10n;
    final cubit = context.read<LumenWorkspaceCubit>();
    final candidates = state.records
        .where((r) => !r.deleted && r.id != existing.id)
        .take(40)
        .toList();
    if (candidates.isEmpty) return;

    var selectedTarget = candidates.first.id;
    final labelController = TextEditingController(text: 'related');
    try {
      await showAppDialog<void>(
        context: context,
        builder: (dialogContext) => StatefulBuilder(
          builder: (dialogContext, setDialogState) => AppDialog(
            title: l10n.lumenLinkRecordTitle,
            content: Column(
              mainAxisSize: MainAxisSize.min,
              crossAxisAlignment: CrossAxisAlignment.stretch,
              children: [
                AppSelect<String>(
                  title: l10n.lumenLinkRecordTitle,
                  value: selectedTarget,
                  placeholder: l10n.lumenLinkTargetPlaceholder,
                  options: [
                    for (final c in candidates)
                      AppSelectOption(
                        value: c.id,
                        label: c.titleFor(state.collectionById(c.collectionId)),
                      ),
                  ],
                  onChanged: (value) =>
                      setDialogState(() => selectedTarget = value),
                ),
                const AppGap(AppSpacing.md),
                AppTextField(
                  controller: labelController,
                  label: l10n.lumenLinkLabel,
                  placeholder: l10n.lumenLinkLabelPlaceholder,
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
                  Navigator.of(dialogContext).pop();
                  unawaited(
                    cubit.linkRecords(
                      sourceId: existing.id,
                      targetId: selectedTarget,
                      label: labelController.text,
                    ),
                  );
                },
                child: Text(l10n.lumenLinkAction),
              ),
            ],
          ),
        ),
      );
    } finally {
      labelController.dispose();
    }
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = context.tokens;
    final record = widget.initialRecord;

    return BlocBuilder<LumenWorkspaceCubit, LumenWorkspaceState>(
      builder: (context, state) {
        final liveRecord = record == null
            ? null
            : state.recordById(record.id) ?? record;
        final directLinks = liveRecord == null
            ? const <LumenRelationship>[]
            : state.relationships
                  .where(
                    (rel) =>
                        !rel.removed &&
                        (rel.sourceId == liveRecord.id ||
                            rel.targetId == liveRecord.id),
                  )
                  .toList();

        return AppSheetScaffold(
          title: record == null
              ? l10n.lumenAddRecordTitle(widget.collection.name)
              : liveRecord!.titleFor(widget.collection),
          actions: [
            if (liveRecord != null) ...[
              AppButton.ghost(
                onPressed: () {
                  final md = widget.collection.fields
                      .map(
                        (f) =>
                            '**${f.label}**: ${liveRecord.data[f.key] ?? ''}',
                      )
                      .join('\n');
                  unawaited(Clipboard.setData(ClipboardData(text: md)));
                  showAppToast(context, message: l10n.lumenCopiedMarkdown);
                },
                child: Text(l10n.lumenCopyMarkdown),
              ),
              AppButton.ghost(
                onPressed: () {
                  unawaited(
                    context.read<LumenWorkspaceCubit>().duplicateRecord(
                      liveRecord.id,
                    ),
                  );
                  Navigator.of(context).pop();
                },
                child: Text(l10n.lumenDuplicate),
              ),
              AppButton.destructive(
                onPressed: () {
                  unawaited(
                    context.read<LumenWorkspaceCubit>().deleteRecord(
                      liveRecord.id,
                    ),
                  );
                  Navigator.of(context).pop();
                },
                child: Text(l10n.commonDelete),
              ),
            ],
            AppButton.outline(
              onPressed: () => Navigator.of(context).pop(),
              child: Text(l10n.commonCancel),
            ),
            AppButton.primary(
              loading: _saving,
              onPressed: _save,
              child: Text(l10n.commonSave),
            ),
          ],
          child: ListView(
            padding: const EdgeInsets.all(AppSpacing.lg),
            children: [
              if (liveRecord?.synthetic ?? false) ...[
                Align(
                  alignment: AlignmentDirectional.centerStart,
                  child: AppBadge(
                    variant: AppBadgeVariant.warning,
                    child: Text(l10n.lumenSyntheticBadge),
                  ),
                ),
                const AppGap(AppSpacing.md),
              ],
              for (final field in widget.collection.fields) ...[
                _buildFieldEditor(context, field),
                const AppGap(AppSpacing.md),
              ],
              if (liveRecord != null) ...[
                const Divider(),
                const AppGap(AppSpacing.md),
                Row(
                  children: [
                    Text(
                      l10n.lumenConnectionsTitle,
                      style: tokens.typography.heading,
                    ),
                    const Spacer(),
                    AppButton.outline(
                      size: AppButtonSize.small,
                      leading: const Icon(LucideIcons.link2, size: 14),
                      onPressed: () =>
                          unawaited(_linkAnotherRecord(context, state)),
                      child: Text(l10n.lumenLinkAction),
                    ),
                  ],
                ),
                const AppGap(AppSpacing.sm),
                if (directLinks.isEmpty)
                  Text(
                    l10n.lumenNoConnections,
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  )
                else
                  for (final rel in directLinks)
                    AppListTile(
                      leading: const Icon(
                        LucideIcons.gitCommitHorizontal,
                        size: 16,
                      ),
                      title: Text(() {
                        final otherId = rel.sourceId == liveRecord.id
                            ? rel.targetId
                            : rel.sourceId;
                        final other = state.recordById(otherId);
                        final col = other == null
                            ? null
                            : state.collectionById(other.collectionId);
                        return other?.titleFor(col) ?? otherId;
                      }(), style: tokens.typography.ui),
                      subtitle: Text(
                        rel.label,
                        style: tokens.typography.caption.copyWith(
                          color: tokens.colorScheme.mutedForeground,
                        ),
                      ),
                      trailing: AppIconButton(
                        icon: const Icon(LucideIcons.unlink, size: 16),
                        tooltip: l10n.commonRemove,
                        onPressed: () => unawaited(
                          context
                              .read<LumenWorkspaceCubit>()
                              .removeRelationship(rel.id),
                        ),
                      ),
                    ),
                if (liveRecord.history.isNotEmpty) ...[
                  const AppGap(AppSpacing.md),
                  Text(
                    l10n.lumenHistoryTitle(liveRecord.history.length),
                    style: tokens.typography.caption.copyWith(
                      color: tokens.colorScheme.mutedForeground,
                    ),
                  ),
                ],
              ],
            ],
          ),
        );
      },
    );
  }

  Widget _buildFieldEditor(BuildContext context, LumenField field) {
    final l10n = context.l10n;
    switch (field.type) {
      case LumenFieldType.boolean:
        return AppToggleRow(
          title: Text(field.label),
          value: _boolValues[field.key] ?? false,
          onChanged: (v) => setState(() => _boolValues[field.key] = v),
        );
      case LumenFieldType.choice:
        return Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(
              field.label,
              style: context.tokens.typography.caption.copyWith(
                color: context.tokens.colorScheme.mutedForeground,
              ),
            ),
            const AppGap(AppSpacing.xs),
            AppSelect<String>(
              title: field.label,
              value: _choiceValues[field.key],
              placeholder: l10n.lumenFieldSelectPlaceholder(field.label),
              options: [
                for (final option in field.options)
                  AppSelectOption(value: option, label: option),
              ],
              onChanged: (v) => setState(() => _choiceValues[field.key] = v),
            ),
          ],
        );
      case LumenFieldType.longtext:
        return AppTextField(
          controller: _controllers[field.key],
          label: field.label,
          placeholder: l10n.lumenFieldTextPlaceholder(field.label),
          minLines: 3,
          maxLines: 6,
          helperText: l10n.lumenWikilinkHint,
        );
      case LumenFieldType.number:
        return AppTextField(
          controller: _controllers[field.key],
          label: field.label,
          placeholder: l10n.lumenFieldNumberPlaceholder(field.label),
          keyboardType: TextInputType.number,
        );
      case LumenFieldType.date:
        return AppTextField(
          controller: _controllers[field.key],
          label: field.label,
          placeholder: 'YYYY-MM-DD',
        );
      case LumenFieldType.text:
      case LumenFieldType.relation:
        return AppTextField(
          controller: _controllers[field.key],
          label: field.label,
          placeholder: l10n.lumenFieldTextPlaceholder(field.label),
        );
    }
  }
}
