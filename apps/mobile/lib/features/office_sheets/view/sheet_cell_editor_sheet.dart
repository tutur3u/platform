import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

/// Phone cell editor. Resolves the new raw input, or null when cancelled.
Future<String?> showSheetCellEditor(
  BuildContext context, {
  required String reference,
  required String initial,
}) {
  return showAppSheet<String>(
    context: context,
    builder: (context) =>
        _SheetCellEditor(reference: reference, initial: initial),
  );
}

class _SheetCellEditor extends StatefulWidget {
  const _SheetCellEditor({required this.reference, required this.initial});

  final String reference;
  final String initial;

  @override
  State<_SheetCellEditor> createState() => _SheetCellEditorState();
}

class _SheetCellEditorState extends State<_SheetCellEditor> {
  late final TextEditingController _text = TextEditingController(
    text: widget.initial,
  );

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  void _done() => Navigator.of(context).pop(_text.text);

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppSheetScaffold(
      title: l10n.sheetsCellEditor,
      description: widget.reference,
      actions: [
        AppButton.ghost(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.commonCancel),
        ),
        AppButton.primary(onPressed: _done, child: Text(l10n.commonSave)),
      ],
      child: Padding(
        padding: const EdgeInsets.only(bottom: AppSpacing.md),
        child: AppTextField(
          controller: _text,
          autofocus: true,
          label: l10n.sheetsFormula,
          placeholder: l10n.sheetsFormulaPlaceholder,
          autocorrect: false,
          enableSuggestions: false,
          textInputAction: TextInputAction.done,
          onSubmitted: (_) => _done(),
        ),
      ),
    );
  }
}
