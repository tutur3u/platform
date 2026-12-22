'use client';

import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  ArrowDownCircle,
  ArrowUpCircle,
  Calendar,
  Check,
  Coins,
  CreditCard,
  DollarSign,
  FileText,
  FolderOpen,
  Loader2,
  Lock,
  Tag,
  Trash,
  TrendingDown,
  TrendingUp,
  Wallet as WalletIcon,
  X,
} from '@tuturuuu/icons';
import {
  createTransaction,
  deleteTransaction,
  listTransactionCategories,
  listTransactionTagLinks,
  listTransactionTags,
  listWallets,
  updateTransaction,
} from '@tuturuuu/internal-api/finance';
import type { Transaction } from '@tuturuuu/types/primitives/Transaction';
import type { TransactionCategory } from '@tuturuuu/types/primitives/TransactionCategory';
import type { Wallet } from '@tuturuuu/types/primitives/Wallet';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@tuturuuu/ui/alert-dialog';
import { Badge } from '@tuturuuu/ui/badge';
import { Button } from '@tuturuuu/ui/button';
import { CurrencyInput } from '@tuturuuu/ui/currency-input';
import { Combobox } from '@tuturuuu/ui/custom/combobox';
import {
  getIconComponentByKey,
  type PlatformIconKey,
} from '@tuturuuu/ui/custom/icon-picker';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogTitle,
} from '@tuturuuu/ui/dialog';
import { Label } from '@tuturuuu/ui/label';
import { OptionalTimePicker } from '@tuturuuu/ui/optional-time-picker';
import { Separator } from '@tuturuuu/ui/separator';
import { toast } from '@tuturuuu/ui/sonner';
import { Switch } from '@tuturuuu/ui/switch';
import { Textarea } from '@tuturuuu/ui/textarea';
import { getCurrencyLocale } from '@tuturuuu/utils/currencies';
import { cn } from '@tuturuuu/utils/format';
import { computeAccessibleLabelStyles } from '@tuturuuu/utils/label-colors';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { useLocale, useTranslations } from 'next-intl';
import type * as React from 'react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  FINANCE_HIDDEN_AMOUNT,
  useFinanceConfidentialVisibility,
} from '../shared/use-finance-confidential-visibility';
import { selectableWallets } from '../wallets/wallet-archive';
import { getWalletImagePath } from '../wallets/wallet-images';
import { ConfidentialToggle } from './confidential-field';
import { getDeleteWarningKey } from './delete-warning';
import { invalidateTransactionMutationQueries } from './query-invalidation';
import { useTransactionDeleteErrorToast } from './use-transaction-delete-error-toast';

// Helper to get category icon - extracted to avoid lint warnings about JSX in iterables
function getCategoryIcon(
  category: TransactionCategory,
  iconGetter: typeof getIconComponentByKey
): React.ReactNode {
  const IconComponent = category.icon
    ? iconGetter(category.icon as PlatformIconKey)
    : null;

  if (IconComponent) {
    return <IconComponent className="h-4 w-4" />;
  }
  if (category.is_expense === false) {
    return <ArrowUpCircle className="h-4 w-4" />;
  }
  return <ArrowDownCircle className="h-4 w-4" />;
}

// Helper to get wallet icon - supports custom images, lucide icons, and type-based fallbacks
function getWalletIcon(
  wallet: Wallet,
  iconGetter: typeof getIconComponentByKey
): React.ReactNode {
  // Priority 1: Custom image (bank/mobile logos)
  if (wallet.image_src) {
    return (
      <Image
        src={getWalletImagePath(wallet.image_src)}
        alt=""
        className="h-4 w-4 rounded-sm object-contain"
        height={16}
        width={16}
      />
    );
  }
  // Priority 2: Custom lucide icon
  if (wallet.icon) {
    const IconComponent = iconGetter(wallet.icon as PlatformIconKey);
    if (IconComponent) {
      return <IconComponent className="h-4 w-4" />;
    }
  }
  // Priority 3: Fallback based on wallet type
  return wallet.type === 'CREDIT' ? (
    <CreditCard className="h-4 w-4" />
  ) : (
    <WalletIcon className="h-4 w-4" />
  );
}

