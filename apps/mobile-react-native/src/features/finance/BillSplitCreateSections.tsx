import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import { moneyAccessibilityLabel } from '../../logic/finance/decimal';
import {
  Badge,
  Banner,
  Checkbox,
  ListRow,
  Section,
  Text,
  TextField,
  useTheme,
} from '../../ui';
import { FinanceAmountField } from './FinanceAmountField';
import {
  BILL_SPLIT_AMOUNT_MAX_LENGTH,
  formatBasisPoints,
  formatBillSplitMinor,
  type ExactShareValidationResult,
  type PercentageShareValidationResult,
} from './splitLogic';
import type {
  BillSplitAllocationKind,
  BillSplitComputedShare,
  BillSplitLedger,
  BillSplitPersonKind,
} from './splitTypes';

export interface SelectedSplitPerson {
  readonly id: string;
  readonly directoryId: string;
  readonly name: string;
  readonly kind: BillSplitPersonKind;
}

export interface BillSplitCreatePeopleSectionProps {
  enabled: boolean;
  locale: Locale;
  people: readonly SelectedSplitPerson[];
  excludedIds: ReadonlySet<string>;
  payerId: string | null;
  disabled: boolean;
  submitted: boolean;
  onSelectPayer: (personId: string) => void;
  onToggleInclude: (personId: string, included: boolean) => void;
}

export function BillSplitCreatePeopleSection({
  enabled,
  locale,
  people,
  excludedIds,
  payerId,
  disabled,
  submitted,
  onSelectPayer,
  onToggleInclude,
}: BillSplitCreatePeopleSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  if (!enabled || people.length === 0) return null;

  const includedCount = people.filter((p) => !excludedIds.has(p.id)).length;

  return (
    <>
      <Section>
        {people.map((person, index) => {
          const isIncluded = !excludedIds.has(person.id);
          const isPayer = payerId === person.id;
          return (
            <View
              key={person.id}
              style={[
                styles.splitRow,
                {
                  borderBottomWidth:
                    index < people.length - 1 ? StyleSheet.hairlineWidth : 0,
                  borderBottomColor: theme.colors.border,
                },
              ]}
            >
              <View style={styles.splitRowMain}>
                <ListRow
                  testID={`bill-split-person-row-${person.id}`}
                  title={person.name}
                  subtitle={isPayer ? m.financeBillSplitPayer : undefined}
                  disabled={disabled}
                  onPress={() => onSelectPayer(person.id)}
                />
              </View>
              <View style={{ paddingRight: theme.space['4'] }}>
                <Checkbox
                  testID={`bill-split-person-include-${person.id}`}
                  checked={isIncluded}
                  disabled={disabled}
                  accessibilityLabel={formatMessage(
                    m.financeBillSplitIncludeParticipant,
                    { name: person.name },
                    locale
                  )}
                  onChange={(checked) => onToggleInclude(person.id, checked)}
                />
              </View>
            </View>
          );
        })}
      </Section>
      {submitted && includedCount === 0 ? (
        <Banner
          testID="bill-split-no-attendees"
          tone="error"
          title={m.financeBillSplitNeedAttendees}
        />
      ) : null}
    </>
  );
}

export interface BillSplitCreateSharesSectionProps {
  enabled: boolean;
  locale: Locale;
  currency: string;
  minorDigits?: number;
  allocation: BillSplitAllocationKind;
  includedPeople: readonly SelectedSplitPerson[];
  exactInputs: Readonly<Record<string, string>>;
  percentInputs: Readonly<Record<string, string>>;
  exactInvalidIds: readonly string[];
  percentInvalidIds: readonly string[];
  activeComputedShares: readonly BillSplitComputedShare[];
  showAmounts: boolean;
  disabled: boolean;
  submitted: boolean;
  nameOf: (id: string) => string;
  onChangeExact: (personId: string, value: string) => void;
  onChangePercent: (personId: string, value: string) => void;
}

