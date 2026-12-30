import React, { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  IconButton,
  Select,
  Text,
  TextField,
  useTheme,
  type SelectOption,
} from '../../ui';
import { parseLocalizedDecimal, parseLocalizedMoneyNumber } from './formatters';
import type { InventoryOption, InventoryProductStockInput } from './types';

export interface ParseInventoryStockRowsOptions {
  allowFractional?: boolean;
  locale?: Locale;
  currency?: string;
}

export function parseInventoryStockRows(
  rows: readonly StockDraftRow[],
  messages: {
    validationError: string;
    priceRequired: string;
    wholeNumber: string;
    numberInvalid?: string;
  },
  options: ParseInventoryStockRowsOptions = {}
):
  | { rows: InventoryProductStockInput[]; error: null }
  | { rows: null; error: string } {
  const { allowFractional = false, locale = 'en', currency = 'USD' } = options;
  const invalidMessage = messages.numberInvalid ?? messages.validationError;
  const parsed: InventoryProductStockInput[] = [];

  for (const row of rows) {
    if (!row.warehouseId || !row.unitId) {
      return { rows: null, error: messages.validationError };
    }

    const priceTrim = row.price.trim();
    if (priceTrim.length === 0) {
      return { rows: null, error: messages.priceRequired };
    }
    const priceValue = parseLocalizedMoneyNumber(priceTrim, currency, locale);
    if (priceValue === null || priceValue < 0) {
      return { rows: null, error: invalidMessage };
    }

    const amountTrim = row.amount.trim();
    const amountValue =
      amountTrim.length === 0
        ? null
        : parseLocalizedDecimal(amountTrim, locale);
    if (amountTrim.length > 0) {
      if (amountValue === null || amountValue < 0) {
        return { rows: null, error: invalidMessage };
      }
      if (!allowFractional && !Number.isInteger(amountValue)) {
        return { rows: null, error: messages.wholeNumber };
      }
    }

    const minTrim = row.minAmount.trim();
    const normalizedMinTrim = minTrim.length === 0 ? '0' : minTrim;
    const minValue = parseLocalizedDecimal(normalizedMinTrim, locale);
    if (minValue === null || minValue < 0) {
      return { rows: null, error: invalidMessage };
    }
    if (!allowFractional && !Number.isInteger(minValue)) {
      return { rows: null, error: messages.wholeNumber };
    }

    parsed.push({
      warehouseId: row.warehouseId,
      unitId: row.unitId,
      amount: amountValue,
      minAmount: minValue,
      price: priceValue,
    });
  }
  return { rows: parsed, error: null };
}

export interface StockDraftRow {
  key: string;
  warehouseId: string;
  unitId: string;
  amount: string;
  minAmount: string;
  price: string;
}

export interface InventoryStockRowsEditorProps {
  locale?: Locale;
  rows: readonly StockDraftRow[];
  warehouses: readonly InventoryOption[];
  units: readonly InventoryOption[];
  allowFractional?: boolean;
  editable?: boolean;
  onChangeRow: (key: string, patch: Partial<StockDraftRow>) => void;
  onRemoveRow: (key: string) => void;
  onAddRow: () => void;
}

export function InventoryStockRowsEditor({
  locale = 'en',
  rows,
  warehouses,
  units,
  allowFractional = false,
  editable = true,
  onChangeRow,
  onRemoveRow,
  onAddRow,
}: InventoryStockRowsEditorProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const warehouseOptions = useMemo<readonly SelectOption<string>[]>(
    () => warehouses.map((w) => ({ value: w.id, label: w.name })),
    [warehouses]
  );
  const unitOptions = useMemo<readonly SelectOption<string>[]>(
    () => units.map((u) => ({ value: u.id, label: u.name })),
    [units]
  );

  const quantityKeyboard = allowFractional ? 'decimal-pad' : 'number-pad';

  return (
    <View
      style={{ gap: theme.space['2'] }}
      testID="inventory-editor-stock-section"
    >
      <Text variant="label" tone="muted">
        {m.inventoryProductInventory}
      </Text>
      {rows.map((row, idx) => (
        <Card key={row.key} testID={`inventory-stock-row-card-${idx}`}>
          <View style={{ gap: theme.space['2'] }}>
            <View style={styles.rowHeader}>
              <Text variant="ui-sm">{`#${idx + 1}`}</Text>
              {editable ? (
                <IconButton
                  icon="trash-outline"
                  variant="destructive"
                  accessibilityLabel={m.commonDelete}
                  onPress={() => onRemoveRow(row.key)}
                  testID={`inventory-stock-row-remove-${idx}`}
                />
              ) : null}
            </View>
            <Select<string>
              label={m.inventoryProductWarehouse}
              value={row.warehouseId || null}
              options={warehouseOptions}
              placeholder={m.inventoryProductWarehouse}
              closeLabel={m.commonClose}
              disabled={!editable}
              onChange={(val) => onChangeRow(row.key, { warehouseId: val })}
              testID={`inventory-stock-row-warehouse-${idx}`}
            />
            <Select<string>
              label={m.inventoryProductUnit}
              value={row.unitId || null}
              options={unitOptions}
              placeholder={m.inventoryProductUnit}
              closeLabel={m.commonClose}
              disabled={!editable}
              onChange={(val) => onChangeRow(row.key, { unitId: val })}
              testID={`inventory-stock-row-unit-${idx}`}
            />
            <TextField
              label={m.inventoryProductAmount}
              value={row.amount}
              editable={editable}
              onChangeText={(val) => onChangeRow(row.key, { amount: val })}
              placeholder={m.inventoryStockUnlimited}
              helperText={m.inventoryStockUnlimitedHint}
              keyboardType={quantityKeyboard}
              testID={`inventory-stock-row-amount-${idx}`}
            />
            <TextField
              label={m.inventoryProductMinAmount}
              value={row.minAmount}
              editable={editable}
              onChangeText={(val) => onChangeRow(row.key, { minAmount: val })}
              placeholder={m.inventoryProductMinAmount}
              keyboardType={quantityKeyboard}
              testID={`inventory-stock-row-min-${idx}`}
            />
            <TextField
              label={m.inventoryProductPrice}
              value={row.price}
              editable={editable}
              onChangeText={(val) => onChangeRow(row.key, { price: val })}
              placeholder={m.inventoryProductPrice}
              keyboardType="decimal-pad"
              testID={`inventory-stock-row-price-${idx}`}
            />
          </View>
        </Card>
      ))}
      {editable ? (
        <Button
          label={m.inventoryProductAddInventoryRow}
          variant="outline"
          icon="add"
          onPress={onAddRow}
          testID="inventory-editor-add-stock-row"
        />
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  rowHeader: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
});
