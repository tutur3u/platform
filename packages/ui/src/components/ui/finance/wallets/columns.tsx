'use client';

import {
  BookOpen,
  Check,
  CreditCard,
  Scale,
  TrendingDown,
  TrendingUp,
  TriangleAlert,
  Wallet as WalletIcon,
  X,
} from '@tuturuuu/icons';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import { Badge } from '@tuturuuu/ui/badge';
import type {
  ColumnDef,
  ColumnGeneratorOptions,
} from '@tuturuuu/ui/custom/tables/data-table';
import { DataTableColumnHeader } from '@tuturuuu/ui/custom/tables/data-table-column-header';
import { WalletRowActions } from '@tuturuuu/ui/finance/wallets/row-actions';
import type { ExchangeRate } from '@tuturuuu/utils/exchange-rates';
import { convertCurrency } from '@tuturuuu/utils/exchange-rates';
import { cn, formatCurrency } from '@tuturuuu/utils/format';
import moment from 'moment';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import type { FocusEvent, ReactNode } from 'react';
import { useState } from 'react';
import { HiddenWalletBalance } from '../shared/hidden-wallet-balance';
import type { FinanceBalanceMode } from '../shared/use-finance-balance-mode';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';
import {
  getWalletBalanceTone,
  resolveWalletBalanceForMode,
} from '../shared/wallet-balance-mode';
import { isWalletArchived } from './wallet-archive';
import { WalletCreditLimitLine } from './wallet-credit-limit-line';
import { WalletIconDisplay } from './wallet-icon-display';

interface WalletExtraData {
  balanceMode?: FinanceBalanceMode;
  canUpdateWallets?: boolean;
  canDeleteWallets?: boolean;
  currency?: string;
  exchangeRates?: ExchangeRate[];
  isPersonalWorkspace?: boolean;
  /** Shows the credit limit under each credit wallet's name. */
  showCreditLimit?: boolean;
}

type AmountBadgeTone = ReturnType<typeof getWalletBalanceTone> | 'varied';

function getAmountBadgeClassName(tone: AmountBadgeTone) {
  if (tone === 'varied') {
    return 'border-dynamic-orange/40 bg-dynamic-orange/10 font-semibold text-dynamic-orange';
  }

  if (tone === 'positive') {
    return 'border-dynamic-green/30 bg-dynamic-green/10 font-semibold text-dynamic-green';
  }

  if (tone === 'negative') {
    return 'border-dynamic-red/30 bg-dynamic-red/10 font-semibold text-dynamic-red';
  }

  return 'font-semibold text-muted-foreground';
}

function getContextAmountBadgeClassName(tone: 'ledger' | 'variance') {
  if (tone === 'ledger') {
    return 'border-dynamic-blue/30 bg-dynamic-blue/10 font-semibold text-dynamic-blue';
  }

  return 'border-dynamic-purple/30 bg-dynamic-purple/10 font-semibold text-dynamic-purple';
}

function AmountBadge({
  children,
  icon,
  label,
  tone,
}: {
  children: ReactNode;
  icon?: ReactNode;
  label?: string;
  tone: AmountBadgeTone;
}) {
  return (
    <Badge
      variant="outline"
      data-wallet-balance-badge={tone}
      className={cn(
        'flex w-fit items-center gap-1 whitespace-nowrap',
        getAmountBadgeClassName(tone)
      )}
    >
      {icon}
      {label && <span className="font-medium opacity-75">{label}</span>}
      <span>{children}</span>
    </Badge>
  );
}

function ContextAmountBadge({
  children,
  icon,
  label,
  tone,
}: {
  children: ReactNode;
  icon?: ReactNode;
  label: string;
  tone: 'ledger' | 'variance';
}) {
  return (
    <Badge
      variant="outline"
      data-wallet-balance-context-badge={tone}
      className={cn(
        'flex w-fit items-center gap-1 whitespace-nowrap',
        getContextAmountBadgeClassName(tone)
      )}
    >
      {icon}
      <span className="font-medium opacity-75">{label}</span>
      <span>{children}</span>
    </Badge>
  );
}

