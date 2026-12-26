// Matches apps/mobile/lib/data/repositories/finance_repository.dart, finance_repository_mutations.dart, finance_repository_taxonomy.dart, models/finance/budget.dart

import { formatDateKey, type CalendarDate } from '../shared/zonedTime';
import type { FinanceBudgetPeriod } from './types';

function toWireNumber(decimal: string, field: string): number {
  const parsed = Number(decimal);
  if (!Number.isFinite(parsed)) {
    throw new Error(`Invalid numeric value for ${field}`);
  }
  return parsed;
}

export function buildCreateTransactionBody(input: {
  readonly amount: string;
  readonly walletId: string;
  readonly takenAt: Date;
  readonly clientTransactionId: string;
  readonly description?: string | null;
  readonly categoryId?: string | null;
  readonly tagIds?: readonly string[] | null;
  readonly reportOptIn?: boolean | null;
  readonly isAmountConfidential?: boolean | null;
  readonly isDescriptionConfidential?: boolean | null;
  readonly isCategoryConfidential?: boolean | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    amount: toWireNumber(input.amount, 'amount'),
    origin_wallet_id: input.walletId,
    taken_at: input.takenAt.toISOString(),
    client_transaction_id: input.clientTransactionId,
  };
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['category_id'] = input.categoryId;
  }
  if (input.tagIds !== undefined && input.tagIds !== null) {
    body['tag_ids'] = [...input.tagIds];
  }
  if (input.reportOptIn !== undefined && input.reportOptIn !== null) {
    body['report_opt_in'] = input.reportOptIn;
  }
  if (
    input.isAmountConfidential !== undefined &&
    input.isAmountConfidential !== null
  ) {
    body['is_amount_confidential'] = input.isAmountConfidential;
  }
  if (
    input.isDescriptionConfidential !== undefined &&
    input.isDescriptionConfidential !== null
  ) {
    body['is_description_confidential'] = input.isDescriptionConfidential;
  }
  if (
    input.isCategoryConfidential !== undefined &&
    input.isCategoryConfidential !== null
  ) {
    body['is_category_confidential'] = input.isCategoryConfidential;
  }
  return body;
}

export function buildUpdateTransactionBody(input: {
  readonly amount: string;
  readonly description?: string | null;
  readonly takenAt?: Date | null;
  readonly walletId?: string | null;
  readonly categoryId?: string | null;
  readonly tagIds?: readonly string[] | null;
  readonly reportOptIn?: boolean | null;
  readonly isAmountConfidential?: boolean | null;
  readonly isDescriptionConfidential?: boolean | null;
  readonly isCategoryConfidential?: boolean | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    amount: toWireNumber(input.amount, 'amount'),
  };
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (input.takenAt !== undefined && input.takenAt !== null) {
    body['taken_at'] = input.takenAt.toISOString();
  }
  if (input.walletId !== undefined && input.walletId !== null) {
    body['origin_wallet_id'] = input.walletId;
  }
  if (input.categoryId !== undefined && input.categoryId !== null) {
    body['category_id'] = input.categoryId;
  }
  if (input.tagIds !== undefined && input.tagIds !== null) {
    body['tag_ids'] = [...input.tagIds];
  }
  if (input.reportOptIn !== undefined && input.reportOptIn !== null) {
    body['report_opt_in'] = input.reportOptIn;
  }
  if (
    input.isAmountConfidential !== undefined &&
    input.isAmountConfidential !== null
  ) {
    body['is_amount_confidential'] = input.isAmountConfidential;
  }
  if (
    input.isDescriptionConfidential !== undefined &&
    input.isDescriptionConfidential !== null
  ) {
    body['is_description_confidential'] = input.isDescriptionConfidential;
  }
  if (
    input.isCategoryConfidential !== undefined &&
    input.isCategoryConfidential !== null
  ) {
    body['is_category_confidential'] = input.isCategoryConfidential;
  }
  return body;
}

