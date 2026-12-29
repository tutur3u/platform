import React, { useEffect, useMemo, useState } from 'react';
import { FlatList, Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  EmptyState,
  ListRow,
  SearchField,
  Sheet,
  Tabs,
  Text,
  useTheme,
} from '../../ui';
import {
  filterSupportedCurrencies,
  filterWalletIcons,
  filterWalletImages,
  WALLET_BANK_IMAGES,
  WALLET_MOBILE_IMAGES,
} from './walletCatalog';
import type { WalletImageCategory } from './walletTypes';

export interface CurrencyPickerSheetProps {
  scopeKey: string;
  visible: boolean;
  selectedCode: string;
  locale?: Locale;
  onSelect: (currencyCode: string) => void;
  onClose: () => void;
}

export function CurrencyPickerSheet({
  scopeKey,
  visible,
  selectedCode,
  locale = 'en',
  onSelect,
  onClose,
}: CurrencyPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setQuery('');
  }, [scopeKey, visible]);

  const normalizedSelected = selectedCode.trim().toUpperCase();
  const filtered = useMemo(() => filterSupportedCurrencies(query), [query]);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.financeWalletSelectCurrency}
      closeLabel={m.commonClose}
      scrollable={false}
      testID="wallet-currency-picker-sheet"
      footer={
        <Button
          testID="wallet-currency-picker-cancel"
          label={m.commonCancel}
          variant="outline"
          onPress={onClose}
          fullWidth
        />
      }
    >
      <View style={[styles.content, { gap: theme.space['3'] }]}>
        <SearchField
          testID="wallet-currency-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.financeWalletSearchCurrency}
          clearLabel={m.commonClearSearch}
        />
        {filtered.length === 0 ? (
          <EmptyState
            icon="search-outline"
            title={m.commonNoSearchResults}
            actionLabel={m.commonClearSearch}
            onAction={() => setQuery('')}
          />
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.code}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            renderItem={({ item, index }) => {
              const isSelected = item.code === normalizedSelected;
              return (
                <ListRow
                  testID={`wallet-currency-option-${item.code}`}
                  title={item.code}
                  subtitle={item.name}
                  selected={isSelected}
                  divider={index < filtered.length - 1}
                  trailing={
                    isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : undefined
                  }
                  onPress={() => onSelect(item.code)}
                />
              );
            }}
          />
        )}
      </View>
    </Sheet>
  );
}

export interface WalletImagePickerSheetProps {
  scopeKey: string;
  visible: boolean;
  initialImageSrc: string | null;
  locale?: Locale;
  onSelect: (imageSrc: string | null) => void;
  onClose: () => void;
}

