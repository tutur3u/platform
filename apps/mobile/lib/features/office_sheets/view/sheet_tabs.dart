import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/features/office_sheets/data/sheet_workbook.dart';
import 'package:mobile/l10n/l10n.dart';

/// Sheet tabs under the grid, with an Add sheet button when editable.
class SheetTabs extends StatelessWidget {
  const SheetTabs({
    required this.sheets,
    required this.activeId,
    required this.onSelect,
    this.onAdd,
    super.key,
  });

  final List<SheetWorksheet> sheets;
  final String activeId;
  final ValueChanged<String> onSelect;

  /// Null hides the button (read-only, or at the sheet limit).
  final VoidCallback? onAdd;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final c = AppTokens.of(context).colorScheme;
    return DecoratedBox(
      decoration: BoxDecoration(
        border: Border(top: BorderSide(color: c.border)),
      ),
      child: SizedBox(
        height: 48,
        child: Row(
          children: [
            Expanded(
              child: Semantics(
                label: l10n.sheetsTabList,
                container: true,
                child: ListView.separated(
                  scrollDirection: Axis.horizontal,
                  padding: const EdgeInsets.symmetric(
                    horizontal: AppSpacing.sm,
                    vertical: AppSpacing.xs,
                  ),
                  itemCount: sheets.length,
                  separatorBuilder: (_, _) =>
                      const SizedBox(width: AppSpacing.xs),
                  itemBuilder: (context, index) {
                    final sheet = sheets[index];
                    final active = sheet.id == activeId;
                    return Semantics(
                      selected: active,
                      button: true,
                      child: AppButton(
                        variant: active
                            ? AppButtonVariant.secondary
                            : AppButtonVariant.ghost,
                        size: AppButtonSize.small,
                        selected: active,
                        onPressed: active ? () {} : () => onSelect(sheet.id),
                        child: ConstrainedBox(
                          constraints: const BoxConstraints(maxWidth: 160),
                          child: Text(
                            sheet.name,
                            maxLines: 1,
                            overflow: TextOverflow.ellipsis,
                          ),
                        ),
                      ),
                    );
                  },
                ),
              ),
            ),
            if (onAdd != null)
              Padding(
                padding: const EdgeInsets.only(right: AppSpacing.sm),
                child: AppIconButton(
                  icon: const Icon(LucideIcons.plus),
                  tooltip: l10n.sheetsAddSheet,
                  onPressed: onAdd,
                ),
              ),
          ],
        ),
      ),
    );
  }
}
