import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/l10n/l10n.dart';

/// Longest title the Office API accepts.
const int officeTitleMaxLength = 200;

/// Asks for an Office item title, for New and Rename. Resolves to the trimmed
/// title, or null when dismissed.
Future<String?> showOfficeTitleDialog({
  required BuildContext context,
  required String title,
  required String confirmLabel,
  required String placeholder,
  String initialValue = '',
}) {
  return showAppDialog<String>(
    context: context,
    builder: (_) => _OfficeTitleDialog(
      title: title,
      confirmLabel: confirmLabel,
      placeholder: placeholder,
      initialValue: initialValue,
    ),
  );
}

class _OfficeTitleDialog extends StatefulWidget {
  const _OfficeTitleDialog({
    required this.title,
    required this.confirmLabel,
    required this.placeholder,
    required this.initialValue,
  });

  final String title;
  final String confirmLabel;
  final String placeholder;
  final String initialValue;

  @override
  State<_OfficeTitleDialog> createState() => _OfficeTitleDialogState();
}

class _OfficeTitleDialogState extends State<_OfficeTitleDialog> {
  late final TextEditingController _controller =
      TextEditingController(text: widget.initialValue)
        ..selection = TextSelection(
          baseOffset: 0,
          extentOffset: widget.initialValue.length,
        );

  bool get _valid => _controller.text.trim().isNotEmpty;

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  void _submit() {
    if (!_valid) return;
    Navigator.of(context).pop(_controller.text.trim());
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    return AppDialog(
      title: widget.title,
      content: AppTextField(
        controller: _controller,
        autofocus: true,
        label: l10n.officeTitleLabel,
        placeholder: widget.placeholder,
        maxLength: officeTitleMaxLength,
        textInputAction: TextInputAction.done,
        textCapitalization: TextCapitalization.sentences,
        onChanged: (_) => setState(() {}),
        onSubmitted: (_) => _submit(),
      ),
      actions: [
        AppButton.ghost(
          onPressed: () => Navigator.of(context).pop(),
          child: Text(l10n.commonCancel),
        ),
        AppButton(
          onPressed: _valid ? _submit : null,
          child: Text(widget.confirmLabel),
        ),
      ],
    );
  }
}