interface TransactionEditDialogProps {
  transaction: Transaction & {
    workspace_users?: {
      full_name: string;
      email: string;
      avatar_url: string | null;
    } | null;
  };
  wsId: string;
  currency?: string;
  isOpen: boolean;
  onClose: () => void;
  onUpdate?: () => void;
  canUpdateTransactions?: boolean;
  canDeleteTransactions?: boolean;
  canUpdateConfidentialTransactions?: boolean;
  canDeleteConfidentialTransactions?: boolean;
  canViewConfidentialAmount?: boolean;
  canViewConfidentialDescription?: boolean;
  canViewConfidentialCategory?: boolean;
  timezone?: string | null;
}

export function TransactionEditDialog({
  transaction,
  wsId,
  currency = 'USD',
  isOpen,
  onClose,
  onUpdate,
  canUpdateTransactions,
  canDeleteTransactions,
  canUpdateConfidentialTransactions,
  canDeleteConfidentialTransactions,
  canViewConfidentialAmount,
  canViewConfidentialDescription,
  canViewConfidentialCategory,
  timezone,
}: TransactionEditDialogProps) {
  const t = useTranslations();
  const showDeleteError = useTransactionDeleteErrorToast(wsId);
  const sourceT = useTranslations('inventory-finance-reconciliation');
  const locale = useLocale();
  const router = useRouter();
  const queryClient = useQueryClient();
  const { isConfidential: areNumbersHidden } =
    useFinanceConfidentialVisibility();

  // Check if transaction has confidential fields that user cannot view
  const hasConfidentialAmount =
    (transaction as any)?.is_amount_confidential && !canViewConfidentialAmount;
  const hasConfidentialDescription =
    (transaction as any)?.is_description_confidential &&
    !canViewConfidentialDescription;
  const hasConfidentialCategory =
    (transaction as any)?.is_category_confidential &&
    !canViewConfidentialCategory;
  const hasAnyConfidentialField =
    hasConfidentialAmount ||
    hasConfidentialDescription ||
    hasConfidentialCategory;

  // Check if transaction has any confidential flags set (regardless of user permissions)
  const isConfidentialTransaction =
    (transaction as any)?.is_amount_confidential ||
    (transaction as any)?.is_description_confidential ||
    (transaction as any)?.is_category_confidential;

  // Disable all fields if user lacks permission to view/update confidential transaction
  const isDisabled =
    hasAnyConfidentialField && !canUpdateConfidentialTransactions;
  const isProviderLinked = Boolean(transaction.source);

  // Check if user can delete this specific transaction
  const canDeleteThisTransaction =
    canDeleteTransactions &&
    (!isConfidentialTransaction || canDeleteConfidentialTransactions);

  // Form state
  const initialAmount = transaction?.amount ? Math.abs(transaction.amount) : 0;
  const [description, setDescription] = useState(
    transaction?.description || ''
  );
  const [amount, setAmount] = useState(initialAmount);
  const [walletId, setWalletId] = useState(transaction?.wallet_id || '');
  const [categoryId, setCategoryId] = useState(transaction?.category_id || '');
  const [takenAt, setTakenAt] = useState<Date | undefined>(
    transaction?.taken_at ? new Date(transaction.taken_at) : new Date()
  );
  const [includeTakenAtTime, setIncludeTakenAtTime] = useState(
    !!transaction?.taken_at
  );
  const [reportOptIn, setReportOptIn] = useState(
    transaction?.report_opt_in ?? true
  );
  const [selectedTagIds, setSelectedTagIds] = useState<string[]>([]);
  const [isAmountConfidential, setIsAmountConfidential] = useState(
    (transaction as any)?.is_amount_confidential ?? false
  );
  const [isDescriptionConfidential, setIsDescriptionConfidential] = useState(
    (transaction as any)?.is_description_confidential ?? false
  );
  const [isCategoryConfidential, setIsCategoryConfidential] = useState(
    (transaction as any)?.is_category_confidential ?? false
  );

  const [isLoading, setIsLoading] = useState(false);
  const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);

  // Fetch categories
  const { data: categoriesData } = useQuery({
    queryKey: [`/api/workspaces/${wsId}/transactions/categories`],
    queryFn: () => listTransactionCategories(wsId),
    enabled: isOpen,
  });
  const categories = Array.isArray(categoriesData) ? categoriesData : [];

  const { data: walletsData } = useQuery({
    queryKey: [`/api/workspaces/${wsId}/wallets`],
    queryFn: () => listWallets(wsId),
    enabled: isOpen,
  });
  const wallets = Array.isArray(walletsData) ? walletsData : [];

  // Derive currency suffix from selected wallet
  const selectedWalletCurrency = useMemo(
    () => wallets.find((w) => w.id === walletId)?.currency,
    [wallets, walletId]
  );

  // Fetch tags
  const { data: tagsData } = useQuery({
    queryKey: [`/api/workspaces/${wsId}/tags`],
    queryFn: () => listTransactionTags(wsId),
    enabled: isOpen,
  });
  const tags = Array.isArray(tagsData) ? tagsData : [];

  // Fetch existing tags for this transaction
  const { data: existingTagsData } = useQuery<Array<{ tag_id: string }>>({
    queryKey: [`/api/workspaces/${wsId}/transactions/${transaction?.id}/tags`],
    queryFn: () => listTransactionTagLinks(wsId, transaction?.id || ''),
    enabled: isOpen && !!transaction?.id,
  });
  const existingTags = Array.isArray(existingTagsData) ? existingTagsData : [];

  // Update selected tags when data loads
  useEffect(() => {
    const nextTagIds = existingTags.map((tag) => tag.tag_id);
    setSelectedTagIds((prev) => {
      if (
        prev.length === nextTagIds.length &&
        prev.every((id, index) => id === nextTagIds[index])
      ) {
        return prev;
      }

      return nextTagIds;
    });
  }, [existingTags]);

  // Reset form when dialog opens or transaction changes
  useEffect(() => {
    if (isOpen && transaction) {
      setDescription(transaction.description || '');
      setAmount(transaction.amount ? Math.abs(transaction.amount) : 0);
      setWalletId(transaction.wallet_id || '');
      setCategoryId(transaction.category_id || '');
      setTakenAt(
        transaction.taken_at ? new Date(transaction.taken_at) : new Date()
      );
      setIncludeTakenAtTime(!!transaction.taken_at);
      setReportOptIn(transaction.report_opt_in ?? true);
      setIsAmountConfidential(
        (transaction as any)?.is_amount_confidential ?? false
      );
      setIsDescriptionConfidential(
        (transaction as any)?.is_description_confidential ?? false
      );
      setIsCategoryConfidential(
        (transaction as any)?.is_category_confidential ?? false
      );
    } else if (isOpen && !transaction) {
      // Reset for new transaction
      setDescription('');
      setAmount(0);
      setWalletId('');
      setCategoryId('');
      setTakenAt(new Date());
      setIncludeTakenAtTime(true);
      setReportOptIn(true);
      setIsAmountConfidential(false);
      setIsDescriptionConfidential(false);
      setIsCategoryConfidential(false);
    }
  }, [isOpen, transaction]);

  const selectedCategory = categories.find((c) => c.id === categoryId);
  const isExpense = selectedCategory?.is_expense !== false;

  const canSave =
    amount > 0 && walletId && categoryId && takenAt && canUpdateTransactions;

  const handleSave = useCallback(async () => {
    if (!canSave) return;

    // Check permissions before making API call
    if (!canUpdateTransactions) {
      toast.error(t('common.insufficient_permissions'));
      return;
    }

    setIsLoading(true);

    try {
      const finalAmount = isExpense ? -Math.abs(amount) : Math.abs(amount);

      const payload = {
        description,
        origin_wallet_id: walletId,
        category_id: categoryId,
        report_opt_in: reportOptIn,
        tag_ids: selectedTagIds,
        is_amount_confidential: isAmountConfidential,
        is_description_confidential: isDescriptionConfidential,
        is_category_confidential: isCategoryConfidential,
        ...(isProviderLinked
          ? {}
          : {
              amount: finalAmount,
              taken_at: takenAt?.toISOString(),
            }),
      };

      if (transaction?.id) {
        await updateTransaction(wsId, transaction.id, payload);
      } else {
        await createTransaction(wsId, payload);
      }

      toast.success(
        transaction?.id
          ? t('ws-transactions.edit')
          : t('ws-transactions.create')
      );

      await invalidateTransactionMutationQueries(queryClient, wsId);

      onUpdate?.();
      if (!onUpdate) {
        router.refresh();
      }
      onClose();
    } catch (error) {
      toast.error(
        error instanceof Error
          ? error.message
          : t('ws-transactions.error_saving_transaction')
      );
    } finally {
      setIsLoading(false);
    }
  }, [
    canSave,
    canUpdateTransactions,
    isExpense,
    isProviderLinked,
    amount,
    transaction,
    wsId,
    description,
    walletId,
    categoryId,
    takenAt,
    reportOptIn,
    selectedTagIds,
    isAmountConfidential,
    isDescriptionConfidential,
    isCategoryConfidential,
    t,
    queryClient,
    onUpdate,
    router,
    onClose,
  ]);

  const handleDelete = async () => {
    if (!transaction.id) return;

    // Check permissions before making API call
    if (!canDeleteThisTransaction) {
      toast.error(t('common.insufficient_permissions'));
      setShowDeleteConfirm(false);
      return;
    }

    setIsLoading(true);

    try {
      await deleteTransaction(wsId, transaction.id);
      toast.success(t('ws-transactions.delete'));

      await invalidateTransactionMutationQueries(queryClient, wsId);

      onUpdate?.();
      if (!onUpdate) {
        router.refresh();
      }
      onClose();
    } catch (error) {
      showDeleteError(error, t('ws-transactions.error_deleting_transaction'));
    } finally {
      setIsLoading(false);
      setShowDeleteConfirm(false);
    }
  };

  const handleClose = useCallback(() => onClose(), [onClose]);

  // Keyboard shortcuts
  useEffect(() => {
    if (!isOpen) return;

    const handleKeyDown = (e: KeyboardEvent) => {
      // Cmd/Ctrl + Enter to save
      if ((e.metaKey || e.ctrlKey) && e.key === 'Enter') {
        e.preventDefault();
        if (canSave && !isLoading) {
          handleSave();
        }
      }

      // Escape to close
      if (e.key === 'Escape' && !showDeleteConfirm) {
        e.preventDefault();
        handleClose();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, canSave, isLoading, showDeleteConfirm, handleSave, handleClose]);

  const toggleTag = (tagId: string) => {
    setSelectedTagIds((prev) =>
      prev.includes(tagId)
        ? prev.filter((id) => id !== tagId)
        : [...prev, tagId]
    );
  };

  return (
    <>
      <Dialog open={isOpen} onOpenChange={handleClose} modal={true}>
        <DialogContent showCloseButton={false} presentation="fullscreen">
          {/* Main content area */}
          <div className="flex min-w-0 flex-1 flex-col bg-background">
            {/* Header with gradient */}
            <div className="flex items-center justify-between border-b bg-linear-to-r from-dynamic-blue/5 via-background to-background px-4 py-3 backdrop-blur-sm md:px-8 md:py-4">
              <div className="flex items-center gap-2 md:gap-3">
                <div
                  className={cn(
                    'flex h-10 w-10 items-center justify-center rounded-lg ring-1',
                    isExpense
                      ? 'bg-dynamic-red/10 ring-dynamic-red/20'
                      : 'bg-dynamic-green/10 ring-dynamic-green/20'
                  )}
                >
                  {isExpense ? (
                    <TrendingDown className="h-4 w-4 text-dynamic-red" />
                  ) : (
                    <TrendingUp className="h-4 w-4 text-dynamic-green" />
                  )}
                </div>
                <div className="flex min-w-0 flex-col gap-1">
                  <div className="flex items-center gap-2">
                    <DialogTitle className="truncate font-semibold text-base text-foreground md:text-lg">
                      {canUpdateTransactions
                        ? transaction?.id
                          ? t('ws-transactions.edit')
                          : t('ws-transactions.create')
                        : t('ws-transactions.view')}
                    </DialogTitle>
                    {isConfidentialTransaction && (
                      <Badge
                        variant="outline"
                        className="flex items-center gap-1 border-dynamic-orange/40 bg-dynamic-orange/10 text-dynamic-orange text-xs"
                      >
                        <Lock className="h-3 w-3" />
                        {t('workspace-finance-transactions.confidential')}
                      </Badge>
                    )}
                    {transaction.source && (
                      <Badge variant="outline">
                        {sourceT(`provider_${transaction.source.provider}`)} ·{' '}
                        {sourceT(`kind_${transaction.source.kind}`)}
                      </Badge>
                    )}
                  </div>
                  <DialogDescription className="text-xs">
                    {canUpdateTransactions
                      ? transaction?.id
                        ? t('ws-transactions.edit_description')
                        : t('ws-transactions.create_description')
                      : t('ws-transactions.view_description')}
                  </DialogDescription>
                  {/* Confidential indicators */}
                  {isConfidentialTransaction && (
                    <div className="flex flex-wrap gap-1.5">
                      {isAmountConfidential && (
                        <Badge
                          variant="secondary"
                          className="flex items-center gap-1 bg-dynamic-orange/5 text-[10px] text-dynamic-orange"
                        >
                          <Coins className="h-2.5 w-2.5" />
                          {t('workspace-finance-transactions.amount')}
                        </Badge>
                      )}
                      {isDescriptionConfidential && (
                        <Badge
                          variant="secondary"
                          className="flex items-center gap-1 bg-dynamic-orange/5 text-[10px] text-dynamic-orange"
                        >
                          <FileText className="h-2.5 w-2.5" />
                          {t('workspace-finance-transactions.description')}
                        </Badge>
                      )}
                      {isCategoryConfidential && (
                        <Badge
                          variant="secondary"
                          className="flex items-center gap-1 bg-dynamic-orange/5 text-[10px] text-dynamic-orange"
                        >
                          <FolderOpen className="h-2.5 w-2.5" />
                          {t('workspace-finance-transactions.category')}
                        </Badge>
                      )}
                    </div>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-1 md:gap-2">
                {transaction?.id && canDeleteThisTransaction && (
                  <Button
                    variant="ghost"
                    size="icon"
                    className="h-7 w-7 text-muted-foreground hover:text-dynamic-red"
                    onClick={() => setShowDeleteConfirm(true)}
                    title="Delete transaction"
                  >
                    <Trash className="h-4 w-4" />
                  </Button>
                )}
                <Button
                  variant="ghost"
                  size="icon"
                  className="h-7 w-7 text-muted-foreground hover:text-foreground"
                  onClick={handleClose}
                  title="Close"
                >
                  <X className="h-4 w-4" />
                </Button>
                {canUpdateTransactions && (
                  <Button
                    variant="secondary"
                    onClick={handleSave}
                    disabled={!canSave || isLoading}
                    size="xs"
                    className="hidden md:inline-flex"
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t('ws-transactions.saving')}
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        {transaction?.id
                          ? t('ws-transactions.save_changes')
                          : t('ws-transactions.create_transaction')}
                      </>
                    )}
                  </Button>
                )}
              </div>
            </div>

            {/* Main editing area */}
            <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-4 md:p-8">
              {/* Amount Section - Hidden if confidential and user lacks permission */}
              {!hasConfidentialAmount && (
                <div className="space-y-3 rounded-lg border-2 border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-4 shadow-sm">
                  <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                    <div
                      className={cn(
                        'flex h-5 w-5 items-center justify-center rounded-md',
                        isExpense ? 'bg-dynamic-red/15' : 'bg-dynamic-green/15'
                      )}
                    >
                      <DollarSign
                        className={cn(
                          'h-3.5 w-3.5',
                          isExpense ? 'text-dynamic-red' : 'text-dynamic-green'
                        )}
                      />
                    </div>
                    {t('transaction-data-table.amount')}
                  </Label>
                  <CurrencyInput
                    value={amount}
                    onChange={setAmount}
                    placeholder="0"
                    disabled={
                      isDisabled || !canUpdateTransactions || isProviderLinked
                    }
                    locale={locale}
                    currencySuffix={selectedWalletCurrency}
                    className={cn(
                      'font-bold text-2xl tabular-nums',
                      isExpense ? 'text-dynamic-red' : 'text-dynamic-green',
                      (isDisabled || !canUpdateTransactions) &&
                        'cursor-not-allowed opacity-60'
                    )}
                  />
                  <div className="flex items-center justify-between text-muted-foreground text-xs">
                    <span>
                      {isExpense
                        ? t('transaction-data-table.expense')
                        : t('transaction-data-table.income')}
                    </span>
                    <span
                      className={cn(
                        'font-medium',
                        areNumbersHidden && 'text-muted-foreground'
                      )}
                    >
                      {areNumbersHidden
                        ? FINANCE_HIDDEN_AMOUNT
                        : Intl.NumberFormat(getCurrencyLocale(currency), {
                            style: 'currency',
                            currency,
                            minimumFractionDigits: 0,
                            maximumFractionDigits: 0,
                            signDisplay: 'always',
                          }).format(isExpense ? -amount : amount)}
                    </span>
                  </div>
                  {isProviderLinked && (
                    <p className="text-muted-foreground text-xs">
                      {sourceT('provider_fields_locked')}
                    </p>
                  )}
                </div>
              )}

              {/* Description */}
              <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                  <div className="flex h-5 w-5 items-center justify-center rounded-md bg-dynamic-blue/15">
                    <FileText className="h-3.5 w-3.5 text-dynamic-blue" />
                  </div>
                  {t('transaction-data-table.description')}
                </Label>
                <Textarea
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  placeholder={t(
                    'transaction-data-table.description_placeholder'
                  )}
                  disabled={isDisabled || !canUpdateTransactions}
                  className={cn(
                    'min-h-20 resize-none',
                    (isDisabled || !canUpdateTransactions) &&
                      'cursor-not-allowed opacity-60'
                  )}
                />
              </div>

              {/* Wallet */}
              <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                  <div className="flex h-5 w-5 items-center justify-center rounded-md bg-dynamic-blue/15">
                    <WalletIcon className="h-3.5 w-3.5 text-dynamic-blue" />
                  </div>
                  {t('transaction-data-table.wallet')}
                </Label>
                <Combobox
                  t={t}
                  selected={walletId}
                  onChange={(value) => setWalletId(value as string)}
                  options={selectableWallets(wallets, [transaction?.wallet_id])
                    .filter((w) => w.id && w.name)
                    .map((w) => ({
                      value: w.id!,
                      label: w.name!,
                      icon: getWalletIcon(w, getIconComponentByKey),
                    }))}
                  placeholder={t('transaction-data-table.select_wallet')}
                  disabled={isDisabled || !canUpdateTransactions}
                />
              </div>

              {/* Category */}
              <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                  <div className="flex h-5 w-5 items-center justify-center rounded-md bg-dynamic-blue/15">
                    <FolderOpen className="h-3.5 w-3.5 text-dynamic-blue" />
                  </div>
                  {t('transaction-data-table.category')}
                </Label>
                <Combobox
                  t={t}
                  selected={categoryId}
                  onChange={(value) => setCategoryId(value as string)}
                  options={categories
                    .filter((c) => c.id && c.name)
                    .map((c) => ({
                      value: c.id!,
                      label: c.name!,
                      icon: getCategoryIcon(c, getIconComponentByKey),
                      color: c.color
                        ? computeAccessibleLabelStyles(c.color)?.text
                        : undefined,
                    }))}
                  placeholder={t('transaction-data-table.select_category')}
                  disabled={isDisabled || !canUpdateTransactions}
                />
              </div>

              {/* Date */}
              <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                  <div className="flex h-5 w-5 items-center justify-center rounded-md bg-dynamic-blue/15">
                    <Calendar className="h-3.5 w-3.5 text-dynamic-blue" />
                  </div>
                  {t('transaction-data-table.taken_at')}
                </Label>
                <OptionalTimePicker
                  date={takenAt}
                  setDate={setTakenAt}
                  includeTime={includeTakenAtTime}
                  setIncludeTime={setIncludeTakenAtTime}
                  includeTimeLabel={t('transaction-data-table.include_time')}
                  allowClear={false}
                  showFooterControls={true}
                  disabled={
                    isDisabled || !canUpdateTransactions || isProviderLinked
                  }
                  preferences={{
                    timezone: timezone || 'auto',
                    timeFormat: locale === 'vi' ? '24h' : '12h',
                  }}
                />
              </div>

              {/* Tags */}
              {tags.length > 0 && (
                <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                  <Label className="flex items-center gap-2 font-semibold text-foreground text-sm">
                    <div className="flex h-5 w-5 items-center justify-center rounded-md bg-dynamic-blue/15">
                      <Tag className="h-3.5 w-3.5 text-dynamic-blue" />
                    </div>
                    {t('transaction-data-table.tags')}
                  </Label>
                  <div className="flex flex-wrap gap-2">
                    {tags.map((tag) => {
                      const isSelected = selectedTagIds.includes(tag.id);
                      const isInteractive =
                        !isDisabled && canUpdateTransactions;
                      return (
                        <Badge
                          key={tag.id}
                          variant="outline"
                          className={cn(
                            'transition-all',
                            isSelected && 'ring-2',
                            isInteractive && 'cursor-pointer',
                            !isInteractive && 'cursor-not-allowed opacity-60'
                          )}
                          style={{
                            borderColor: tag.color,
                            color: isSelected ? tag.color : undefined,
                            backgroundColor: isSelected
                              ? `${tag.color}20`
                              : undefined,
                            ...(isSelected &&
                              ({
                                '--tw-ring-color': tag.color,
                              } as React.CSSProperties)),
                          }}
                          onClick={
                            isInteractive ? () => toggleTag(tag.id) : undefined
                          }
                        >
                          {tag.name}
                        </Badge>
                      );
                    })}
                  </div>
                  <p className="text-muted-foreground text-xs">
                    {t('transaction-data-table.tags_description')}
                  </p>
                </div>
              )}

              {/* Report Opt-in */}
              <div className="space-y-2.5 rounded-lg border border-border/60 bg-linear-to-br from-muted/30 to-muted/10 p-3.5 shadow-sm">
                <div className="flex items-center justify-between">
                  <div className="space-y-0.5">
                    <Label className="font-semibold text-foreground text-sm">
                      {t('transaction-data-table.report_opt_in')}
                    </Label>
                    <p className="text-muted-foreground text-xs">
                      {t('transaction-data-table.report_opt_in_description')}
                    </p>
                  </div>
                  <Switch
                    checked={reportOptIn}
                    onCheckedChange={setReportOptIn}
                    disabled={isDisabled || !canUpdateTransactions}
                  />
                </div>
              </div>

              {/* Confidential Settings */}
              {(canUpdateConfidentialTransactions ||
                isConfidentialTransaction) && (
                <div className="space-y-4 rounded-lg border-2 border-dynamic-orange/20 bg-dynamic-orange/5 p-4">
                  <div className="flex items-center justify-between">
                    <div>
                      <h3 className="flex items-center gap-2 font-semibold text-base">
                        <Lock className="h-4 w-4 text-dynamic-orange" />
                        {t(
                          'workspace-finance-transactions.confidential-settings'
                        )}
                      </h3>
                      <p className="text-foreground/60 text-sm">
                        {t(
                          'workspace-finance-transactions.confidential-settings-description'
                        )}
                      </p>
                    </div>
                  </div>

                  <Separator className="bg-dynamic-orange/20" />

                  <div className="space-y-3">
                    <ConfidentialToggle
                      label={t(
                        'workspace-finance-transactions.confidential-amount'
                      )}
                      description={t(
                        'workspace-finance-transactions.confidential-amount-description'
                      )}
                      checked={isAmountConfidential}
                      onCheckedChange={setIsAmountConfidential}
                      disabled={!canUpdateConfidentialTransactions}
                      icon={Coins}
                    />

                    <ConfidentialToggle
                      label={t(
                        'workspace-finance-transactions.confidential-description'
                      )}
                      description={t(
                        'workspace-finance-transactions.confidential-description-description'
                      )}
                      checked={isDescriptionConfidential}
                      onCheckedChange={setIsDescriptionConfidential}
                      disabled={!canUpdateConfidentialTransactions}
                      icon={FileText}
                    />

                    <ConfidentialToggle
                      label={t(
                        'workspace-finance-transactions.confidential-category'
                      )}
                      description={t(
                        'workspace-finance-transactions.confidential-category-description'
                      )}
                      checked={isCategoryConfidential}
                      onCheckedChange={setIsCategoryConfidential}
                      disabled={!canUpdateConfidentialTransactions}
                      icon={FolderOpen}
                    />
                  </div>
                </div>
              )}

              {/* Mobile Save Button */}
              {canUpdateTransactions && !isDisabled && (
                <div className="md:hidden">
                  <Button
                    onClick={handleSave}
                    disabled={!canSave || isLoading}
                    size="default"
                    className="w-full"
                  >
                    {isLoading ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin" />
                        {t('ws-transactions.saving')}
                      </>
                    ) : (
                      <>
                        <Check className="h-4 w-4" />
                        {transaction?.id
                          ? t('ws-transactions.save_changes')
                          : t('ws-transactions.create_transaction')}
                      </>
                    )}
                  </Button>
                </div>
              )}
            </div>
          </div>
        </DialogContent>
      </Dialog>

      {/* Delete Confirmation Dialog */}
      <AlertDialog open={showDeleteConfirm} onOpenChange={setShowDeleteConfirm}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('ws-transactions.delete')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t(getDeleteWarningKey(transaction))}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleDelete}
              className="bg-dynamic-red hover:bg-dynamic-red/90"
            >
              {t('ws-transactions.delete')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </>
  );
}