export function BillSplitCreateSharesSection({
  enabled,
  locale,
  currency,
  minorDigits,
  allocation,
  includedPeople,
  exactInputs,
  percentInputs,
  exactInvalidIds,
  percentInvalidIds,
  activeComputedShares,
  showAmounts,
  disabled,
  submitted,
  nameOf,
  onChangeExact,
  onChangePercent,
}: BillSplitCreateSharesSectionProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  if (!enabled) return null;

  const formatWithA11y = (minor: bigint) => {
    const formatted = formatBillSplitMinor(minor, currency, minorDigits, {
      showAmounts,
    });
    const a11y = moneyAccessibilityLabel(formatted, {
      showAmounts,
      hiddenLabel: m.financeHiddenAmount,
      unreadableLabel: m.financeUnreadableAmount,
    });
    return { formatted, a11y };
  };

  return (
    <>
      {allocation === 'exact'
        ? includedPeople.map((person) => {
            const shareLabel = formatMessage(
              m.financeBillSplitExactShare,
              { name: person.name, currency },
              locale
            );
            const isInvalid = submitted && exactInvalidIds.includes(person.id);
            return (
              <FinanceAmountField
                key={`exact-${person.id}`}
                testID={`bill-split-exact-share-${person.id}`}
                label={shareLabel}
                placeholder={m.financeBillSplitAmountPlaceholder}
                value={exactInputs[person.id] ?? ''}
                showAmounts={showAmounts}
                editable={!disabled}
                accessibilityLabel={
                  showAmounts
                    ? shareLabel
                    : `${shareLabel}, ${m.financeHiddenAmount}`
                }
                errorText={
                  isInvalid ? m.financeBillSplitInvalidShare : undefined
                }
                onChangeText={(next) =>
                  onChangeExact(
                    person.id,
                    next.slice(0, BILL_SPLIT_AMOUNT_MAX_LENGTH)
                  )
                }
              />
            );
          })
        : null}

      {allocation === 'percentage'
        ? includedPeople.map((person) => {
            const pctLabel = formatMessage(
              m.financeBillSplitPercentageShare,
              { name: person.name },
              locale
            );
            const isInvalid =
              submitted && percentInvalidIds.includes(person.id);
            return (
              <TextField
                key={`pct-${person.id}`}
                testID={`bill-split-percent-share-${person.id}`}
                label={pctLabel}
                placeholder={m.financeBillSplitAmountPlaceholder}
                value={percentInputs[person.id] ?? ''}
                editable={!disabled}
                keyboardType="numbers-and-punctuation"
                maxLength={BILL_SPLIT_AMOUNT_MAX_LENGTH}
                errorText={
                  isInvalid ? m.financeBillSplitInvalidShare : undefined
                }
                onChangeText={(next) => onChangePercent(person.id, next)}
              />
            );
          })
        : null}

      {activeComputedShares.length > 0 ? (
        <Section title={m.financeBillSplitShareLabel}>
          {activeComputedShares.map((share, index) => {
            const { formatted, a11y } = formatWithA11y(share.amountMinor);
            const remainderUnitText = share.carriesRemainder
              ? showAmounts
                ? formatMessage(
                    m.financeBillSplitLeftoverUnit,
                    {
                      amount: formatBillSplitMinor(
                        share.remainderMinor,
                        currency,
                        minorDigits,
                        { showAmounts: true }
                      ),
                    },
                    locale
                  )
                : m.financeBillSplitLeftoverUnitHidden
              : undefined;
            return (
              <ListRow
                key={`computed-${share.participantId}`}
                testID={`bill-split-computed-share-${share.participantId}`}
                title={nameOf(share.participantId)}
                subtitle={remainderUnitText}
                divider={index < activeComputedShares.length - 1}
                accessibilityLabel={`${nameOf(share.participantId)}, ${a11y}${remainderUnitText ? `, ${remainderUnitText}` : ''}`}
                trailing={
                  <View
                    style={[styles.shareTrailing, { gap: theme.space['1'] }]}
                  >
                    <Text variant="numeric" accessibilityLabel={a11y}>
                      {formatted}
                    </Text>
                    {share.carriesRemainder ? (
                      <Badge
                        testID={`bill-split-remainder-badge-${share.participantId}`}
                        label={
                          showAmounts
                            ? `+${formatBillSplitMinor(share.remainderMinor, currency, minorDigits, { showAmounts: true })}`
                            : '+1'
                        }
                        tone="orange"
                        calm
                      />
                    ) : null}
                  </View>
                }
              />
            );
          })}
        </Section>
      ) : null}
    </>
  );
}

export interface BillSplitCreatePreviewSectionProps {
  enabled: boolean;
  locale: Locale;
  currency: string;
  minorDigits?: number;
  preview: BillSplitLedger | null;
  showAmounts: boolean;
  nameOf: (id: string) => string;
}

