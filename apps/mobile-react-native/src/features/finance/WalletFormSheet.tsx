import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { BackHandler } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { toAmountInputText } from '../../logic/finance/decimal';
import {
  Button,
  Dialog,
  ScreenStateGate,
  Sheet,
  useSubmitLock,
  type ScreenStatus,
} from '../../ui';
import { localeSeparators, useScopedDraft } from './financeHelpers';
import type { WalletType } from './types';
import { isSupportedCurrencyCode } from './walletCatalog';
import { WalletFormFields } from './WalletFormFields';
import {
  CurrencyPickerSheet,
  WalletIconPickerSheet,
  WalletImagePickerSheet,
} from './WalletPickersSheet';
import {
  extractWalletServerErrors,
  validateWalletFormFields,
} from './walletValidation';
import type {
  WalletEditableRecord,
  WalletFieldErrors,
  WalletFormDraft,
  WalletSavePayload,
} from './walletTypes';

export {
  WalletDeleteDialog,
  type WalletDeleteDialogProps,
} from './WalletDeleteDialog';

export interface WalletFormSheetProps {
  /** Account + workspace scope; changes reset draft and ignore late saves. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  locale?: Locale;
  /** Undefined/null creates a new wallet; a record edits that wallet. */
  wallet?: WalletEditableRecord | null;
  defaultCurrency?: string;
  /** Mirrors finance amount visibility; obscures credit limit when false. */
  showAmounts?: boolean;
  /** Mirrors Flutter `canManageFinance('create_wallets')`. */
  canCreateWallet?: boolean;
  /** Mirrors Flutter `canManageFinance('update_wallets')`. */
  canEditWallet?: boolean;
  describeError?: (error: unknown) => string | null | undefined;
  onSave: (payload: WalletSavePayload) => void | Promise<void>;
  onClose: () => void;
  onRetry?: () => void;
  errorDescription?: string;
}

const EMPTY_ERRORS: WalletFieldErrors = {
  name: null,
  description: null,
  currency: null,
  limit: null,
  statementDate: null,
  paymentDate: null,
  form: null,
};

function resolveInitialCurrency(
  wallet: WalletEditableRecord | null | undefined,
  defaultCurrency: string
): string {
  const raw = (wallet?.currency ?? defaultCurrency ?? 'USD')
    .trim()
    .toUpperCase();
  return isSupportedCurrencyCode(raw) ? raw : 'USD';
}

/**
 * Create / Edit Wallet modal matching Flutter `wallet_dialog.dart`.
 * Preserves unshown server fields on edit and never sends `balance`.
 */
export function WalletFormSheet(props: WalletFormSheetProps) {
  // A reload may pass no wallet for a moment; the open form keeps its record,
  // otherwise it would turn into an empty form for a new wallet.
  const heldRef = useRef<{
    scopeKey: string;
    wallet: WalletEditableRecord;
  } | null>(null);
  if (!props.visible || heldRef.current?.scopeKey !== props.scopeKey) {
    heldRef.current = null;
  }
  if (props.visible && props.wallet) {
    heldRef.current = { scopeKey: props.scopeKey, wallet: props.wallet };
  }
  const wallet =
    props.wallet ??
    (props.status === 'loading' || props.status === 'error'
      ? (heldRef.current?.wallet ?? null)
      : null);

  return (
    <WalletFormSheetContent
      key={`${props.scopeKey}:${wallet?.id ?? 'new-wallet'}`}
      {...props}
      wallet={wallet}
    />
  );
}

