import 'package:flutter/material.dart';
import 'package:intl/intl.dart';
import 'package:mobile/core/layout/layout.dart';
import 'package:mobile/core/ui/kit/kit.dart';
import 'package:mobile/core/ui/ui.dart';
import 'package:mobile/data/models/office/office_item.dart';
import 'package:mobile/l10n/l10n.dart';

/// One deck or workbook in the Office list: icon, title, edit date and a
/// More button for rename and archive.
class OfficeItemRow extends StatelessWidget {
  const OfficeItemRow({
    required this.item,
    required this.icon,
    required this.onOpen,
    required this.onMore,
    super.key,
  });

  final OfficeItem item;
  final IconData icon;
  final VoidCallback onOpen;
  final VoidCallback onMore;

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final locale = Localizations.localeOf(context).toLanguageTag();
    final edited = item.updatedAt ?? item.createdAt;
    final editedLabel = edited == null
        ? null
        : DateFormat.yMMMd(locale).add_jm().format(edited.toLocal());
    return AppRichRow(
      title: item.title,
      leading: AppIconTile(icon: icon, tone: AppTone.primary),
      meta: [
        if (editedLabel != null)
          AppMetaItem(icon: LucideIcons.clock, label: editedLabel),
      ],
      trailing: AppIconButton(
        icon: const Icon(LucideIcons.ellipsis),
        tooltip: l10n.officeItemActions,
        onPressed: onMore,
      ),
      semanticLabel: [item.title, ?editedLabel].join(', '),
      onTap: onOpen,
      onLongPress: onMore,
    );
  }
}
