import 'package:flutter/material.dart';
import 'package:flutter/services.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_sheets/data/sheet_editor_controller.dart';
import 'package:mobile/l10n/l10n.dart';

/// Name box and raw-input field above the grid, like the web formula bar.
/// Enter commits and moves down (Shift+Enter up), Tab commits and moves
/// right (Shift+Tab left), Escape discards the draft.
class SheetFormulaBar extends StatefulWidget {
  const SheetFormulaBar({
    required this.reference,
    required this.value,
    required this.readOnly,
    required this.onChanged,
    required this.onCommit,
    required this.onCancel,
    this.focusNode,
    super.key,
  });

  /// Selected cell, such as `B3`.
  final String reference;

  /// Raw input of the selected cell or the pending draft.
  final String value;
  final bool readOnly;
  final ValueChanged<String> onChanged;
  final ValueChanged<SheetMove> onCommit;
  final VoidCallback onCancel;
  final FocusNode? focusNode;

  @override
  State<SheetFormulaBar> createState() => _SheetFormulaBarState();
}

class _SheetFormulaBarState extends State<SheetFormulaBar> {
  late final TextEditingController _text = TextEditingController(
    text: widget.value,
  );

  @override
  void didUpdateWidget(covariant SheetFormulaBar oldWidget) {
    super.didUpdateWidget(oldWidget);
    if (widget.value != _text.text) {
      _text.value = TextEditingValue(
        text: widget.value,
        selection: TextSelection.collapsed(offset: widget.value.length),
      );
    }
  }

  @override
  void dispose() {
    _text.dispose();
    super.dispose();
  }

  KeyEventResult _onKey(FocusNode node, KeyEvent event) {
    if (event is! KeyDownEvent || widget.readOnly) {
      return KeyEventResult.ignored;
    }
    final shift = HardwareKeyboard.instance.isShiftPressed;
    final key = event.logicalKey;
    if (key == LogicalKeyboardKey.enter ||
        key == LogicalKeyboardKey.numpadEnter) {
      widget.onCommit(shift ? SheetMove.up : SheetMove.down);
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.tab) {
      widget.onCommit(shift ? SheetMove.left : SheetMove.right);
      return KeyEventResult.handled;
    }
    if (key == LogicalKeyboardKey.escape) {
      widget.onCancel();
      return KeyEventResult.handled;
    }
    return KeyEventResult.ignored;
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final tokens = AppTokens.of(context);
    final c = tokens.colorScheme;
    return Padding(
      padding: const EdgeInsets.symmetric(
        horizontal: AppSpacing.md,
        vertical: AppSpacing.xs,
      ),
      child: Row(
        children: [
          Semantics(
            label: l10n.sheetsNameBox,
            value: widget.reference,
            child: ExcludeSemantics(
              child: Container(
                width: 64,
                height: 32,
                alignment: Alignment.center,
                decoration: BoxDecoration(
                  border: Border.all(color: c.border),
                  borderRadius: BorderRadius.circular(tokens.radiusSm),
                ),
                child: Text(
                  widget.reference,
                  maxLines: 1,
                  overflow: TextOverflow.ellipsis,
                  style: tokens.typography.uiSm.copyWith(
                    color: c.foreground,
                    fontFeatures: const [FontFeature.tabularFigures()],
                  ),
                ),
              ),
            ),
          ),
          const SizedBox(width: AppSpacing.sm),
          Icon(LucideIcons.squareFunction, size: 16, color: c.mutedForeground),
          const SizedBox(width: AppSpacing.sm),
          Expanded(
            child: Semantics(
              label: l10n.sheetsFormula,
              textField: true,
              child: Focus(
                onKeyEvent: _onKey,
                child: AppTextField(
                  controller: _text,
                  focusNode: widget.focusNode,
                  readOnly: widget.readOnly,
                  placeholder: l10n.sheetsFormulaPlaceholder,
                  autocorrect: false,
                  enableSuggestions: false,
                  textInputAction: TextInputAction.done,
                  onChanged: widget.onChanged,
                  onSubmitted: (_) => widget.onCommit(SheetMove.down),
                ),
              ),
            ),
          ),
        ],
      ),
    );
  }
}
