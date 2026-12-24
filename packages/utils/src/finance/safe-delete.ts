import type { TypedSupabaseClient } from '@tuturuuu/supabase/types';

export type FinanceDeleteFailure = {
  code:
    | 'TRANSACTION_CATEGORY_IN_USE'
    | 'WALLET_HAS_TRANSACTIONS'
    | 'WALLET_HAS_TRANSFERS'
    | 'WALLET_HAS_INVOICES'
    | 'WALLET_HAS_DEBT_PAYMENTS'
    | 'WALLET_HAS_SEPAY_EVENTS'
    | 'WALLET_IN_USE'
    | 'CONTACT_IN_USE'
    | 'PAYMENT_HAS_INVOICE'
    | 'INVOICE_IN_USE'
    | 'DELETE_CHECK_FAILED'
    | 'DELETE_FAILED';
  message: string;
  status: 409 | 500 | 503;
};

type DeleteInput = {
  /** Client that performs the delete. */
  db: TypedSupabaseClient;
  /**
   * Service-role client for the checks. The database cascades past row level
   * security, so a check limited to what the caller can see is not enough.
   */
  sbAdmin: TypedSupabaseClient;
  wsId: string;
};

type DeleteError = { code?: string; message: string };

type Lookup = PromiseLike<{ data: unknown[] | null; error: unknown }>;

// The messages stay the same whatever was found, so they say nothing about
// records the caller cannot see.
const CATEGORY_IN_USE: FinanceDeleteFailure = {
  code: 'TRANSACTION_CATEGORY_IN_USE',
  message:
    "This category is still in use, so it can't be deleted. Move its transactions and budgets to another category first. A category used by an invoice can't be deleted. Some records may be in wallets you can't see.",
  status: 409,
};

const WALLET_HAS_TRANSACTIONS: FinanceDeleteFailure = {
  code: 'WALLET_HAS_TRANSACTIONS',
  message:
    'This wallet has transactions, so nothing was deleted. Open the wallet in Finance to delete it with its transactions.',
  status: 409,
};

const WALLET_HAS_TRANSFERS: FinanceDeleteFailure = {
  code: 'WALLET_HAS_TRANSFERS',
  message:
    "This wallet has transfers with another wallet, so it can't be deleted. Archive it instead.",
  status: 409,
};

const WALLET_HAS_INVOICES: FinanceDeleteFailure = {
  code: 'WALLET_HAS_INVOICES',
  message:
    "This wallet has invoices or invoice payments, so it can't be deleted. Archive it instead.",
  status: 409,
};

const WALLET_HAS_DEBT_PAYMENTS: FinanceDeleteFailure = {
  code: 'WALLET_HAS_DEBT_PAYMENTS',
  message:
    "This wallet has debt or loan payments, so it can't be deleted. Archive it instead.",
  status: 409,
};

const WALLET_HAS_SEPAY_EVENTS: FinanceDeleteFailure = {
  code: 'WALLET_HAS_SEPAY_EVENTS',
  message:
    "This wallet has SePay bank events, so it can't be deleted. Archive it instead.",
  status: 409,
};

// Debts and SePay need `manage_finance`, which deleting a wallet does not.
// Without it, one answer covers both, so it does not reveal which was found.
const WALLET_IN_USE: FinanceDeleteFailure = {
  code: 'WALLET_IN_USE',
  message:
    "This wallet is still in use, so it can't be deleted. Archive it instead.",
  status: 409,
};

// Members who delete contacts may not be allowed to see invoices, so neither
// the code nor the message mentions them.
const CONTACT_IN_USE: FinanceDeleteFailure = {
  code: 'CONTACT_IN_USE',
  message:
    "This contact is still in use, so it can't be deleted. Archive it instead.",
  status: 409,
};

const PAYMENT_SHARED_BY_INVOICES: FinanceDeleteFailure = {
  code: 'PAYMENT_HAS_INVOICE',
  message:
    "The payment of this invoice also belongs to another invoice, directly or through a transfer, so the invoice can't be deleted. Ask support to review both first.",
  status: 409,
};

