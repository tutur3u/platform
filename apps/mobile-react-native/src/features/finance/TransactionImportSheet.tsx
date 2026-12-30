import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { formatMinorMoney, MASKED_AMOUNT } from '../../logic/finance/decimal';
import {
  Banner,
  Button,
  Card,
  EmptyState,
  ListRow,
  Section,
  Select,
  Sheet,
  SkeletonRows,
  Text,
  useSubmitLock,
  useTheme,
  type SelectOption,
} from '../../ui';
import {
  parseMoneyLoverImport,
  resolveSavedRowNumbers,
  toMoneyLoverApiRow,
} from './moneyLoverImportLogic';
import type {
  FinanceImportOutcome,
  FinanceImportWalletRef,
  FinancePickedFile,
  MoneyLoverDelimiter,
  MoneyLoverFileError,
  MoneyLoverImportRowPayload,
  MoneyLoverParsedRow,
  MoneyLoverRowErrorReason,
} from './reportTypes';

export interface TransactionImportSheetProps {
  /** Required account and workspace scope key; changing it clears the chosen file and preview, closes the sheet, and ignores late answers. */
  scopeKey: string;
  visible: boolean;
  onClose: () => void;
  /** Workspace permission `manage_finance`. */
  canManageFinance: boolean;
  /** Optional workspace wallets used for live wallet + currency match validation in preview. */
  wallets?: readonly FinanceImportWalletRef[];
  /** Matches device amount-visibility preference; defaults to hidden (`false`). */
  showAmounts?: boolean;
  offline?: boolean;
  locale?: Locale;
  /** File picker/reader callback. Return `null` when user cancels picking. */
  onPickFile: () => Promise<FinancePickedFile | null>;
  /** Saves confirmed parsed rows (exact 7-field JSON-serializable server rows, no BigInt). Never called until user taps confirm. */
  onConfirmImport: (
    rows: readonly MoneyLoverImportRowPayload[]
  ) => Promise<FinanceImportOutcome>;
  /** Optional classifier for server wallet-mismatch rejections. */
  isWalletMismatchError?: (error: unknown) => boolean;
}

const PREVIEW_ROW_SAMPLE_LIMIT = 5;

