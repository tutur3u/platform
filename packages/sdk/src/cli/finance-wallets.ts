import type { FlagValue } from './args';
import {
  canPromptDevboxSetup,
  confirmDevboxSetupQuestion,
} from './devbox-setup-checkout';
import type { FinanceCommandInput } from './finance';
import {
  formatFinanceAmount,
  formatWalletBalance,
  isBalanceHidden,
} from './finance-balance-format';
import { paginateFinanceArray } from './finance-pagination';
import { getFinancePositionalName, getWalletPayload } from './finance-payloads';
import { getRequiredFinanceId } from './finance-resources';
import { render } from './render';

/** Server refusal code when the wallet is the workspace default wallet. */
export const DEFAULT_WALLET_ARCHIVE_CODE = 'DEFAULT_WALLET_ARCHIVE';

export type WalletArchiveFilter = 'active' | 'all' | 'archived';

interface WalletArchiveDeps {
  confirm?: (question: string) => Promise<boolean>;
  canPrompt?: () => boolean;
}

// The parser reads the word after a flag as its value, so a stray word such as
// `--archived-only list` is refused instead of quietly reading as off.
function isOn(value: FlagValue | undefined, name: string) {
  if (value === undefined || value === false || value === 'false') return false;
  if (value === true || value === 'true') return true;
  throw new Error(`--${name} does not take a value.`);
}

function asRecord(value: unknown): Record<string, unknown> {
  return value && typeof value === 'object'
    ? (value as Record<string, unknown>)
    : {};
}

function asString(value: unknown) {
  return typeof value === 'string' ? value : undefined;
}

function asNumber(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value)
    ? value
    : undefined;
}

export function isArchivedWallet(wallet: unknown) {
  const archivedAt = asRecord(wallet).archived_at;
  return typeof archivedAt === 'string' && archivedAt !== '';
}

/**
 * `--archived-only` lists archived wallets, `--include-archived` lists every
 * wallet, and the default lists active wallets.
 */
export function getWalletArchiveFilter(
  flags: Record<string, FlagValue>
): WalletArchiveFilter {
  const archivedOnly = isOn(flags['archived-only'], 'archived-only');
  const includeArchived = isOn(flags['include-archived'], 'include-archived');
  if (archivedOnly && includeArchived) {
    throw new Error('Use either --archived-only or --include-archived.');
  }
  if (archivedOnly) return 'archived';
  if (includeArchived) return 'all';
  return 'active';
}

export function filterWalletsByArchive(
  wallets: unknown[],
  filter: WalletArchiveFilter
) {
  if (filter === 'all') return wallets;
  const archived = filter === 'archived';
  return wallets.filter((wallet) => isArchivedWallet(wallet) === archived);
}

/** The wallet as returned, plus an `archived` flag for scripts. */
export function withArchivedFlag(wallet: unknown) {
  return { ...asRecord(wallet), archived: isArchivedWallet(wallet) };
}

/** Table row for a wallet, with an Archived column holding the archive time. */
export function getWalletTableRow(wallet: unknown) {
  const row = asRecord(wallet);
  return {
    Name: asString(row.name) ?? 'Untitled wallet',
    Id: asString(row.id) ?? '',
    Type: asString(row.type) ?? '',
    Balance: formatWalletBalance(row),
    Currency: asString(row.currency) ?? '',
    Archived: asString(row.archived_at) ?? '',
  };
}

function getWalletBalanceView(wallet: unknown) {
  const record = asRecord(wallet);
  return {
    id: asString(record.id),
    name: asString(record.name),
    balance: isBalanceHidden(record) ? null : (asNumber(record.balance) ?? 0),
    currency: asString(record.currency),
    ...(isBalanceHidden(record) ? { is_balance_hidden: true } : {}),
  };
}

// Archived wallets stay in balance totals: an empty one adds nothing, and one
// that still holds money is still the workspace's money. A wallet with a hidden
// balance is left out, and the summary says how many are.
function getWalletBalanceSummary(wallets: unknown[]) {
  const balanceRows = wallets.map(getWalletBalanceView);
  const hiddenCount = balanceRows.filter(isBalanceHidden).length;
  const totalsByCurrency = new Map<string, number>();

  for (const wallet of balanceRows) {
    if (wallet.balance === null) continue;
    const currency = wallet.currency || 'UNKNOWN';
    totalsByCurrency.set(
      currency,
      (totalsByCurrency.get(currency) ?? 0) + wallet.balance
    );
  }

  return {
    wallets: balanceRows,
    totals: [...totalsByCurrency.entries()]
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([currency, balance]) => ({ currency, balance })),
    ...(hiddenCount > 0 ? { hidden_balance_count: hiddenCount } : {}),
  };
}

function readBalance(value: unknown) {
  if (typeof value === 'string' && value.trim() !== '') {
    return asNumber(Number(value));
  }
  return asNumber(value);
}