const INVOICE_IN_USE: FinanceDeleteFailure = {
  code: 'INVOICE_IN_USE',
  message:
    "Another record, such as a locked fee, still needs this invoice, so it can't be deleted. Ask support to review it first.",
  status: 409,
};

const PAYMENT_HAS_INVOICE: FinanceDeleteFailure = {
  code: 'PAYMENT_HAS_INVOICE',
  message:
    "This transaction, or the other side of its transfer, belongs to an invoice, so it can't be deleted on its own. Open the invoice to change or delete it.",
  status: 409,
};

/** True when the database refused a delete with this fixed message. */
function isRefusal(error: DeleteError, message: string) {
  return error.code === '23503' && error.message === message;
}

function checkFailed(
  subject: 'category' | 'wallet' | 'contact' | 'payment' | 'invoice'
): FinanceDeleteFailure {
  return {
    code: 'DELETE_CHECK_FAILED',
    message: `Couldn't check whether this ${subject} can be deleted, so nothing was deleted. Try again later.`,
    status: 503,
  };
}

function deleteFailed(message: string): FinanceDeleteFailure {
  return { code: 'DELETE_FAILED', message, status: 500 };
}

/** True when any lookup finds a row. Throws unless every lookup succeeded. */
async function anyRow(lookups: Lookup[]): Promise<boolean> {
  const results = await Promise.all(lookups);
  for (const { data, error } of results) {
    if (error || !data) throw error ?? new Error('Lookup returned no result');
  }
  return results.some(({ data }) => (data?.length ?? 0) > 0);
}

/**
 * Deletes a transaction category that nothing uses. Returns null on success,
 * and also when the workspace has no such category.
 *
 * Transactions, invoices and budgets are the tables that cascade from
 * `transaction_categories`; add any new one here.
 */
export async function deleteUnusedTransactionCategory({
  categoryId,
  db,
  sbAdmin,
  wsId,
}: DeleteInput & { categoryId: string }): Promise<FinanceDeleteFailure | null> {
  try {
    const exists = await anyRow([
      sbAdmin
        .from('transaction_categories')
        .select('id')
        .eq('id', categoryId)
        .eq('ws_id', wsId)
        .limit(1),
    ]);
    if (!exists) return null;

    const inUse = await anyRow([
      sbAdmin
        .from('wallet_transactions')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
      sbAdmin
        .from('finance_invoices')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
      sbAdmin
        .from('finance_budgets')
        .select('id')
        .eq('category_id', categoryId)
        .limit(1),
    ]);
    if (inUse) return CATEGORY_IN_USE;
  } catch (error) {
    console.error('Failed to check transaction category usage', error);
    return checkFailed('category');
  }

  const { error } = await db
    .from('transaction_categories')
    .delete()
    .eq('id', categoryId)
    .eq('ws_id', wsId);
  if (!error) return null;

  console.error('Failed to delete transaction category', error);
  // A table that refuses the delete instead of cascading also uses it.
  return error.code === '23503'
    ? CATEGORY_IN_USE
    : deleteFailed('Error deleting transaction category');
}

const DEBT_LINK_PAGE = 100;

/**
 * True when a transaction of the wallet or category pays a debt or loan. Throws
 * when that cannot be read.
 */
export async function hasDebtPayments(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  column: 'category_id' | 'wallet_id',
  value: string
): Promise<boolean> {
  // The links and the transactions are in different schemas, which one query
  // cannot join.
  const links = (after?: string) => {
    const query = sbAdmin
      .schema('private')
      .from('workspace_debt_loan_transactions')
      .select('id, transaction_id, debt:workspace_debt_loans!inner(ws_id)')
      .eq('debt.ws_id', wsId);
    return (after ? query.gt('id', after) : query)
      .order('id')
      .limit(DEBT_LINK_PAGE);
  };

  let after: string | undefined;
  do {
    const { data, error } = await links(after);
    if (error || !data) throw error ?? new Error('Lookup returned no result');
    if (data.length === 0) return false;

    const found = await anyRow([
      sbAdmin
        .from('wallet_transactions')
        .select('id')
        .eq(column, value)
        .in(
          'id',
          data.map((link) => link.transaction_id)
        )
        .limit(1),
    ]);
    if (found) return true;
    after = data.length < DEBT_LINK_PAGE ? undefined : data.at(-1)?.id;
  } while (after);
  return false;
}

