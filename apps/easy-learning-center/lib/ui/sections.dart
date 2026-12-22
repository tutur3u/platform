import 'package:easy_learning_center/data/models.dart';
import 'package:easy_learning_center/l10n/strings.dart';
import 'package:easy_learning_center/ui/state_views.dart';
import 'package:intl/intl.dart';
import 'package:material_ui/material_ui.dart';

enum Section { results, grades, feedback, invoices }

String _date(BuildContext context, DateTime value) => DateFormat.yMMMd(
  AppStrings.of(context).languageCode,
).format(value.toLocal());

String formatMoney(String amount, String currency, String locale) {
  // Keep the supplied decimal if currency rounding would hide precision.
  final parts = amount.split('.');
  if (amount.length > 15) return '$amount $currency';
  try {
    final format = NumberFormat.simpleCurrency(locale: locale, name: currency);
    if (parts.length == 2 && parts.last.length > format.maximumFractionDigits) {
      return '$amount $currency';
    }
    return format.format(num.parse(amount));
  } on Object {
    return '$amount $currency';
  }
}

/// One tab of the selected child's detail. All text is rendered as plain
/// text with no links.
class SectionList extends StatelessWidget {
  const SectionList({required this.section, required this.detail, super.key});

  final Section section;
  final ChildDetail detail;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final (items, emptyKey, icon) = switch (section) {
      Section.results => (detail.withResult, 'noResults', Icons.task_alt),
      Section.grades => (detail.withGrade, 'noGrades', Icons.grade_outlined),
      Section.feedback => (
        detail.withFeedback,
        'noFeedback',
        Icons.forum_outlined,
      ),
      Section.invoices => (detail.invoices, 'noInvoices', Icons.receipt_long),
    };
    final incomplete = section == Section.invoices && detail.invoicesIncomplete;
    if (items.isEmpty) {
      if (incomplete) {
        return MessageView(
          icon: Icons.info_outline,
          title: s.t('invoicesIncomplete'),
          body: s.t('checkInvoices'),
        );
      }
      return MessageView(icon: icon, title: s.t(emptyKey));
    }
    return ListView.separated(
      key: ValueKey((detail.child.id, section)),
      physics: const AlwaysScrollableScrollPhysics(),
      padding: const EdgeInsets.all(16),
      itemCount: items.length + (incomplete ? 1 : 0),
      separatorBuilder: (_, _) => const SizedBox(height: 12),
      itemBuilder: (context, index) {
        if (incomplete && index == 0) {
          return Semantics(
            liveRegion: true,
            child: Text("${s.t('invoicesIncomplete')} ${s.t('checkInvoices')}"),
          );
        }
        return switch (items[incomplete ? index - 1 : index]) {
          final LearningResult r => _ResultCard(result: r, section: section),
          final Invoice i => _InvoiceCard(invoice: i),
          _ => const SizedBox.shrink(),
        };
      },
    );
  }
}

class _ResultCard extends StatelessWidget {
  const _ResultCard({required this.result, required this.section});

  final LearningResult result;
  final Section section;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final theme = Theme.of(context);
    final (label, value) = switch (section) {
      Section.grades => (s.t('grade'), result.grade!),
      Section.feedback => (s.t('feedback'), result.feedback!),
      _ => (s.t('result'), result.result!),
    };
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Text(result.title, style: theme.textTheme.titleMedium),
            const SizedBox(height: 4),
            Text(
              s.t('published', {'date': _date(context, result.publishedAt)}),
              style: theme.textTheme.bodySmall,
            ),
            const SizedBox(height: 12),
            Text(
              value,
              semanticsLabel: '$label\n$value',
              style: section == Section.grades
                  ? theme.textTheme.headlineSmall?.copyWith(
                      color: theme.colorScheme.primary,
                    )
                  : theme.textTheme.bodyLarge,
            ),
          ],
        ),
      ),
    );
  }
}

class _InvoiceCard extends StatelessWidget {
  const _InvoiceCard({required this.invoice});

  final Invoice invoice;

  @override
  Widget build(BuildContext context) {
    final s = AppStrings.of(context);
    final theme = Theme.of(context);
    final locale = s.languageCode;
    final (statusKey, color) = switch (invoice.status) {
      InvoiceStatus.paid => ('paid', theme.colorScheme.primary),
      InvoiceStatus.partial => ('partial', theme.colorScheme.tertiary),
      InvoiceStatus.unpaid => ('unpaid', theme.colorScheme.error),
    };
    return Card(
      child: Padding(
        padding: const EdgeInsets.all(16),
        child: Column(
          crossAxisAlignment: CrossAxisAlignment.start,
          children: [
            Wrap(
              spacing: 12,
              crossAxisAlignment: WrapCrossAlignment.center,
              children: [
                Text(
                  formatMoney(invoice.amount, invoice.currency, locale),
                  style: theme.textTheme.titleLarge,
                ),
                Chip(
                  label: Text(s.t(statusKey)),
                  side: BorderSide(color: color),
                  labelStyle: TextStyle(color: color),
                ),
              ],
            ),
            const SizedBox(height: 4),
            Text(
              s.t('paidOf', {
                'paid': formatMoney(
                  invoice.paidAmount,
                  invoice.currency,
                  locale,
                ),
                'amount': formatMoney(invoice.amount, invoice.currency, locale),
              }),
            ),
            const SizedBox(height: 4),
            Text(
              s.t('published', {'date': _date(context, invoice.publishedAt)}),
              style: theme.textTheme.bodySmall,
            ),
          ],
        ),
      ),
    );
  }
}
