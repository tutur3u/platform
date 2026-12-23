import 'dart:async';

import 'package:flutter/material.dart';
import 'package:mobile/core/cache/cache_store.dart';
import 'package:mobile/core/interaction/app_haptics.dart';
import 'package:mobile/data/models/finance/exchange_rate.dart';
import 'package:mobile/data/models/finance/transaction.dart';
import 'package:mobile/data/repositories/finance_repository.dart';
import 'package:mobile/features/finance/cubit/finance_cubit.dart';
import 'package:mobile/features/finance/finance_cache.dart';
import 'package:mobile/features/finance/finance_delete_errors.dart';
import 'package:mobile/features/finance/finance_permissions.dart';
import 'package:mobile/features/finance/view/transaction_detail_sheet.dart';
import 'package:mobile/l10n/l10n.dart';

Future<void> invalidateFinanceMutationCaches(String wsId) async {
  FinanceCubit.clearWorkspaceCache(wsId);
  await CacheStore.instance.invalidateTags(const [
    financeOverviewCacheTag,
    financeTransactionsCacheTag,
    financeWalletsCacheTag,
  ], workspaceId: wsId);
}

Future<bool> openTransactionDetailSheet(
  BuildContext context, {
  required String wsId,
  required Transaction transaction,
  required FinanceRepository repository,
  String? workspaceCurrency,
  List<ExchangeRate>? exchangeRates,
}) {
  final l10n = context.l10n;
  final confidential =
      transaction.isAmountConfidential == true ||
      transaction.isDescriptionConfidential == true ||
      transaction.isCategoryConfidential == true;
  bool canChange(String verb) =>
      canManageFinance(context, '${verb}_transactions', listen: false) &&
      (!confidential ||
          canManageFinance(
            context,
            '${verb}_confidential_transactions',
            listen: false,
          ));
  return showTransactionDetailSheet(
    context,
    wsId: wsId,
    transaction: transaction,
    canEdit: canChange('update'),
    canDelete: canChange('delete'),
    repository: repository,
    workspaceCurrency: workspaceCurrency,
    exchangeRates: exchangeRates,
    onSave:
        ({
          required transactionId,
          required amount,
          description,
          takenAt,
          walletId,
          categoryId,
          tagIds,
          reportOptIn,
          isAmountConfidential,
          isDescriptionConfidential,
          isCategoryConfidential,
        }) async {
          final updated = await repository.updateTransaction(
            wsId: wsId,
            transactionId: transactionId,
            amount: amount,
            description: description,
            takenAt: takenAt,
            walletId: walletId,
            categoryId: categoryId,
            tagIds: tagIds,
            reportOptIn: reportOptIn,
            isAmountConfidential: isAmountConfidential,
            isDescriptionConfidential: isDescriptionConfidential,
            isCategoryConfidential: isCategoryConfidential,
          );
          await invalidateFinanceMutationCaches(wsId);
          unawaited(AppHaptics.drop());
          return updated;
        },
    onDelete: (transactionId) async {
      await runFinanceDelete(
        l10n,
        () => repository.deleteTransaction(
          wsId: wsId,
          transactionId: transactionId,
        ),
      );
      await invalidateFinanceMutationCaches(wsId);
      unawaited(AppHaptics.drop());
    },
  );
}

Future<bool> openCreateTransactionSheet(
  BuildContext context, {
  required String wsId,
  required FinanceRepository repository,
  List<ExchangeRate>? exchangeRates,
  String? initialWalletId,
  String? initialDestinationWalletId,
  bool initialIncome = false,
  bool initialTransfer = false,
}) {
  return showCreateTransactionSheet(
    context,
    wsId: wsId,
    repository: repository,
    exchangeRates: exchangeRates,
    initialWalletId: initialWalletId,
    initialDestinationWalletId: initialDestinationWalletId,
    initialIncome: initialIncome,
    initialTransfer: initialTransfer,
    onCreate:
        ({
          required amount,
          description,
          takenAt,
          walletId,
          categoryId,
          tagIds,
          reportOptIn,
          isAmountConfidential,
          isDescriptionConfidential,
          isCategoryConfidential,
        }) async {
          if (walletId == null) {
            throw ArgumentError(
              'walletId must not be null when creating a transaction',
            );
          }

          final transactionId = await repository.createTransaction(
            wsId: wsId,
            amount: amount,
            description: description,
            takenAt: takenAt ?? DateTime.now(),
            walletId: walletId,
            categoryId: categoryId,
            tagIds: tagIds,
            reportOptIn: reportOptIn,
            isAmountConfidential: isAmountConfidential,
            isDescriptionConfidential: isDescriptionConfidential,
            isCategoryConfidential: isCategoryConfidential,
          );
          await invalidateFinanceMutationCaches(wsId);
          unawaited(AppHaptics.drop());
          return transactionId;
        },
  );
}