export function TransactionImportSheet({
  scopeKey,
  visible,
  onClose,
  canManageFinance,
  wallets,
  showAmounts = false,
  offline = false,
  locale = 'en',
  onPickFile,
  onConfirmImport,
  isWalletMismatchError,
}: TransactionImportSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [delimiter, setDelimiter] = useState<MoneyLoverDelimiter>('\t');
  const [pickedFile, setPickedFile] = useState<FinancePickedFile | null>(null);
  const [pickError, setPickError] = useState(false);
  const [serverWalletMismatch, setServerWalletMismatch] = useState(false);
  const [uncertain, setUncertain] = useState(false);
  const [outcome, setOutcome] = useState<FinanceImportOutcome | null>(null);
  const [submittedRows, setSubmittedRows] = useState<
    readonly MoneyLoverParsedRow[]
  >([]);

  const generationRef = useRef(0);
  const prevScopeRef = useRef(scopeKey);
  const submittedOnceRef = useRef(false);
  const onPickFileRef = useRef(onPickFile);
  onPickFileRef.current = onPickFile;
  const onConfirmImportRef = useRef(onConfirmImport);
  onConfirmImportRef.current = onConfirmImport;

  const resetAll = useCallback(() => {
    generationRef.current += 1;
    submittedOnceRef.current = false;
    setDelimiter('\t');
    setPickedFile(null);
    setPickError(false);
    setServerWalletMismatch(false);
    setUncertain(false);
    setOutcome(null);
    setSubmittedRows([]);
  }, []);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    resetAll();
    if (visible) {
      onClose();
    }
  }, [onClose, resetAll, scopeKey, visible]);

  useEffect(() => {
    if (!visible) {
      resetAll();
    }
  }, [resetAll, visible]);

  const pickLock = useSubmitLock();
  const importLock = useSubmitLock();
  const locked =
    importLock.isLocked ||
    outcome !== null ||
    uncertain ||
    submittedOnceRef.current;

  const delimiterOptions = useMemo<
    readonly SelectOption<MoneyLoverDelimiter>[]
  >(
    () => [
      { value: '\t', label: m.financeImportTab },
      { value: ',', label: m.financeImportComma },
      { value: ';', label: m.financeImportSemicolon },
    ],
    [m.financeImportComma, m.financeImportSemicolon, m.financeImportTab]
  );

  useEffect(() => {
    setServerWalletMismatch(false);
  }, [wallets, pickedFile]);

  const fileName = pickedFile?.name ?? null;
  const parsed = useMemo(
    () =>
      pickedFile
        ? parseMoneyLoverImport(pickedFile.content, delimiter, {
            byteLength: pickedFile.byteLength,
            wallets,
          })
        : null,
    [delimiter, pickedFile, wallets]
  );

  const handleDelimiterChange = useCallback(
    (next: MoneyLoverDelimiter) => {
      if (pickLock.isLocked || locked) return;
      generationRef.current += 1;
      setDelimiter(next);
      setPickedFile(null);
      setPickError(false);
      setServerWalletMismatch(false);
    },
    [locked, pickLock.isLocked]
  );

  const handlePickFile = useCallback(() => {
    if (!canManageFinance || locked) return;
    pickLock.run(async () => {
      const generation = ++generationRef.current;
      setPickError(false);
      setServerWalletMismatch(false);
      try {
        const picked = await onPickFileRef.current();
        if (generationRef.current !== generation || picked === null) return;
        setPickedFile(picked);
      } catch {
        if (generationRef.current !== generation) return;
        setPickedFile(null);
        setPickError(true);
      }
    });
  }, [canManageFinance, locked, pickLock]);

  const validRows = parsed?.validRows ?? [];
  const invalidRows = parsed?.invalidRows ?? [];
  const hasWalletMismatch =
    serverWalletMismatch || Boolean(parsed?.hasWalletMismatch);

  const canConfirm =
    canManageFinance &&
    !offline &&
    !locked &&
    !pickLock.isLocked &&
    !hasWalletMismatch &&
    parsed?.fileError === null &&
    // Saving only the readable rows would double them when the person imports
    // the corrected file again.
    invalidRows.length === 0 &&
    validRows.length > 0;

  const handleConfirm = useCallback(() => {
    if (!canConfirm || submittedOnceRef.current) return;
    submittedOnceRef.current = true;
    importLock.run(async () => {
      const generation = generationRef.current;
      const rowsToSave = validRows;
      setSubmittedRows(rowsToSave);
      setServerWalletMismatch(false);
      try {
        const result = await onConfirmImportRef.current(
          rowsToSave.map(toMoneyLoverApiRow)
        );
        if (generationRef.current !== generation) return;
        setOutcome(result);
      } catch (error: unknown) {
        if (generationRef.current !== generation) return;
        if (isWalletMismatchError?.(error)) {
          submittedOnceRef.current = false;
          setServerWalletMismatch(true);
          return;
        }
        setUncertain(true);
      }
    });
  }, [canConfirm, importLock, isWalletMismatchError, validRows]);

  const reasonLabel = (reason: MoneyLoverRowErrorReason): string => {
    switch (reason) {
      case 'columns':
        return m.financeImportReasonColumns;
      case 'date':
        return m.financeImportReasonDate;
      case 'category':
        return m.financeImportReasonCategory;
      case 'amount':
        return m.financeImportReasonAmount;
      case 'currency':
        return m.financeImportReasonCurrency;
      case 'wallet':
        return m.financeImportReasonWallet;
      case 'wallet-mismatch':
        return m.financeImportReasonWalletMismatch;
    }
  };

  const fileErrorLabel = (error: MoneyLoverFileError): string => {
    switch (error) {
      case 'too-large':
        return m.financeImportErrorTooLarge;
      case 'too-many-rows':
        return m.financeImportErrorTooManyRows;
      case 'invalid-header':
        return m.financeImportErrorHeader;
      case 'malformed-quotes':
        return m.financeImportErrorQuotes;
      case 'empty':
        return m.financeImportInvalid;
    }
  };

  const savedRowsSummary = useMemo(() => {
    if (!outcome) return null;
    return resolveSavedRowNumbers(submittedRows, outcome);
  }, [outcome, submittedRows]);

  const renderBody = () => {
    if (!canManageFinance) {
      return (
        <EmptyState
          testID="finance-import-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.financeNoAccessTitle}
          description={m.financeNoAccessBody}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="finance-import-offline-banner"
            tone="offline"
            title={m.financeOfflineTitle}
            description={m.financeOfflineBody}
          />
        ) : null}

        {!locked ? (
          <>
            <Text variant="body-sm" tone="muted">
              {m.financeImportHelp}
            </Text>

            <Select<MoneyLoverDelimiter>
              testID="finance-import-delimiter"
              label={m.financeImportDelimiter}
              placeholder={m.financeImportDelimiterPlaceholder}
              closeLabel={m.commonClose}
              value={delimiter}
              options={delimiterOptions}
              disabled={pickLock.isLocked}
              onChange={handleDelimiterChange}
            />

            <Button
              testID="finance-import-pick-file"
              label={fileName ?? m.financeImportPickFile}
              variant="secondary"
              icon="document-attach-outline"
              loading={pickLock.isLocked}
              disabled={pickLock.isLocked}
              fullWidth
              onPress={handlePickFile}
            />
          </>
        ) : fileName ? (
          <Text
            testID="finance-import-selected-file"
            variant="small"
            tone="muted"
          >
            {fileName}
          </Text>
        ) : null}

        {pickLock.isLocked || importLock.isLocked ? (
          <SkeletonRows count={2} loadingLabel={m.commonLoading} />
        ) : null}

        {pickError ? (
          <Banner
            testID="finance-import-pick-error"
            tone="error"
            title={m.financeImportInvalid}
          />
        ) : null}

        {parsed?.fileError ? (
          <Banner
            testID="finance-import-file-error"
            tone="error"
            title={fileErrorLabel(parsed.fileError)}
          />
        ) : null}

        {hasWalletMismatch ? (
          <Banner
            testID="finance-import-wallet-mismatch"
            tone="error"
            title={m.financeImportWalletMismatch}
          />
        ) : null}

        {uncertain ? (
          <Banner
            testID="finance-import-uncertain"
            tone="error"
            title={m.financeImportUnconfirmed}
          />
        ) : null}

        {outcome ? (
          <View
            testID="finance-import-outcome"
            style={{ gap: theme.space['2'] }}
          >
            <Banner
              testID="finance-import-result-banner"
              tone={outcome.errors === 0 ? 'success' : 'warning'}
              title={formatMessage(
                m.financeImportResult,
                { imported: outcome.imported, total: outcome.total },
                locale
              )}
              description={
                outcome.errors > 0 ? m.financeImportUnconfirmed : undefined
              }
            />
            {outcome.errors > 0 &&
            ((savedRowsSummary && savedRowsSummary.length > 0) ||
              outcome.imported === 0 ||
              (outcome.failedRows && outcome.failedRows.length > 0)) ? (
              <Card testID="finance-import-partial-details">
                <View style={{ gap: theme.space['2'] }}>
                  {savedRowsSummary && savedRowsSummary.length > 0 ? (
                    <Text variant="ui-sm">
                      {formatMessage(
                        m.financeImportSavedRows,
                        { rows: savedRowsSummary.join(', ') },
                        locale
                      )}
                    </Text>
                  ) : outcome.imported === 0 ? (
                    <Text variant="ui-sm">{m.financeImportNoSavedRows}</Text>
                  ) : null}
                  {outcome.failedRows && outcome.failedRows.length > 0 ? (
                    <View style={{ gap: theme.space['1'] }}>
                      <Text variant="label" tone="muted">
                        {m.financeImportFailedRowsTitle}
                      </Text>
                      {outcome.failedRows.map((failed) => (
                        <Text
                          key={failed.rowNumber}
                          testID={`finance-import-failed-row-${failed.rowNumber}`}
                          variant="body-sm"
                          tone="destructive"
                        >
                          {formatMessage(
                            m.financeImportRowItem,
                            {
                              row: failed.rowNumber,
                              reason:
                                failed.reason ?? m.commonSomethingWentWrong,
                            },
                            locale
                          )}
                        </Text>
                      ))}
                    </View>
                  ) : null}
                </View>
              </Card>
            ) : null}
          </View>
        ) : null}

        {!locked &&
        parsed &&
        parsed.fileError === null &&
        validRows.length > 0 ? (
          <Section
            title={formatMessage(
              m.financeImportPreview,
              { count: validRows.length },
              locale
            )}
          >
            <View testID="finance-import-preview-card">
              {parsed.totalsByCurrency.map((summary, idx) => {
                const formatted = showAmounts
                  ? formatMinorMoney(summary.netMinor, summary.currency, {
                      signed: true,
                      showAmounts: true,
                    })
                  : MASKED_AMOUNT;
                return (
                  <ListRow
                    key={summary.currency}
                    testID={`finance-import-currency-total-${summary.currency}`}
                    title={`${m.financeImportPreviewTotals} (${summary.currency})`}
                    divider={
                      idx < parsed.totalsByCurrency.length - 1 ||
                      validRows.length > 0
                    }
                    trailing={
                      <Text
                        variant="numeric"
                        accessibilityLabel={
                          showAmounts ? formatted : m.financeHiddenAmount
                        }
                      >
                        {formatted}
                      </Text>
                    }
                  />
                );
              })}

              {validRows.slice(0, PREVIEW_ROW_SAMPLE_LIMIT).map((row, idx) => {
                const formattedAmount = showAmounts
                  ? formatMinorMoney(row.minor, row.currency, {
                      signed: true,
                      showAmounts: true,
                    })
                  : MASKED_AMOUNT;
                return (
                  <ListRow
                    key={row.rowNumber}
                    testID={`finance-import-preview-row-${row.rowNumber}`}
                    title={row.category}
                    subtitle={`${row.date} · ${row.wallet}`}
                    divider={
                      idx <
                      Math.min(validRows.length, PREVIEW_ROW_SAMPLE_LIMIT) - 1
                    }
                    trailing={
                      <Text
                        variant="numeric"
                        accessibilityLabel={
                          showAmounts ? formattedAmount : m.financeHiddenAmount
                        }
                      >
                        {formattedAmount}
                      </Text>
                    }
                  />
                );
              })}
            </View>
          </Section>
        ) : null}

        {parsed && invalidRows.length > 0 ? (
          <Section
            title={formatMessage(
              m.financeImportUnreadableRowsTitle,
              { count: invalidRows.length },
              locale
            )}
          >
            <View
              testID="finance-import-invalid-rows"
              style={[
                styles.invalidList,
                { padding: theme.space['3'], gap: theme.space['1.5'] },
              ]}
            >
              {invalidRows.map((issue) => (
                <Text
                  key={`${issue.rowNumber}-${issue.reason}`}
                  testID={`finance-import-invalid-row-${issue.rowNumber}`}
                  variant="body-sm"
                  tone="destructive"
                >
                  {formatMessage(
                    m.financeImportRowItem,
                    { row: issue.rowNumber, reason: reasonLabel(issue.reason) },
                    locale
                  )}
                </Text>
              ))}
            </View>
          </Section>
        ) : null}
      </View>
    );
  };

  const renderFooter = () => {
    if (!canManageFinance) return undefined;
    return (
      <Button
        testID="finance-import-confirm"
        label={m.financeImportConfirm}
        variant="primary"
        loading={importLock.isLocked}
        disabled={!canConfirm}
        fullWidth
        onPress={handleConfirm}
      />
    );
  };

  return (
    <Sheet
      testID="finance-import-sheet"
      visible={visible}
      onClose={onClose}
      title={m.financeImportMoneyLover}
      closeLabel={m.commonClose}
      dismissDisabled={importLock.isLocked || pickLock.isLocked}
      footer={renderFooter()}
    >
      {renderBody()}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  invalidList: {
    width: '100%',
  },
});