export function WalletImagePickerSheet({
  scopeKey,
  visible,
  initialImageSrc,
  locale = 'en',
  onSelect,
  onClose,
}: WalletImagePickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const initialTab: WalletImageCategory = initialImageSrc?.startsWith('mobile/')
    ? 'mobile'
    : 'bank';
  const [tab, setTab] = useState<WalletImageCategory>(initialTab);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setTab(initialImageSrc?.startsWith('mobile/') ? 'mobile' : 'bank');
    setQuery('');
  }, [scopeKey, visible, initialImageSrc]);

  const source = tab === 'bank' ? WALLET_BANK_IMAGES : WALLET_MOBILE_IMAGES;
  const filtered = useMemo(
    () => filterWalletImages(source, query),
    [source, query]
  );

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.financeWalletPickImage}
      closeLabel={m.commonClose}
      scrollable={false}
      testID="wallet-image-picker-sheet"
      footer={
        initialImageSrc ? (
          <Button
            testID="wallet-image-picker-clear"
            label={m.financeWalletClearImage}
            variant="outline"
            onPress={() => onSelect(null)}
            fullWidth
          />
        ) : undefined
      }
    >
      <View style={[styles.content, { gap: theme.space['3'] }]}>
        <Tabs<WalletImageCategory>
          testID="wallet-image-tabs"
          value={tab}
          onChange={(next) => {
            setTab(next);
            setQuery('');
          }}
          items={[
            { key: 'bank', label: m.financeWalletBankTab },
            { key: 'mobile', label: m.financeWalletMobileTab },
          ]}
        />
        <SearchField
          testID="wallet-image-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.financeWalletSearchImage}
          clearLabel={m.commonClearSearch}
        />
        <Text variant="small" tone="muted" testID="wallet-image-count">
          {formatMessage(
            m.financeWalletImageCount,
            { count: filtered.length },
            locale
          )}
        </Text>
        {filtered.length === 0 ? (
          <EmptyState
            icon="search-outline"
            title={m.financeNoSearchResults}
            actionLabel={query.length > 0 ? m.commonClearSearch : undefined}
            onAction={query.length > 0 ? () => setQuery('') : undefined}
          />
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.imageSrc}
            numColumns={2}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            columnWrapperStyle={{ gap: theme.space['2'] }}
            contentContainerStyle={{ gap: theme.space['2'] }}
            renderItem={({ item }) => {
              const isSelected = initialImageSrc === item.imageSrc;
              return (
                <Pressable
                  testID={`wallet-image-option-${item.id}`}
                  accessibilityRole="radio"
                  accessibilityLabel={item.name}
                  accessibilityState={{ selected: isSelected }}
                  onPress={() => onSelect(item.imageSrc)}
                  style={({ pressed }) => [
                    styles.tile,
                    {
                      minHeight: theme.mobile.touchTarget,
                      paddingHorizontal: theme.space['3'],
                      paddingVertical: theme.space['2'],
                      borderRadius: theme.radius.md,
                      borderColor: isSelected
                        ? theme.colors.primary
                        : theme.colors.border,
                      backgroundColor: isSelected
                        ? theme.colors.accent
                        : pressed
                          ? theme.colors.hover
                          : theme.colors.surface,
                    },
                  ]}
                >
                  <Ionicons
                    name={
                      tab === 'bank'
                        ? 'business-outline'
                        : 'phone-portrait-outline'
                    }
                    size={18}
                    color={
                      isSelected
                        ? theme.colors.primary
                        : theme.colors.mutedForeground
                    }
                    accessible={false}
                    importantForAccessibility="no"
                  />
                  <Text
                    variant="ui-sm"
                    tone={isSelected ? 'primary' : 'default'}
                    numberOfLines={1}
                    style={styles.tileLabel}
                  >
                    {item.name}
                  </Text>
                </Pressable>
              );
            }}
          />
        )}
      </View>
    </Sheet>
  );
}

export interface WalletIconPickerSheetProps {
  scopeKey: string;
  visible: boolean;
  selectedIcon: string | null;
  locale?: Locale;
  onSelect: (iconName: string | null) => void;
  onClose: () => void;
}

export function WalletIconPickerSheet({
  scopeKey,
  visible,
  selectedIcon,
  locale = 'en',
  onSelect,
  onClose,
}: WalletIconPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const [query, setQuery] = useState('');

  useEffect(() => {
    setQuery('');
  }, [scopeKey, visible]);

  const filtered = useMemo(() => filterWalletIcons(query), [query]);

  return (
    <Sheet
      visible={visible}
      onClose={onClose}
      title={m.financeSelectIcon}
      closeLabel={m.commonClose}
      scrollable={false}
      testID="wallet-icon-picker-sheet"
      footer={
        selectedIcon ? (
          <Button
            testID="wallet-icon-picker-clear"
            label={m.financeWalletClearIcon}
            variant="outline"
            onPress={() => onSelect(null)}
            fullWidth
          />
        ) : undefined
      }
    >
      <View style={[styles.content, { gap: theme.space['3'] }]}>
        <SearchField
          testID="wallet-icon-search"
          value={query}
          onChangeText={setQuery}
          placeholder={m.financeSearchIcons}
          clearLabel={m.commonClearSearch}
        />
        {filtered.length === 0 ? (
          <EmptyState
            icon="search-outline"
            title={m.financeNoIconsFound}
            actionLabel={query.length > 0 ? m.commonClearSearch : undefined}
            onAction={query.length > 0 ? () => setQuery('') : undefined}
          />
        ) : (
          <FlatList
            data={filtered}
            keyExtractor={(item) => item.key}
            keyboardShouldPersistTaps="handled"
            style={styles.list}
            renderItem={({ item, index }) => {
              const isSelected = selectedIcon === item.key;
              return (
                <ListRow
                  testID={`wallet-icon-option-${item.key}`}
                  title={item.label}
                  leadingIcon={item.iconName}
                  selected={isSelected}
                  divider={index < filtered.length - 1}
                  trailing={
                    isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : undefined
                  }
                  onPress={() => onSelect(item.key)}
                />
              );
            }}
          />
        )}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: {
    maxHeight: 420,
  },
  list: {
    flexGrow: 0,
  },
  tile: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderWidth: 1,
  },
  tileLabel: {
    flex: 1,
  },
});