function WalletBalanceCell({
  balanceMode,
  wallet,
  walletCurrency,
  workspaceCurrency,
  exchangeRates,
}: {
  balanceMode: FinanceBalanceMode;
  wallet: Wallet;
  walletCurrency: string;
  workspaceCurrency: string;
  exchangeRates?: ExchangeRate[];
}) {
  const t = useTranslations('wallet-checkpoints');
  const [isAuditContextOpen, setIsAuditContextOpen] = useState(false);
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();
  const {
    auditStatus,
    auditVariance,
    contextBalance,
    displayBalance,
    hasAuditedBalance,
    isAuditedMode,
    isBalanceHidden,
  } = resolveWalletBalanceForMode(wallet, balanceMode);
  const contextLabel = isAuditedMode ? t('ledger') : t('audited');
  const showAuditContext =
    hasAuditedBalance &&
    auditStatus &&
    auditStatus !== 'clean' &&
    auditStatus !== 'no_checkpoint' &&
    auditVariance !== null &&
    auditVariance !== 0;

  const formattedBalance = formatCurrency(
    displayBalance,
    walletCurrency,
    undefined,
    {
      signDisplay: 'auto',
    }
  );

  let convertedText: string | null = null;
  if (
    walletCurrency !== workspaceCurrency &&
    exchangeRates &&
    exchangeRates.length > 0 &&
    displayBalance !== 0
  ) {
    const converted = convertCurrency(
      displayBalance,
      walletCurrency,
      workspaceCurrency,
      exchangeRates
    );
    if (converted !== null) {
      convertedText = formatCurrency(
        Math.abs(converted),
        workspaceCurrency,
        undefined,
        { signDisplay: 'never', maximumFractionDigits: 0 }
      );
    }
  }

  if (isBalanceHidden) return <HiddenWalletBalance />;

  if (areNumbersHidden) {
    return (
      <Badge variant="outline" className="font-semibold text-muted-foreground">
        {FINANCE_HIDDEN_AMOUNT}
      </Badge>
    );
  }

  const balanceTone = showAuditContext
    ? 'varied'
    : getWalletBalanceTone(displayBalance);

  function handleAuditContextBlur(event: FocusEvent<HTMLDivElement>) {
    const nextTarget = event.relatedTarget as Node | null;
    if (!nextTarget || !event.currentTarget.contains(nextTarget)) {
      setIsAuditContextOpen(false);
    }
  }

  return (
    <div className="flex flex-col gap-0.5">
      <div className="flex flex-wrap items-center gap-1.5">
        <div
          data-wallet-balance-trigger
          className="relative w-fit rounded-md outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-2"
          onBlur={handleAuditContextBlur}
          onFocus={() => setIsAuditContextOpen(true)}
          onMouseEnter={() => setIsAuditContextOpen(true)}
          onMouseLeave={() => setIsAuditContextOpen(false)}
          tabIndex={showAuditContext ? 0 : undefined}
        >
          <AmountBadge
            tone={balanceTone}
            icon={
              balanceTone === 'positive' ? (
                <TrendingUp className="h-3 w-3" />
              ) : balanceTone === 'negative' ? (
                <TrendingDown className="h-3 w-3" />
              ) : balanceTone === 'varied' ? (
                <TriangleAlert className="h-3 w-3" />
              ) : undefined
            }
          >
            {formattedBalance}
          </AmountBadge>
          {showAuditContext &&
            isAuditContextOpen &&
            typeof contextBalance === 'number' && (
              <div className="absolute top-full left-0 z-20 mt-1 flex min-w-max flex-wrap items-center gap-1.5 rounded-md border bg-popover p-1.5 shadow-md">
                <ContextAmountBadge
                  tone="ledger"
                  icon={<BookOpen className="h-3 w-3" />}
                  label={contextLabel}
                >
                  {formatCurrency(contextBalance, walletCurrency, undefined, {
                    signDisplay: 'auto',
                  })}
                </ContextAmountBadge>
                <ContextAmountBadge
                  tone="variance"
                  icon={<Scale className="h-3 w-3" />}
                  label={t('variance')}
                >
                  {formatCurrency(
                    auditVariance ?? 0,
                    walletCurrency,
                    undefined,
                    {
                      signDisplay: 'always',
                    }
                  )}
                </ContextAmountBadge>
              </div>
            )}
        </div>
      </div>
      {convertedText && (
        <span className="text-muted-foreground text-xs">
          {'\u2248'} {convertedText}
        </span>
      )}
      {isAuditedMode && auditStatus === 'no_checkpoint' && (
        <span className="text-muted-foreground text-xs">
          {t('no_checkpoint_short')}
        </span>
      )}
    </div>
  );
}