/**
 * Deletes a wallet with its ordinary transactions. Refuses when one of them is
 * a side of a transfer with another wallet, and when the wallet has an invoice
 * or the payment of one: the database would delete the other side, or the
 * invoice and its payment, even in another wallet. Refuses as well when the
 * wallet has a debt or loan payment, or a SePay event: a debt would show less
 * paid, and the record of the bank transfer would be lost. Only a caller with
 * `canManageFinance` learns which of these two it was. With `onlyEmpty`, a
 * wallet with any transaction stays. Returns null on success, and also when the
 * workspace has no such wallet.
 */
export async function deleteUnlinkedWallet({
  canManageFinance,
  db,
  onlyEmpty = false,
  sbAdmin,
  walletId,
  wsId,
}: DeleteInput & {
  canManageFinance: boolean;
  onlyEmpty?: boolean;
  walletId: string;
}): Promise<FinanceDeleteFailure | null> {
  const visible = (refusal: FinanceDeleteFailure) =>
    !canManageFinance &&
    (refusal === WALLET_HAS_DEBT_PAYMENTS ||
      refusal === WALLET_HAS_SEPAY_EVENTS)
      ? WALLET_IN_USE
      : refusal;
  const transfersWithOtherWallets = () =>
    sbAdmin
      .from('workspace_wallet_transfers')
      .select(
        'from_side:wallet_transactions!workspace_wallet_transfers_from_transaction_id_fkey!inner(wallet_id), to_side:wallet_transactions!workspace_wallet_transfers_to_transaction_id_fkey!inner(wallet_id)'
      );

  try {
    const exists = await anyRow([
      sbAdmin
        .schema('private')
        .from('workspace_wallets')
        .select('id')
        .eq('id', walletId)
        .eq('ws_id', wsId)
        .limit(1),
    ]);
    if (!exists) return null;

    const hasTransfers = await anyRow([
      transfersWithOtherWallets()
        .eq('from_side.wallet_id', walletId)
        .neq('to_side.wallet_id', walletId)
        .limit(1),
      transfersWithOtherWallets()
        .eq('to_side.wallet_id', walletId)
        .neq('from_side.wallet_id', walletId)
        .limit(1),
    ]);
    if (hasTransfers) return WALLET_HAS_TRANSFERS;

    // An invoice and its payment can name each other in either direction, and
    // moving a payment leaves its invoice in the old wallet.
    const hasInvoices = await anyRow([
      sbAdmin
        .from('finance_invoices')
        .select('id')
        .eq('wallet_id', walletId)
        .limit(1),
      sbAdmin
        .from('finance_invoices')
        .select(
          'payment:wallet_transactions!finance_invoices_transaction_id_fkey!inner(wallet_id)'
        )
        .eq('payment.wallet_id', walletId)
        .limit(1),
      sbAdmin
        .from('wallet_transactions')
        .select('id')
        .eq('wallet_id', walletId)
        .not('invoice_id', 'is', null)
        .limit(1),
    ]);
    if (hasInvoices) return WALLET_HAS_INVOICES;

    if (await hasDebtPayments(sbAdmin, wsId, 'wallet_id', walletId))
      return visible(WALLET_HAS_DEBT_PAYMENTS);

    const hasSepayEvents = await anyRow([
      sbAdmin
        .from('sepay_webhook_events')
        .select('id')
        .eq('wallet_id', walletId)
        .limit(1),
    ]);
    if (hasSepayEvents) return visible(WALLET_HAS_SEPAY_EVENTS);

    if (onlyEmpty) {
      const hasTransactions = await anyRow([
        sbAdmin
          .from('wallet_transactions')
          .select('id')
          .eq('wallet_id', walletId)
          .limit(1),
      ]);
      if (hasTransactions) return WALLET_HAS_TRANSACTIONS;
    }
  } catch (error) {
    console.error('Failed to check wallet links', error);
    return checkFailed('wallet');
  }

  const { error } = await db
    .schema('private')
    .from('workspace_wallets')
    .delete()
    .eq('id', walletId)
    .eq('ws_id', wsId);
  if (!error) return null;

  console.error('Failed to delete workspace wallet', error);
  const refusal = [
    WALLET_HAS_TRANSFERS,
    WALLET_HAS_INVOICES,
    WALLET_HAS_DEBT_PAYMENTS,
    WALLET_HAS_SEPAY_EVENTS,
  ].find(({ code }) => isRefusal(error, code));
  return refusal
    ? visible(refusal)
    : deleteFailed('Error deleting workspace wallets');
}

