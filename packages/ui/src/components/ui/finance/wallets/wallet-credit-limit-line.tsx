'use client';

import { CreditCard } from '@tuturuuu/icons';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import { formatCurrency } from '@tuturuuu/utils/format';
import { useTranslations } from 'next-intl';
import { Tooltip, TooltipContent, TooltipTrigger } from '../../tooltip';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';

/**
 * Per-user preference (user_configs) that shows the credit limit under each
 * credit wallet's name in the wallets list. Off when unset.
 */
export const FINANCE_SHOW_WALLET_CREDIT_LIMIT_CONFIG_ID =
  'FINANCE_SHOW_WALLET_CREDIT_LIMIT';

export function walletCreditLimit(wallet: Pick<Wallet, 'limit' | 'type'>) {
  const limit = Number(wallet.limit);
  return wallet.type === 'CREDIT' && Number.isFinite(limit) && limit > 0
    ? limit
    : null;
}

/**
 * A credit card icon and the wallet's credit limit, masked while finance
 * numbers are hidden. Renders nothing for wallets without a credit limit.
 */
export function WalletCreditLimitLine({
  currency,
  wallet,
}: {
  currency: string;
  wallet: Pick<Wallet, 'limit' | 'type'>;
}) {
  const t = useTranslations('wallet-data-table');
  const { isConfidential } = useFinanceConfidentialVisibility();
  const limit = walletCreditLimit(wallet);
  if (limit === null) return null;

  const label = t('credit_limit');
  const amount = isConfidential
    ? FINANCE_HIDDEN_AMOUNT
    : formatCurrency(limit, currency, undefined, { signDisplay: 'never' });

  return (
    <Tooltip>
      <TooltipTrigger asChild>
        <span
          data-wallet-credit-limit
          className="flex w-fit items-center gap-1 text-muted-foreground text-xs"
        >
          <CreditCard className="h-3 w-3" role="img" aria-label={label} />
          <span>{amount}</span>
        </span>
      </TooltipTrigger>
      <TooltipContent>{label}</TooltipContent>
    </Tooltip>
  );
}