/** Warning for archiving a wallet whose balance is not known to be zero. */
export function getArchiveBalanceWarning(wallet: unknown) {
  const record = asRecord(wallet);
  const name = asString(record.name) || 'This wallet';
  if (isBalanceHidden(record)) {
    return `The balance of ${name} is hidden from you, so it may still hold money. Archived wallets keep their history and still count toward balance totals, but are no longer offered for new transactions.`;
  }
  const balance = readBalance(record.balance);
  if (balance === 0) return null;
  if (balance === undefined) {
    return `The balance of ${name} could not be read. Archived wallets keep their history and still count toward balance totals, but are no longer offered for new transactions.`;
  }
  const currency = asString(record.currency);
  return `${name} still has a balance of ${formatFinanceAmount(balance)}${
    currency ? ` ${currency}` : ''
  }. Archived wallets keep their history and still count toward balance totals, but are no longer offered for new transactions.`;
}

function renderWallet(wallet: unknown, json: boolean) {
  render(json ? withArchivedFlag(wallet) : getWalletTableRow(wallet), {
    financeResource: json ? 'wallets' : 'wallet-rows',
    group: 'finance',
    json,
  });
}

async function setWalletArchived(
  input: FinanceCommandInput,
  walletId: string,
  archived: boolean,
  deps: WalletArchiveDeps
) {
  const { client, flags, json, workspaceId } = input;
  const confirmed = isOn(flags.yes, 'yes');
  const wallet = await client.finance.getWallet(workspaceId, walletId);

  // Archiving again would replace the original archive time.
  if (isArchivedWallet(wallet) === archived) {
    renderWallet(wallet, json);
    return;
  }

  if (archived) {
    const warning = getArchiveBalanceWarning(wallet);
    if (warning && !confirmed) {
      const canPrompt =
        deps.canPrompt ??
        (() => canPromptDevboxSetup({ env: process.env, json }));
      if (!canPrompt()) {
        throw new Error(`${warning} Re-run with --yes to archive it.`);
      }
      const confirm = deps.confirm ?? confirmDevboxSetupQuestion;
      if (!(await confirm(`${warning} Archive it?`))) {
        throw new Error('Archive cancelled.');
      }
    }
  }

  try {
    await client.finance.updateWallet(workspaceId, walletId, { archived });
  } catch (error) {
    if (asRecord(error).code === DEFAULT_WALLET_ARCHIVE_CODE) {
      throw new Error(
        'This is the workspace default wallet for new transactions. Choose another default wallet before archiving it.'
      );
    }
    throw error;
  }

  renderWallet(await client.finance.getWallet(workspaceId, walletId), json);
}

export async function handleWallets(
  input: FinanceCommandInput,
  action: string,
  deps: WalletArchiveDeps = {}
) {
  const { client, flags, json, positionals, workspaceId } = input;
  const id = positionals[3];

  if (action === 'list') {
    const filter = getWalletArchiveFilter(flags);
    const page = paginateFinanceArray(
      filterWalletsByArchive(
        await client.finance.listWallets(workspaceId),
        filter
      ),
      flags
    );
    render(
      {
        ...page,
        data: page.data.map((wallet): Record<string, unknown> =>
          json ? withArchivedFlag(wallet) : getWalletTableRow(wallet)
        ),
      },
      {
        financeResource: json ? 'wallets' : 'wallet-rows',
        group: 'finance',
        json,
      }
    );
    return;
  }
  if (action === 'balance') {
    if (flags.all === true) {
      render(
        getWalletBalanceSummary(await client.finance.listWallets(workspaceId)),
        { financeResource: 'wallet-balances', group: 'finance', json }
      );
      return;
    }

    render(
      getWalletBalanceView(
        await client.finance.getWallet(
          workspaceId,
          getRequiredFinanceId(action, 'wallets', id)
        )
      ),
      { financeResource: 'wallet-balances', group: 'finance', json }
    );
    return;
  }
  if (action === 'get') {
    renderWallet(
      await client.finance.getWallet(
        workspaceId,
        getRequiredFinanceId(action, 'wallets', id)
      ),
      json
    );
    return;
  }
  if (action === 'archive' || action === 'unarchive') {
    await setWalletArchived(
      input,
      getRequiredFinanceId(action, 'wallets', id),
      action === 'archive',
      deps
    );
    return;
  }
  if (action === 'create') {
    render(
      await client.finance.createWallet(
        workspaceId,
        getWalletPayload(flags, getFinancePositionalName(positionals))
      ),
      { financeResource: 'wallets', group: 'finance', json }
    );
    return;
  }
  if (action === 'update') {
    render(
      await client.finance.updateWallet(
        workspaceId,
        getRequiredFinanceId(action, 'wallets', id),
        getWalletPayload(flags)
      ),
      { financeResource: 'wallets', group: 'finance', json }
    );
    return;
  }
  if (action === 'delete') {
    render(
      await client.finance.deleteWallet(
        workspaceId,
        getRequiredFinanceId(action, 'wallets', id)
      ),
      { financeResource: 'wallets', group: 'finance', json }
    );
    return;
  }
  throw new Error(`Unknown finance wallets action: ${action}`);
}