function WalletFormSheetContent({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  locale = 'en',
  wallet = null,
  defaultCurrency = 'USD',
  showAmounts = false,
  canCreateWallet = true,
  canEditWallet = true,
  describeError,
  onSave,
  onClose,
  onRetry,
  errorDescription,
}: WalletFormSheetProps) {
  const m = getMessages(locale);

  const isEditing = wallet !== null;
  const hasPermission = isEditing ? canEditWallet : canCreateWallet;
  const effectiveStatus: ScreenStatus =
    !hasPermission || status === 'no-permission' ? 'no-permission' : status;

  const [errors, setErrors] = useState<WalletFieldErrors>(EMPTY_ERRORS);
  const [currencyPickerOpen, setCurrencyPickerOpen] = useState(false);
  const [imagePickerOpen, setImagePickerOpen] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [confirmDiscardOpen, setConfirmDiscardOpen] = useState(false);

  const epochRef = useRef(0);
  const pendingEpochRef = useRef(0);
  const walletId = wallet?.id ?? 'new-wallet';
  const identity = `${scopeKey}:${visible ? walletId : 'closed'}`;

  const { decimal } = localeSeparators(locale);

  const sourceDraft = useMemo<WalletFormDraft>(
    () =>
      wallet
        ? {
            name: wallet.name,
            description: wallet.description ?? '',
            type: wallet.type === 'CREDIT' ? 'CREDIT' : 'STANDARD',
            currency: resolveInitialCurrency(wallet, defaultCurrency),
            icon: wallet.icon ?? null,
            imageSrc: wallet.imageSrc ?? null,
            limit: wallet.creditLimit
              ? toAmountInputText(wallet.creditLimit, decimal)
              : '',
            statementDate:
              wallet.statementDate !== undefined &&
              wallet.statementDate !== null
                ? String(wallet.statementDate)
                : '',
            paymentDate:
              wallet.paymentDate !== undefined && wallet.paymentDate !== null
                ? String(wallet.paymentDate)
                : '',
          }
        : {
            name: '',
            description: '',
            type: 'STANDARD',
            currency: resolveInitialCurrency(null, defaultCurrency),
            icon: null,
            imageSrc: null,
            limit: '',
            statementDate: '',
            paymentDate: '',
          },
    [wallet, defaultCurrency, decimal]
  );

  const draft = useScopedDraft({
    source: sourceDraft,
    ready: visible && effectiveStatus !== 'no-permission',
    identity,
  });

  const latestValuesRef = useRef(draft.values);
  latestValuesRef.current = draft.values;

  useEffect(() => {
    epochRef.current += 1;
    setErrors(EMPTY_ERRORS);
    setCurrencyPickerOpen(false);
    setImagePickerOpen(false);
    setIconPickerOpen(false);
    setConfirmDiscardOpen(false);
  }, [scopeKey, walletId, visible]);

  useEffect(
    () => () => {
      epochRef.current += 1;
    },
    []
  );

  useEffect(() => {
    if (effectiveStatus !== 'ready') {
      setCurrencyPickerOpen(false);
      setImagePickerOpen(false);
      setIconPickerOpen(false);
    }
    if (effectiveStatus === 'no-permission') setConfirmDiscardOpen(false);
  }, [effectiveStatus]);

  const saveLock = useSubmitLock({
    onError: (err) => {
      if (pendingEpochRef.current !== epochRef.current) return;
      const mapped = extractWalletServerErrors(err, locale, describeError);
      setErrors((prev) => ({ ...prev, ...mapped }));
    },
  });

  const handleRequestClose = useCallback(() => {
    if (saveLock.isLocked) return;
    if (effectiveStatus !== 'no-permission' && draft.isDirty) {
      setConfirmDiscardOpen(true);
      return;
    }
    onClose();
  }, [saveLock.isLocked, effectiveStatus, draft.isDirty, onClose]);

  useEffect(() => {
    if (!visible || currencyPickerOpen || imagePickerOpen || iconPickerOpen) {
      return;
    }
    const sub = BackHandler.addEventListener('hardwareBackPress', () => {
      handleRequestClose();
      return true;
    });
    return () => sub.remove();
  }, [
    visible,
    currencyPickerOpen,
    imagePickerOpen,
    iconPickerOpen,
    handleRequestClose,
  ]);

  const handleTypeChange = (nextType: WalletType) => {
    if (saveLock.isLocked) return;
    draft.updateField('type', nextType);
    if (nextType !== 'CREDIT') {
      setErrors((prev) => ({
        ...prev,
        limit: null,
        statementDate: null,
        paymentDate: null,
        form: null,
      }));
    }
  };

  const handleClearFieldError = (field: keyof WalletFieldErrors) => {
    setErrors((prev) => ({ ...prev, [field]: null, form: null }));
  };

  const handleSave = () => {
    if (effectiveStatus !== 'ready' || saveLock.isLocked) return;
    const submitted = latestValuesRef.current;
    const validation = validateWalletFormFields(submitted, locale);
    setErrors(validation.errors);
    if (!validation.ok) return;

    const trimmedDesc = submitted.description.trim();
    const limitUntouched =
      wallet !== null &&
      typeof wallet.creditLimit === 'string' &&
      wallet.creditLimit.trim().length > 0 &&
      submitted.limit === draft.baseline.limit;
    const payload: WalletSavePayload = {
      name: submitted.name.trim(),
      description: trimmedDesc.length === 0 ? null : trimmedDesc,
      type: submitted.type,
      currency: submitted.currency.trim().toUpperCase(),
      icon: submitted.icon,
      imageSrc: submitted.imageSrc,
      limit:
        submitted.type === 'CREDIT'
          ? limitUntouched
            ? wallet.creditLimit!
            : validation.parsedLimit
          : null,
      statementDate:
        submitted.type === 'CREDIT' ? validation.parsedStatementDate : null,
      paymentDate:
        submitted.type === 'CREDIT' ? validation.parsedPaymentDate : null,
      ...(wallet && typeof wallet.reportOptIn === 'boolean'
        ? { reportOptIn: wallet.reportOptIn }
        : {}),
    };

    const epoch = epochRef.current;
    pendingEpochRef.current = epoch;
    saveLock.run(async () => {
      await onSave(payload);
      if (epoch !== epochRef.current) return;
      draft.reset(submitted);
      onClose();
    });
  };

  const sheetTitle =
    effectiveStatus === 'no-permission'
      ? m.financeWallet
      : isEditing
        ? m.financeEditWallet
        : m.financeCreateWallet;

  return (
    <>
      <Sheet
        visible={visible}
        onClose={handleRequestClose}
        dismissDisabled={saveLock.isLocked}
        title={sheetTitle}
        closeLabel={m.commonClose}
        testID="wallet-form-sheet"
        footer={
          effectiveStatus === 'ready' ? (
            <Button
              testID="wallet-form-save"
              label={isEditing ? m.timerSave : m.financeCreateWallet}
              variant="primary"
              loading={saveLock.isLocked}
              disabled={saveLock.isLocked}
              onPress={handleSave}
              fullWidth
            />
          ) : undefined
        }
      >
        <ScreenStateGate
          status={effectiveStatus}
          offline={offline}
          hasSavedContent={effectiveStatus === 'ready'}
          onRetry={onRetry}
          labels={{
            loading: m.commonLoading,
            emptyTitle: m.financeWalletNotFound,
            errorTitle: m.commonSomethingWentWrong,
            errorDescription,
            retryLabel: m.commonRetry,
            offlineTitle: m.screenOfflineTitle,
            offlineDescription: m.screenOfflineDescription,
            noPermissionTitle: m.screenNoPermissionTitle,
            noPermissionDescription: m.screenNoPermissionDescription,
          }}
        >
          <WalletFormFields
            locale={locale}
            values={draft.values}
            errors={errors}
            showAmounts={showAmounts}
            saving={saveLock.isLocked}
            onUpdateField={draft.updateField}
            onChangeType={handleTypeChange}
            onClearFieldError={handleClearFieldError}
            onOpenCurrencyPicker={() => {
              if (!saveLock.isLocked) setCurrencyPickerOpen(true);
            }}
            onOpenImagePicker={() => {
              if (!saveLock.isLocked) setImagePickerOpen(true);
            }}
            onOpenIconPicker={() => {
              if (!saveLock.isLocked) setIconPickerOpen(true);
            }}
          />
        </ScreenStateGate>
      </Sheet>

      <CurrencyPickerSheet
        scopeKey={scopeKey}
        visible={currencyPickerOpen && effectiveStatus === 'ready'}
        selectedCode={draft.values.currency}
        locale={locale}
        onSelect={(code) => {
          setErrors((prev) => ({ ...prev, currency: null, form: null }));
          draft.updateField('currency', code);
          setCurrencyPickerOpen(false);
        }}
        onClose={() => setCurrencyPickerOpen(false)}
      />

      <WalletImagePickerSheet
        scopeKey={scopeKey}
        visible={imagePickerOpen && effectiveStatus === 'ready'}
        initialImageSrc={draft.values.imageSrc}
        locale={locale}
        onSelect={(imageSrc) => {
          draft.updateField('imageSrc', imageSrc);
          if (imageSrc !== null) {
            draft.updateField('icon', null);
          }
          setImagePickerOpen(false);
        }}
        onClose={() => setImagePickerOpen(false)}
      />

      <WalletIconPickerSheet
        scopeKey={scopeKey}
        visible={iconPickerOpen && effectiveStatus === 'ready'}
        selectedIcon={draft.values.icon}
        locale={locale}
        onSelect={(iconKey) => {
          draft.updateField('icon', iconKey);
          if (iconKey !== null) {
            draft.updateField('imageSrc', null);
          }
          setIconPickerOpen(false);
        }}
        onClose={() => setIconPickerOpen(false)}
      />

      <Dialog
        visible={confirmDiscardOpen && effectiveStatus !== 'no-permission'}
        title={m.officeDiscardTitle}
        description={m.officeDiscardMessage}
        confirmLabel={m.guestDiscardAction}
        cancelLabel={m.commonCancel}
        destructive
        onConfirm={() => {
          setConfirmDiscardOpen(false);
          draft.reset(sourceDraft);
          onClose();
        }}
        onCancel={() => setConfirmDiscardOpen(false)}
        testID="wallet-form-discard-dialog"
      />
    </>
  );
}
