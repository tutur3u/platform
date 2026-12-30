import React, { useCallback, useEffect, useRef, useState } from 'react';
import { View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Button,
  Dialog,
  EmptyState,
  ErrorState,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import type {
  FinanceExportFile,
  FinanceExportFilterKind,
  FinanceExportRow,
} from './reportTypes';
import {
  buildTransactionsCsv,
  FinanceExportError,
  getExportRefusalReason,
  prepareExportCsvFile,
} from './transactionExportLogic';

export interface TransactionExportSheetProps {
  /** Required account and workspace scope key; changing it resets exported files, closes dialogs, and ignores late responses. */
  scopeKey: string;
  visible: boolean;
  onClose: () => void;
  /** Host sets this true only when the user holds both `view_transactions` and `export_finance_data`. */
  canExport: boolean;
  /** Current device amount visibility; when false, asks for confirmation before exporting unmasked amounts. */
  showAmounts?: boolean;
  filterKind?: FinanceExportFilterKind;
  hasWorkspaceCurrency?: boolean;
  offline?: boolean;
  locale?: Locale;
  /** Loads matching transactions to format into a CSV file. Return `null` or `[]` when empty. */
  onExportRows: () => Promise<readonly FinanceExportRow[] | null>;
  /** Saves or shares the generated CSV file (UTF-8 BOM included in `file.contentWithBom`). */
  onShareFile: (file: FinanceExportFile) => Promise<void>;
  describeError?: (error: unknown) => string | null | undefined;
}

type ExportPhase = 'idle' | 'loading' | 'empty' | 'ready' | 'error';

export function TransactionExportSheet({
  scopeKey,
  visible,
  onClose,
  canExport,
  showAmounts = false,
  filterKind = 'all',
  hasWorkspaceCurrency = true,
  offline = false,
  locale = 'en',
  onExportRows,
  onShareFile,
  describeError,
}: TransactionExportSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [phase, setPhase] = useState<ExportPhase>('idle');
  const [exportFile, setExportFile] = useState<FinanceExportFile | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [shareError, setShareError] = useState<string | null>(null);
  const [hiddenConfirmOpen, setHiddenConfirmOpen] = useState(false);

  const generationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const onExportRowsRef = useRef(onExportRows);
  onExportRowsRef.current = onExportRows;
  const onShareFileRef = useRef(onShareFile);
  onShareFileRef.current = onShareFile;

  const resetState = useCallback(() => {
    generationRef.current += 1;
    setPhase('idle');
    setExportFile(null);
    setErrorMessage(null);
    setShareError(null);
    setHiddenConfirmOpen(false);
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    resetState();
    if (visible) {
      onClose();
    }
  }, [onClose, resetState, scopeKey, visible]);

  useEffect(() => {
    if (!visible) {
      resetState();
    }
  }, [resetState, visible]);

  const exportLock = useSubmitLock();
  const shareLock = useSubmitLock();
  const busy = exportLock.isLocked || shareLock.isLocked;

  const refusalReason = getExportRefusalReason({
    filterKind,
    hasWorkspaceCurrency,
  });

  useEffect(() => {
    if (!canExport || offline || refusalReason !== null) {
      setHiddenConfirmOpen(false);
    }
  }, [canExport, offline, refusalReason]);

  const executeExport = useCallback(() => {
    if (!canExport || offline || refusalReason !== null) return;
    exportLock.run(async () => {
      const generation = ++generationRef.current;
      setHiddenConfirmOpen(false);
      setPhase('loading');
      setErrorMessage(null);
      setShareError(null);
      try {
        const rows = await onExportRowsRef.current();
        if (generationRef.current !== generation) return;
        if (!rows || rows.length === 0) {
          setExportFile(null);
          setPhase('empty');
          return;
        }
        const csv = buildTransactionsCsv(rows);
        if (generationRef.current !== generation) return;
        if (csv === null) {
          setExportFile(null);
          setPhase('empty');
          return;
        }
        setExportFile(prepareExportCsvFile(csv, rows.length));
        setPhase('ready');
      } catch (error: unknown) {
        if (generationRef.current !== generation) return;
        let msg = m.commonSomethingWentWrong;
        if (
          error instanceof FinanceExportError &&
          error.code === 'size-limit'
        ) {
          msg = m.financeExportTooLarge;
        } else {
          const described = describeError?.(error)?.trim();
          if (described && described.length > 0) msg = described;
        }
        setExportFile(null);
        setErrorMessage(msg);
        setPhase('error');
      }
    });
  }, [
    canExport,
    describeError,
    exportLock,
    m.commonSomethingWentWrong,
    m.financeExportTooLarge,
    offline,
    refusalReason,
  ]);

  const handleStartExport = useCallback(() => {
    if (!canExport || offline || refusalReason !== null || busy) return;
    if (!showAmounts) {
      setHiddenConfirmOpen(true);
      return;
    }
    executeExport();
  }, [busy, canExport, executeExport, offline, refusalReason, showAmounts]);

  const handleShare = useCallback(() => {
    if (!canExport || !exportFile || busy) return;
    shareLock.run(async () => {
      const generation = generationRef.current;
      setShareError(null);
      try {
        await onShareFileRef.current(exportFile);
      } catch (error: unknown) {
        if (generationRef.current !== generation) return;
        const described = describeError?.(error)?.trim();
        setShareError(
          described && described.length > 0
            ? described
            : m.commonSomethingWentWrong
        );
      }
    });
  }, [
    busy,
    canExport,
    describeError,
    exportFile,
    m.commonSomethingWentWrong,
    shareLock,
  ]);

  const renderBody = () => {
    if (!canExport) {
      return (
        <EmptyState
          testID="finance-export-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.financeNoAccessTitle}
          description={m.financeNoAccessBody}
        />
      );
    }

    if (refusalReason !== null) {
      const refusalTitle =
        refusalReason === 'transfer-unsupported'
          ? m.financeExportTransferUnsupported
          : m.financeExportCurrencyRequired;
      return (
        <Banner
          testID="finance-export-refused"
          tone="warning"
          title={refusalTitle}
        />
      );
    }

    if (offline && phase !== 'ready') {
      return (
        <EmptyState
          testID="finance-export-offline"
          icon="cloud-offline-outline"
          tone="orange"
          title={m.financeOfflineTitle}
          description={m.financeOfflineBody}
        />
      );
    }

    if (phase === 'loading') {
      return <SkeletonRows count={3} loadingLabel={m.commonLoading} />;
    }

    if (phase === 'error') {
      return (
        <ErrorState
          testID="finance-export-error"
          title={errorMessage ?? m.commonSomethingWentWrong}
        />
      );
    }

    if (phase === 'empty') {
      return (
        <EmptyState
          testID="finance-export-empty"
          icon="receipt-outline"
          tone="blue"
          title={m.financeNoTransactions}
        />
      );
    }

    if (phase === 'ready' && exportFile) {
      return (
        <View style={{ gap: theme.space['3'] }}>
          <Text testID="finance-export-ready" variant="ui">
            {m.financeExportReady}
          </Text>
          <Text variant="body-sm" tone="muted">
            {formatMessage(
              m.financeExportReadyDetails,
              { count: exportFile.rowCount, fileName: exportFile.fileName },
              locale
            )}
          </Text>
          <Banner
            testID="finance-export-contents-notice"
            tone="info"
            title={m.financeExportFileContents}
          />
          {shareError ? (
            <Banner
              testID="finance-export-share-error"
              tone="error"
              title={shareError}
            />
          ) : null}
        </View>
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        <Text variant="body">{m.financeExportTransactionsDescription}</Text>
        <Banner
          testID="finance-export-contents-notice"
          tone="info"
          title={m.financeExportFileContents}
        />
      </View>
    );
  };

  const renderFooter = () => {
    if (!canExport || refusalReason !== null) return undefined;
    if (offline && phase !== 'ready') return undefined;

    if (phase === 'idle' || phase === 'error') {
      return (
        <Button
          testID="finance-export-start"
          label={
            phase === 'error' ? m.commonRetry : m.financeExportTransactions
          }
          variant="primary"
          loading={exportLock.isLocked}
          disabled={busy || offline}
          fullWidth
          onPress={handleStartExport}
        />
      );
    }

    if (phase === 'ready' && exportFile) {
      return (
        <Button
          testID="finance-export-share"
          label={m.financeShareCsv}
          variant="primary"
          icon="share-outline"
          loading={shareLock.isLocked}
          disabled={busy}
          fullWidth
          onPress={handleShare}
        />
      );
    }

    return undefined;
  };

  return (
    <>
      <Sheet
        testID="finance-export-sheet"
        visible={visible}
        onClose={onClose}
        title={m.financeExportTransactions}
        closeLabel={m.commonClose}
        dismissDisabled={busy}
        footer={renderFooter()}
      >
        {renderBody()}
      </Sheet>

      <Dialog
        testID="finance-export-hidden-confirm-dialog"
        visible={
          hiddenConfirmOpen &&
          visible &&
          canExport &&
          !offline &&
          refusalReason === null
        }
        title={m.financeExportHiddenConfirmTitle}
        description={m.financeExportHiddenConfirmBody}
        confirmLabel={m.financeExportTransactions}
        cancelLabel={m.commonCancel}
        confirmLoading={exportLock.isLocked}
        onCancel={() => {
          if (!exportLock.isLocked) setHiddenConfirmOpen(false);
        }}
        onConfirm={executeExport}
      />
    </>
  );
}
