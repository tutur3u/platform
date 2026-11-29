import 'package:flutter/material.dart';
import 'package:mobile/core/ui/ui.dart';

/// Label with date and time chips for the event form's start and end rows.
class EventDateTimeRow extends StatelessWidget {
  const EventDateTimeRow({
    required this.label,
    required this.dateText,
    required this.onDateTap,
    this.timeText,
    this.onTimeTap,
    super.key,
  });

  final String label;
  final String dateText;
  final String? timeText;
  final VoidCallback onDateTap;
  final VoidCallback? onTimeTap;

  @override
  Widget build(BuildContext context) {
    return LayoutBuilder(
      builder: (context, constraints) {
        // Chips keep their natural width up to two thirds of the row, so the
        // label still has room on narrow phones and at large text scales. The
        // date chip absorbs the remaining shrink; the time chip is capped at
        // half the chip space so it can never push the date out.
        final chipsMaxWidth = constraints.maxWidth * 2 / 3;
        return Row(
          children: [
            Expanded(
              child: Text(label, style: Theme.of(context).textTheme.bodyMedium),
            ),
            const SizedBox(width: AppSpacing.sm),
            ConstrainedBox(
              constraints: BoxConstraints(maxWidth: chipsMaxWidth),
              child: Row(
                mainAxisSize: MainAxisSize.min,
                children: [
                  Flexible(
                    child: AppChip(
                      label: _ChipText(dateText),
                      onPressed: onDateTap,
                    ),
                  ),
                  if (timeText != null) ...[
                    const SizedBox(width: AppSpacing.sm),
                    ConstrainedBox(
                      constraints: BoxConstraints(
                        maxWidth: (chipsMaxWidth - AppSpacing.sm) / 2,
                      ),
                      child: AppChip(
                        label: _ChipText(timeText!),
                        onPressed: onTimeTap,
                      ),
                    ),
                  ],
                ],
              ),
            ),
          ],
        );
      },
    );
  }
}

/// Single-line chip label. Ellipsis only trims the painted text; semantics
/// still announce the full value.
class _ChipText extends StatelessWidget {
  const _ChipText(this.text);

  final String text;

  @override
  Widget build(BuildContext context) =>
      Text(text, maxLines: 1, overflow: TextOverflow.ellipsis, softWrap: false);
}
