part of 'transaction_detail_sheet.dart';

class _TransactionSummaryCard extends StatelessWidget {
  const _TransactionSummaryCard({
    required this.transaction,
    required this.workspaceCurrency,
    required this.exchangeRates,
    required this.showAmounts,
  });

  final Transaction transaction;
  final String workspaceCurrency;
  final List<ExchangeRate> exchangeRates;
  final bool showAmounts;

  String _money(double? value, String currency, {bool approximate = false}) {
    if (value == null) return financeMaskedAmountPlaceholder;
    return maskFinanceValue(
      formatFinanceAmount(
        value,
        currency,
        signed: !transaction.isTransfer,
        approximate: approximate,
      ),
      showAmounts: showAmounts,
    );
  }

  @override
  Widget build(BuildContext context) {
    final l10n = context.l10n;
    final amount = transaction.amount;
    final hiddenAmount = showAmounts ? null : l10n.financeHiddenAmount;
    final transfer = transaction.transfer;
    final currency = transaction.walletCurrency ?? workspaceCurrency;
    final walletName = transaction.walletName ?? '—';
    final title = transfer == null
        ? transaction.categoryName ?? walletName
        : transfer.isOrigin
        ? '$walletName → ${transfer.linkedWalletName}'
        : '${transfer.linkedWalletName} → $walletName';
    final target = transaction.reportCurrency ?? workspaceCurrency;
    final converted = currency.toUpperCase() != target.toUpperCase()
        ? transactionAmountIn(
            transaction,
            source: currency,
            target: target,
            rates: exchangeRates,
          )
        : null;
    final linkedCurrency = transfer?.linkedWalletCurrency;
    return AppSummaryHero(
      eyebrow: title,
      headline: _money(amount, currency),
      headlineSemanticsLabel: amount == null
          ? l10n.financeHiddenAmount
          : hiddenAmount,
      icon: resolveTransactionCategoryIcon(transaction),
      tone: transaction.isTransfer
          ? AppTone.primary
          : (amount ?? 0) < 0
          ? AppTone.destructive
          : AppTone.success,
      supporting: transaction.description,
      facts: [
        if (linkedCurrency != null &&
            transfer?.linkedAmount != null &&
            linkedCurrency.toUpperCase() != currency.toUpperCase())
          AppHeroFact(
            label: transfer!.linkedWalletName,
            value: _money(transfer.linkedAmount, linkedCurrency),
            valueSemanticsLabel: hiddenAmount,
          )
        else if (converted != null)
          AppHeroFact(
            label: target,
            value: _money(converted, target, approximate: true),
            valueSemanticsLabel: hiddenAmount,
          ),
        if (!transaction.isTransfer && transaction.walletName != null)
          AppHeroFact(label: l10n.financeWallet, value: walletName),
      ],
    );
  }
}

/// A titled group: an overline above one card that holds its rows.
class _DetailSectionCard extends StatelessWidget {
  const _DetailSectionCard({required this.title, required this.child});

  final String title;
  final Widget child;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    return Column(
      crossAxisAlignment: CrossAxisAlignment.stretch,
      children: [
        Padding(
          padding: const EdgeInsetsDirectional.fromSTEB(4, 0, 4, 8),
          child: Semantics(
            header: true,
            child: Text(
              title,
              style: tokens.typography.caption.copyWith(
                color: tokens.colorScheme.mutedForeground,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ),
        AppCard(padding: const EdgeInsets.symmetric(vertical: 4), child: child),
      ],
    );
  }
}

/// Privacy chips inside a section card.
class _DetailChips extends StatelessWidget {
  const _DetailChips({required this.chips});

  final List<Widget> chips;

  @override
  Widget build(BuildContext context) => Padding(
    padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
    child: Wrap(spacing: 8, runSpacing: 8, children: chips),
  );
}

/// Hairline between quick-action rows, inset past their icons.
class _QuickActionDivider extends StatelessWidget {
  const _QuickActionDivider();

  @override
  Widget build(BuildContext context) => Divider(
    height: 1,
    thickness: 1,
    indent: 58,
    color: context.tokens.colorScheme.border.withValues(alpha: 0.6),
  );
}

class _QuickActionIcon extends StatelessWidget {
  const _QuickActionIcon({required this.icon, required this.color});

  final IconData icon;
  final Color color;

  @override
  Widget build(BuildContext context) => Container(
    width: 32,
    height: 32,
    decoration: BoxDecoration(
      color: color.withValues(alpha: 0.12),
      borderRadius: context.tokens.borderRadiusMd,
    ),
    child: Icon(icon, size: 16, color: color),
  );
}

/// One editable property: icon, label over its value, and a chevron.
class _QuickActionTile extends StatelessWidget {
  const _QuickActionTile({
    required this.icon,
    required this.label,
    required this.value,
    this.onTap,
  });

  final IconData icon;
  final String label;
  final String value;
  final VoidCallback? onTap;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final colors = tokens.colorScheme;
    return InkWell(
      onTap: onTap,
      child: ConstrainedBox(
        constraints: const BoxConstraints(minHeight: 56),
        child: Padding(
          padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
          child: Row(
            spacing: 12,
            children: [
              _QuickActionIcon(icon: icon, color: colors.primary),
              Expanded(
                child: Column(
                  crossAxisAlignment: CrossAxisAlignment.start,
                  children: [
                    Text(
                      label,
                      maxLines: 1,
                      overflow: TextOverflow.ellipsis,
                      style: tokens.typography.caption.copyWith(
                        color: colors.mutedForeground,
                      ),
                    ),
                    Text(
                      value,
                      maxLines: 2,
                      overflow: TextOverflow.ellipsis,
                      style: tokens.typography.uiSm.copyWith(
                        fontWeight: FontWeight.w600,
                      ),
                    ),
                  ],
                ),
              ),
              if (onTap != null)
                Icon(
                  Icons.chevron_right_rounded,
                  size: 18,
                  color: colors.mutedForeground,
                ),
            ],
          ),
        ),
      ),
    );
  }
}

class _QuickActionToggleTile extends StatelessWidget {
  const _QuickActionToggleTile({
    required this.icon,
    required this.label,
    required this.value,
    required this.enabled,
    required this.activeLabel,
    required this.inactiveLabel,
    required this.onChanged,
  });

