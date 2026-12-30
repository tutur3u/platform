import React, { useCallback, useMemo } from 'react';
import {
  FlatList,
  Pressable,
  StyleSheet,
  View,
  type ListRenderItemInfo,
} from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  IconButton,
  matchesSearchQuery,
  normalizeSearchText,
  Screen,
  ScreenStateGate,
  SearchField,
  Tabs,
  Text,
  useTheme,
  type ScreenStatus,
  type TabItem,
} from '../../ui';
import type { ContactListFilter, ContactSummary } from './types';

export interface ContactListScreenProps {
  status: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  locale?: Locale;
  activeFilter: ContactListFilter;
  onFilterChange: (filter: ContactListFilter) => void;
  searchQuery: string;
  onSearchChange: (query: string) => void;
  contacts: readonly ContactSummary[];
  canCreate?: boolean;
  onSelectContact: (contact: ContactSummary) => void;
  onCreateContact?: () => void;
  onRetry?: () => void;
  onBack?: () => void;
}

const keyExtractor = (item: ContactSummary) => item.id;

export function ContactListScreen({
  status,
  offline = false,
  errorBanner,
  locale = 'en',
  activeFilter,
  onFilterChange,
  searchQuery,
  onSearchChange,
  contacts,
  canCreate = true,
  onSelectContact,
  onCreateContact,
  onRetry,
  onBack,
}: ContactListScreenProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const tabs: readonly TabItem<ContactListFilter>[] = useMemo(
    () => [
      { key: 'people', label: m.contactsPeople },
      { key: 'archived', label: m.crmArchived },
      { key: 'all', label: m.commonAll },
    ],
    [m.commonAll, m.contactsPeople, m.crmArchived]
  );

  const normalizedQuery = normalizeSearchText(searchQuery);
  const visible = useMemo(() => {
    return contacts.filter((c) => {
      if (activeFilter === 'people' && c.archived) return false;
      if (activeFilter === 'archived' && !c.archived) return false;
      if (!normalizedQuery) return true;
      return matchesSearchQuery(
        [c.fullName, c.displayName, c.email, c.phone],
        searchQuery
      );
    });
  }, [activeFilter, contacts, normalizedQuery, searchQuery]);

  const renderItem = useCallback(
    ({ item }: ListRenderItemInfo<ContactSummary>) => {
      const name =
        item.fullName.trim() ||
        item.displayName.trim() ||
        item.email ||
        item.id;
      const secondary = [item.email, item.phone].filter(Boolean).join(' · ');

      return (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={name}
          onPress={() => onSelectContact(item)}
          testID={`contact-row-${item.id}`}
          style={({ pressed }) => [
            styles.row,
            {
              minHeight: theme.mobile.touchTarget,
              backgroundColor: pressed
                ? theme.colors.hover
                : theme.colors.surface,
              borderColor: theme.colors.border,
              borderRadius: theme.radius.lg,
              padding: theme.space['3'],
              marginBottom: theme.space['2'],
              gap: theme.space['3'],
            },
          ]}
        >
          <Avatar name={name} size={40} />
          <View style={styles.flex}>
            <Text variant="ui" numberOfLines={1}>
              {name}
            </Text>
            {secondary.length > 0 ? (
              <Text variant="small" tone="muted" numberOfLines={1}>
                {secondary}
              </Text>
            ) : null}
          </View>
          <View style={styles.badges}>
            {item.isGuest ? <Badge label={m.crmGuestUser} tone="blue" /> : null}
            {item.archived ? <Badge label={m.crmArchived} tone="gray" /> : null}
          </View>
        </Pressable>
      );
    },
    [
      m.crmArchived,
      m.crmGuestUser,
      onSelectContact,
      theme.colors.border,
      theme.colors.hover,
      theme.colors.surface,
      theme.radius.lg,
      theme.space,
    ]
  );

  const effectiveStatus: ScreenStatus =
    status === 'ready' && visible.length === 0 ? 'empty' : status;

  return (
    <Screen
      title={m.contactsTitle}
      onBack={onBack}
      backLabel={m.navBack}
      headerRight={
        canCreate && onCreateContact ? (
          <IconButton
            icon="person-add-outline"
            accessibilityLabel={m.crmCreateUser}
            onPress={onCreateContact}
            testID="contacts-create"
          />
        ) : null
      }
    >
      <View
        style={{
          paddingHorizontal: theme.mobile.gutter,
          paddingTop: theme.space['3'],
          paddingBottom: theme.space['2'],
          gap: theme.space['2'],
        }}
      >
        <SearchField
          value={searchQuery}
          onChangeText={onSearchChange}
          placeholder={m.contactsSearchHint}
          clearLabel={m.commonClearSearch}
          testID="contacts-search"
        />
        <Tabs
          items={tabs}
          value={activeFilter}
          onChange={onFilterChange}
          testID="contacts-filter"
        />
      </View>

      <ScreenStateGate
        status={effectiveStatus}
        offline={offline}
        hasSavedContent={contacts.length > 0}
        errorBanner={errorBanner}
        emptyIcon="people-outline"
        onRetry={onRetry}
        onEmptyAction={
          !normalizedQuery && canCreate ? onCreateContact : undefined
        }
        labels={{
          loading: m.commonLoading,
          emptyTitle: normalizedQuery ? m.contactsEmptySearch : m.contactsEmpty,
          emptyActionLabel:
            !normalizedQuery && canCreate ? m.crmCreateUser : undefined,
          errorTitle: m.commonSomethingWentWrong,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.contactsTitle,
          noPermissionDescription: m.contactsPermissionDenied,
        }}
      >
        <FlatList
          data={visible}
          keyExtractor={keyExtractor}
          renderItem={renderItem}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{
            paddingHorizontal: theme.mobile.gutter,
            paddingTop: theme.space['2'],
            paddingBottom: theme.space['8'],
          }}
        />
      </ScreenStateGate>
    </Screen>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  row: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
  },
  badges: {
    flexDirection: 'row',
    gap: 6,
  },
});