/**
 * Deletes a contact who has no invoices: the database would delete those too.
 * Returns null on success, and also when the workspace has no such contact.
 */
export async function deleteContactWithoutInvoices({
  actorId,
  contactId,
  sbAdmin,
  wsId,
}: Pick<DeleteInput, 'sbAdmin' | 'wsId'> & {
  actorId?: string;
  contactId: string;
}): Promise<FinanceDeleteFailure | null> {
  try {
    const exists = await anyRow([
      sbAdmin
        .from('workspace_users')
        .select('id')
        .eq('id', contactId)
        .eq('ws_id', wsId)
        .limit(1),
    ]);
    if (!exists) return null;

    const hasInvoices = await anyRow([
      sbAdmin
        .from('finance_invoices')
        .select('id')
        .eq('customer_id', contactId)
        .limit(1),
    ]);
    if (hasInvoices) return CONTACT_IN_USE;
  } catch (error) {
    console.error('Failed to check contact usage', error);
    return checkFailed('contact');
  }

  const { error } = await sbAdmin.rpc(
    'admin_delete_workspace_user_with_audit_actor',
    { p_actor_auth_uid: actorId, p_user_id: contactId, p_ws_id: wsId }
  );
  if (!error) return null;

  console.error('Failed to delete contact', error);
  return isRefusal(error, 'CONTACT_HAS_INVOICES')
    ? CONTACT_IN_USE
    : deleteFailed('Error deleting workspace user');
}

/**
 * These transactions and every one that a transfer connects to them. The
 * database deletes them together.
 */
async function withTransferSides(
  sbAdmin: TypedSupabaseClient,
  transactionIds: string[]
): Promise<string[]> {
  const found = new Set(transactionIds);
  let added = [...found];
  while (added.length > 0) {
    const links = () =>
      sbAdmin
        .from('workspace_wallet_transfers')
        .select('from_transaction_id, to_transaction_id');
    const results = await Promise.all([
      links().in('from_transaction_id', added),
      links().in('to_transaction_id', added),
    ]);
    added = [];
    for (const { data, error } of results) {
      if (error || !data) throw error ?? new Error('Lookup returned no result');
      for (const link of data) {
        for (const id of [link.from_transaction_id, link.to_transaction_id]) {
          if (found.has(id)) continue;
          found.add(id);
          added.push(id);
        }
      }
    }
  }
  return [...found];
}

/**
 * Returns a refusal when any of these payments, or the other side of its
 * transfer, belongs to an invoice, in either direction of the link. Check that
 * the caller may delete them first, and call this before removing anything that
 * goes with them, such as files.
 */
export async function checkPaymentInvoices(
  sbAdmin: TypedSupabaseClient,
  transactionIds: string[]
): Promise<FinanceDeleteFailure | null> {
  return checkInvoices(sbAdmin, transactionIds);
}

/**
 * For deleting an invoice together with its payments. Returns a refusal when one
 * of them, or the other side of its transfer, belongs to another invoice, which
 * would lose its payment.
 */