  final IconData icon;
  final String label;
  final bool value;
  final bool enabled;
  final String activeLabel;
  final String inactiveLabel;
  final ValueChanged<bool> onChanged;

  @override
  Widget build(BuildContext context) {
    final tokens = context.tokens;
    final colors = tokens.colorScheme;
    return ConstrainedBox(
      constraints: const BoxConstraints(minHeight: 56),
      child: Padding(
        padding: const EdgeInsets.symmetric(horizontal: 14, vertical: 10),
        child: Row(
          spacing: 12,
          children: [
            _QuickActionIcon(
              icon: icon,
              color: value ? colors.primary : colors.mutedForeground,
            ),
            Expanded(
              child: Column(
                crossAxisAlignment: CrossAxisAlignment.start,
                children: [
                  Text(
                    label,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: tokens.typography.caption.copyWith(
                      color: colors.mutedForeground,
                    ),
                  ),
                  Text(
                    value ? activeLabel : inactiveLabel,
                    maxLines: 1,
                    overflow: TextOverflow.ellipsis,
                    style: tokens.typography.uiSm.copyWith(
                      fontWeight: FontWeight.w600,
                    ),
                  ),
                ],
              ),
            ),
            shad.Switch(value: value, onChanged: enabled ? onChanged : null),
          ],
        ),
      ),
    );
  }
}

class _DetailChip extends StatelessWidget {
  const _DetailChip({
    required this.icon,
    required this.label,
    required this.color,
  });

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 7),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 14, color: color),
          const shad.Gap(6),
          Flexible(
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: shad.Theme.of(context).typography.xSmall.copyWith(
                color: color,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

class _PreviewChip extends StatelessWidget {
  const _PreviewChip({
    required this.icon,
    required this.label,
    required this.color,
  });

  final IconData icon;
  final String label;
  final Color color;

  @override
  Widget build(BuildContext context) {
    return Container(
      padding: const EdgeInsets.symmetric(horizontal: 8, vertical: 5),
      decoration: BoxDecoration(
        color: color.withValues(alpha: 0.10),
        borderRadius: BorderRadius.circular(999),
      ),
      child: Row(
        mainAxisSize: MainAxisSize.min,
        children: [
          Icon(icon, size: 12, color: color),
          const shad.Gap(4),
          ConstrainedBox(
            constraints: const BoxConstraints(maxWidth: 148),
            child: Text(
              label,
              maxLines: 1,
              overflow: TextOverflow.ellipsis,
              style: shad.Theme.of(context).typography.xSmall.copyWith(
                color: color,
                fontWeight: FontWeight.w700,
              ),
            ),
          ),
        ],
      ),
    );
  }
}

List<Widget> _transactionPrivacyChips(
  BuildContext context,
  Transaction transaction,
) {
  final l10n = context.l10n;
  final theme = shad.Theme.of(context);
  final excludedReportColor = theme.colorScheme.mutedForeground.withValues(
    alpha: 0.72,
  );
  return [
    if (transaction.reportOptIn == true)
      _DetailChip(
        icon: Icons.insights_outlined,
        label: l10n.financeReportOptIn,
        color: theme.colorScheme.primary,
      )
    else
      _DetailChip(
        icon: Icons.insights_outlined,
        label: l10n.financeExcludedFromReports,
        color: excludedReportColor,
      ),
    if (transaction.isAmountConfidential == true)
      _DetailChip(
        icon: Icons.visibility_off_outlined,
        label: l10n.financeConfidentialAmount,
        color: theme.colorScheme.destructive,
      ),
    if (transaction.isDescriptionConfidential == true)
      _DetailChip(
        icon: Icons.notes_outlined,
        label: l10n.financeConfidentialDescription,
        color: theme.colorScheme.destructive,
      ),
    if (transaction.isCategoryConfidential == true)
      _DetailChip(
        icon: Icons.category_outlined,
        label: l10n.financeConfidentialCategory,
        color: theme.colorScheme.destructive,
      ),
  ];
}

/// Deleting a linked transfer also removes its row in the other wallet. A
/// synthetic pair is only a display guess, so its rows are deleted separately.
String _deleteConfirmMessage(AppLocalizations l10n, Transaction transaction) {
  final transfer = transaction.transfer;
  return transfer != null && !transfer.isSynthetic
      ? l10n.financeDeleteTransferConfirm
      : l10n.financeDeleteTransactionConfirm;
}