export function BillSplitCreatePreviewSection({
  enabled,
  locale,
  currency,
  minorDigits,
  preview,
  showAmounts,
  nameOf,
}: BillSplitCreatePreviewSectionProps) {
  const m = getMessages(locale);
  if (!enabled || !preview) return null;

  return (
    <Section title={m.financeBillSplitBalances}>
      {preview.balances.map((row, index) => {
        const formatted = formatBillSplitMinor(
          row.amountMinor,
          currency,
          minorDigits,
          { signed: true, showAmounts }
        );
        const a11y = moneyAccessibilityLabel(formatted, {
          showAmounts,
          hiddenLabel: m.financeHiddenAmount,
          unreadableLabel: m.financeUnreadableAmount,
        });
        const remainderLabel = row.carriesRemainder
          ? showAmounts
            ? formatMessage(
                m.financeBillSplitLeftoverUnit,
                {
                  amount: formatBillSplitMinor(
                    row.remainderMinor ?? 1n,
                    currency,
                    minorDigits,
                    { showAmounts: true }
                  ),
                },
                locale
              )
            : m.financeBillSplitLeftoverUnitHidden
          : undefined;
        return (
          <ListRow
            key={`preview-${row.participantId}`}
            testID={`bill-split-preview-balance-${row.participantId}`}
            title={nameOf(row.participantId)}
            subtitle={remainderLabel}
            divider={index < preview.balances.length - 1}
            accessibilityLabel={`${nameOf(row.participantId)}, ${a11y}`}
            trailing={
              <Text
                variant="numeric"
                tone={
                  row.amountMinor > 0n
                    ? 'green'
                    : row.amountMinor < 0n
                      ? 'destructive'
                      : 'default'
                }
                accessibilityLabel={a11y}
              >
                {formatted}
              </Text>
            }
          />
        );
      })}
    </Section>
  );
}

export function formatBillSplitMismatchMessage(params: {
  readonly locale: Locale;
  readonly currency: string;
  readonly minorDigits: number;
  readonly allocation: BillSplitAllocationKind;
  readonly parsedTotalMinor: bigint | null;
  readonly includedCount: number;
  readonly exactValidation: ExactShareValidationResult | null;
  readonly percentValidation: PercentageShareValidationResult | null;
  readonly showAmounts: boolean;
}): string | null {
  const {
    locale,
    currency,
    minorDigits,
    allocation,
    parsedTotalMinor,
    includedCount,
    exactValidation,
    percentValidation,
    showAmounts,
  } = params;
  if (parsedTotalMinor === null || includedCount === 0) return null;
  const m = getMessages(locale);

  if (allocation === 'exact' && exactValidation && !exactValidation.ok) {
    if (exactValidation.invalidIds.length > 0) {
      return m.financeBillSplitExactTotal;
    }
    if (!showAmounts) {
      return `${m.financeBillSplitExactMismatchHidden} ${m.financeBillSplitExactTotal}`;
    }
    const absDiff =
      exactValidation.diffMinor < 0n
        ? -exactValidation.diffMinor
        : exactValidation.diffMinor;
    const diffFormatted = formatBillSplitMinor(absDiff, currency, minorDigits, {
      showAmounts: true,
    });
    const detail =
      exactValidation.diffMinor < 0n
        ? formatMessage(
            m.financeBillSplitExactShortBy,
            { amount: diffFormatted },
            locale
          )
        : formatMessage(
            m.financeBillSplitExactOverBy,
            { amount: diffFormatted },
            locale
          );
    return `${detail}. ${m.financeBillSplitExactTotal}`;
  }

  if (
    allocation === 'percentage' &&
    percentValidation &&
    !percentValidation.ok
  ) {
    if (percentValidation.invalidIds.length > 0) {
      return m.financeBillSplitPercentageTotal;
    }
    const absBp =
      percentValidation.diffBasisPoints < 0n
        ? -percentValidation.diffBasisPoints
        : percentValidation.diffBasisPoints;
    const pctFormatted = formatBasisPoints(absBp);
    const detail =
      percentValidation.diffBasisPoints < 0n
        ? formatMessage(
            m.financeBillSplitPercentageShortBy,
            { percent: pctFormatted },
            locale
          )
        : formatMessage(
            m.financeBillSplitPercentageOverBy,
            { percent: pctFormatted },
            locale
          );
    return `${detail}. ${m.financeBillSplitPercentageTotal}`;
  }

  return null;
}

const styles = StyleSheet.create({
  splitRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  splitRowMain: {
    flex: 1,
  },
  shareTrailing: {
    alignItems: 'flex-end',
  },
});