export async function checkOtherInvoices(
  sbAdmin: TypedSupabaseClient,
  invoiceId: string
): Promise<FinanceDeleteFailure | null> {
  const [invoice, payments] = await Promise.all([
    sbAdmin
      .from('finance_invoices')
      .select('transaction_id')
      .eq('id', invoiceId),
    sbAdmin
      .from('wallet_transactions')
      .select('id')
      .eq('invoice_id', invoiceId),
  ]);
  if (invoice.error || payments.error) {
    console.error(
      'Failed to read the payments of an invoice',
      invoice.error ?? payments.error
    );
    return checkFailed('invoice');
  }
  const paymentIds = [
    ...invoice.data.map(({ transaction_id }) => transaction_id),
    ...payments.data.map(({ id }) => id),
  ].filter((id) => id !== null);
  if (paymentIds.length === 0) return null;
  return checkInvoices(sbAdmin, [...new Set(paymentIds)], invoiceId);
}

async function checkInvoices(
  sbAdmin: TypedSupabaseClient,
  transactionIds: string[],
  ownInvoiceId?: string
): Promise<FinanceDeleteFailure | null> {
  try {
    const deletedIds = await withTransferSides(sbAdmin, transactionIds);
    const invoices = sbAdmin
      .from('finance_invoices')
      .select('id')
      .in('transaction_id', deletedIds);
    const payments = sbAdmin
      .from('wallet_transactions')
      .select('id')
      .in('id', deletedIds)
      .not('invoice_id', 'is', null);
    const hasInvoice = await anyRow(
      ownInvoiceId
        ? [
            invoices.neq('id', ownInvoiceId).limit(1),
            payments.neq('invoice_id', ownInvoiceId).limit(1),
          ]
        : [invoices.limit(1), payments.limit(1)]
    );
    if (!hasInvoice) return null;
    return ownInvoiceId ? PAYMENT_SHARED_BY_INVOICES : PAYMENT_HAS_INVOICE;
  } catch (error) {
    console.error('Failed to check payment invoices', error);
    return checkFailed(ownInvoiceId ? 'invoice' : 'payment');
  }
}

/**
 * The invoice a payment belongs to, so that a refusal can link to it. Call this
 * only for a caller who may view invoices. Returns null when it is not known.
 */
export async function findPaymentInvoiceId(
  sbAdmin: TypedSupabaseClient,
  wsId: string,
  transactionId: string
): Promise<string | null> {
  const invoices = () =>
    sbAdmin.from('finance_invoices').select('id').eq('ws_id', wsId);

  const { data: named } = await invoices()
    .eq('transaction_id', transactionId)
    .limit(1);
  if (named?.[0]) return named[0].id;

  const { data: payment } = await sbAdmin
    .from('wallet_transactions')
    .select('invoice_id')
    .eq('id', transactionId)
    .limit(1);
  const invoiceId = payment?.[0]?.invoice_id;
  if (!invoiceId) return null;

  const { data: owner } = await invoices().eq('id', invoiceId).limit(1);
  return owner?.[0]?.id ?? null;
}

/**
 * The answer for an invoice delete that the database did not carry out. A
 * foreign key (23503) or a guard on the payment (55000) refuses it when another
 * record still needs the invoice.
 */
export function invoiceDeleteFailure(error: DeleteError): FinanceDeleteFailure {
  if (isRefusal(error, 'PAYMENT_HAS_INVOICE')) {
    return PAYMENT_SHARED_BY_INVOICES;
  }
  return error.code === '23503' || error.code === '55000'
    ? INVOICE_IN_USE
    : deleteFailed('Error deleting invoice');
}

/** The answer for a payment delete that the database did not carry out. */
export function paymentDeleteFailure(error: DeleteError): FinanceDeleteFailure {
  return isRefusal(error, 'PAYMENT_HAS_INVOICE')
    ? PAYMENT_HAS_INVOICE
    : deleteFailed('Error deleting transaction');
}