export function buildCreateTransferBody(input: {
  readonly originWalletId: string;
  readonly destinationWalletId: string;
  readonly amount: string;
  readonly takenAt: Date;
  readonly clientOriginTransactionId: string;
  readonly clientDestinationTransactionId: string;
  readonly description?: string | null;
  readonly destinationAmount?: string | null;
  readonly reportOptIn?: boolean | null;
  readonly tagIds?: readonly string[] | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    origin_wallet_id: input.originWalletId,
    destination_wallet_id: input.destinationWalletId,
    amount: toWireNumber(input.amount, 'amount'),
    taken_at: input.takenAt.toISOString(),
    client_origin_transaction_id: input.clientOriginTransactionId,
    client_destination_transaction_id: input.clientDestinationTransactionId,
  };
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (
    input.destinationAmount !== undefined &&
    input.destinationAmount !== null
  ) {
    body['destination_amount'] = toWireNumber(
      input.destinationAmount,
      'destination_amount'
    );
  }
  if (input.reportOptIn !== undefined && input.reportOptIn !== null) {
    body['report_opt_in'] = input.reportOptIn;
  }
  if (input.tagIds !== undefined && input.tagIds !== null) {
    body['tag_ids'] = [...input.tagIds];
  }
  return body;
}

export function buildUpdateTransferBody(input: {
  readonly originTransactionId: string;
  readonly destinationTransactionId: string;
  readonly originWalletId: string;
  readonly destinationWalletId: string;
  readonly amount: string;
  readonly takenAt: Date;
  readonly description?: string | null;
  readonly destinationAmount?: string | null;
  readonly reportOptIn?: boolean | null;
  readonly tagIds?: readonly string[] | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    origin_transaction_id: input.originTransactionId,
    destination_transaction_id: input.destinationTransactionId,
    origin_wallet_id: input.originWalletId,
    destination_wallet_id: input.destinationWalletId,
    amount: toWireNumber(input.amount, 'amount'),
    taken_at: input.takenAt.toISOString(),
  };
  if (input.description !== undefined && input.description !== null) {
    body['description'] = input.description;
  }
  if (
    input.destinationAmount !== undefined &&
    input.destinationAmount !== null
  ) {
    body['destination_amount'] = toWireNumber(
      input.destinationAmount,
      'destination_amount'
    );
  }
  if (input.reportOptIn !== undefined && input.reportOptIn !== null) {
    body['report_opt_in'] = input.reportOptIn;
  }
  if (input.tagIds !== undefined && input.tagIds !== null) {
    body['tag_ids'] = [...input.tagIds];
  }
  return body;
}

export function buildWalletBody(input: {
  readonly id?: string;
  readonly name: string;
  readonly type: string;
  readonly currency: string;
  readonly description?: string | null;
  readonly icon?: string | null;
  readonly imageSrc?: string | null;
  readonly limit?: string | null;
  readonly statementDate?: number | null;
  readonly paymentDate?: number | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name,
    description: input.description ?? null,
    type: input.type,
    currency: input.currency,
    icon: input.icon ?? null,
    image_src: input.imageSrc ?? null,
    limit:
      input.limit !== undefined && input.limit !== null
        ? toWireNumber(input.limit, 'limit')
        : null,
    statement_date: input.statementDate ?? null,
    payment_date: input.paymentDate ?? null,
  };
  if (input.id !== undefined) {
    body['id'] = input.id;
  }
  return body;
}

export function buildBudgetBody(input: {
  readonly name: string;
  readonly description: string | null;
  readonly amount: string;
  readonly currency?: string | null;
  readonly period: FinanceBudgetPeriod;
  readonly startDate: CalendarDate;
  readonly endDate: CalendarDate | null;
  readonly alertThreshold: number | null;
  readonly categoryId: string | null;
  readonly walletId: string | null;
}): Record<string, unknown> {
  const body: Record<string, unknown> = {
    name: input.name,
    description: input.description,
    amount: toWireNumber(input.amount, 'amount'),
    period: input.period,
    start_date: formatDateKey(input.startDate),
    end_date: input.endDate === null ? null : formatDateKey(input.endDate),
    alert_threshold: input.alertThreshold,
    category_id: input.categoryId,
    wallet_id: input.walletId,
  };
  if (input.currency !== undefined && input.currency !== null) {
    body['currency'] = input.currency;
  }
  return body;
}

export function buildCategoryBody(input: {
  readonly name: string;
  readonly isExpense: boolean;
  readonly icon: string | null;
  readonly color: string | null;
}): Record<string, unknown> {
  return {
    name: input.name,
    is_expense: input.isExpense,
    icon: input.icon,
    color: input.color,
  };
}

export function buildTagBody(input: {
  readonly name: string;
  readonly color: string;
  readonly description: string | null;
}): Record<string, unknown> {
  return {
    name: input.name,
    color: input.color,
    description: input.description,
  };
}