export const walletColumns = ({
  t,
  namespace,
  extraData,
}: ColumnGeneratorOptions<Wallet> & {
  extraData?: WalletExtraData;
}): ColumnDef<Wallet>[] => {
  const workspaceCurrency = extraData?.currency || 'USD';
  const balanceMode = extraData?.balanceMode ?? 'ledger';

  return [
    // {
    //   id: 'select',
    //   header: ({ table }) => (
    //     <Checkbox
    //       checked={table.getIsAllPageRowsSelected()}
    //       onCheckedChange={(value) => table.toggleAllPageRowsSelected(!!value)}
    //       aria-label="Select all"
    //       className="translate-y-[2px]"
    //     />
    //   ),
    //   cell: ({ row }) => (
    //     <Checkbox
    //       checked={row.getIsSelected()}
    //       onCheckedChange={(value) => row.toggleSelected(!!value)}
    //       aria-label="Select row"
    //       className="translate-y-[2px]"
    //     />
    //   ),
    //   enableSorting: false,
    //   enableHiding: false,
    // },
    {
      accessorKey: 'id',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.id`)}
        />
      ),
      cell: ({ row }) => (
        <div className="line-clamp-1">{row.getValue('id')}</div>
      ),
    },
    {
      accessorKey: 'name',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.name`)}
        />
      ),
      cell: ({ row }) => (
        <div className="flex items-center gap-2">
          <WalletIconDisplay
            icon={row.original.icon}
            imageSrc={row.original.image_src}
            size="sm"
          />
          <div className="flex min-w-0 flex-col gap-0.5">
            <div className="flex flex-wrap items-center gap-1.5">
              <Link
                href={row.original.href || '#'}
                onClick={(e) => e.stopPropagation()}
                className="font-semibold hover:underline"
              >
                {row.getValue('name') || '-'}
              </Link>
              {isWalletArchived(row.original) && (
                <Badge variant="secondary">{t('ws-wallets.archived')}</Badge>
              )}
            </div>
            {extraData?.showCreditLimit && (
              <WalletCreditLimitLine
                currency={row.original.currency || workspaceCurrency}
                wallet={row.original}
              />
            )}
          </div>
        </div>
      ),
    },
    {
      accessorKey: 'description',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.description`)}
        />
      ),
      cell: ({ row }) => <div>{row.getValue('description') || '-'}</div>,
    },
    {
      id: 'balance',
      // A hidden balance has no place in the order, so it sorts last.
      accessorFn: (wallet) =>
        wallet.is_balance_hidden
          ? undefined
          : resolveWalletBalanceForMode(wallet, balanceMode).displayBalance,
      sortUndefined: 'last',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.balance`)}
        />
      ),
      cell: ({ row }) => {
        const walletCurrency = row.original.currency || workspaceCurrency;
        return (
          <WalletBalanceCell
            balanceMode={balanceMode}
            wallet={row.original}
            walletCurrency={walletCurrency}
            workspaceCurrency={workspaceCurrency}
            exchangeRates={extraData?.exchangeRates}
          />
        );
      },
    },
    {
      accessorKey: 'type',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.type`)}
        />
      ),
      cell: ({ row }) => {
        const type = row.getValue('type') as string;
        if (!type) return <div>-</div>;
        const isCredit = type === 'CREDIT';
        return (
          <Badge
            variant="outline"
            className={cn(
              'flex w-fit items-center gap-1',
              isCredit
                ? 'border-dynamic-purple/30 bg-dynamic-purple/10 text-dynamic-purple'
                : 'border-dynamic-blue/30 bg-dynamic-blue/10 text-dynamic-blue'
            )}
          >
            {isCredit ? (
              <CreditCard className="h-3 w-3" />
            ) : (
              <WalletIcon className="h-3 w-3" />
            )}
            {t(`${namespace}.${type.toLowerCase()}`)}
          </Badge>
        );
      },
    },
    {
      accessorKey: 'currency',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.currency`)}
        />
      ),
      cell: ({ row }) => <div>{row.getValue('currency') || '-'}</div>,
    },
    {
      accessorKey: 'report_opt_in',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.report_opt_in`)}
        />
      ),
      cell: ({ row }) => (
        <div>{row.getValue('report_opt_in') ? <Check /> : <X />}</div>
      ),
    },
    {
      accessorKey: 'created_at',
      header: ({ column }) => (
        <DataTableColumnHeader
          t={t}
          column={column}
          title={t(`${namespace}.created_at`)}
        />
      ),
      cell: ({ row }) => (
        <div>
          {row.getValue('created_at')
            ? moment(row.getValue('created_at')).format('DD/MM/YYYY, HH:mm:ss')
            : '-'}
        </div>
      ),
    },
    {
      id: 'actions',
      cell: ({ row }) => (
        <WalletRowActions
          row={row}
          href={row.original.href}
          canUpdateWallets={extraData?.canUpdateWallets}
          canDeleteWallets={extraData?.canDeleteWallets}
          isPersonalWorkspace={extraData?.isPersonalWorkspace}
        />
      ),
    },
  ];
};
