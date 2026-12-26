import React, { useEffect, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Button,
  ListRow,
  ScreenStateGate,
  Section,
  Sheet,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { categoryTokenToSorbetHue } from './partsHelpers';
import type { TimeCategoryRecord } from './partsTypes';

export interface TimeCategoryPickerSheetProps {
  /** Account and workspace scope key. */
  scopeKey: string;
  visible: boolean;
  status?: ScreenStatus;
  offline?: boolean;
  errorBanner?: string | null;
  errorDescription?: string;
  locale?: Locale;
  categories: readonly TimeCategoryRecord[];
  selectedCategoryId: string | null;
  canCreateCategory?: boolean;
  onSelect: (categoryId: string | null) => void;
  onPressCreateCategory?: () => void;
  onClose: () => void;
  onRetry?: () => void;
}

/**
 * Bottom sheet listing workspace time-tracking categories plus "No category"
 * and optional "Create category" action, matching Flutter's `CategorySheet`.
 */
export function TimeCategoryPickerSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  categories,
  selectedCategoryId,
  canCreateCategory = false,
  onSelect,
  onPressCreateCategory,
  onClose,
  onRetry,
}: TimeCategoryPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Close open picker when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const handleSelect = (categoryId: string | null) => {
    onSelect(categoryId);
    onClose();
  };

  const showCreateFooter =
    status !== 'no-permission' &&
    canCreateCategory &&
    Boolean(onPressCreateCategory);

  return (
    <Sheet
      key={scopeKey}
      visible={visible}
      onClose={onClose}
      title={
        status === 'no-permission' ? m.timerCategory : m.timerSelectCategory
      }
      closeLabel={m.commonClose}
      testID="time-category-picker-sheet"
      footer={
        showCreateFooter && onPressCreateCategory ? (
          <Button
            testID="time-category-picker-create"
            label={m.timerCreateCategory}
            icon="add"
            variant="outline"
            onPress={() => {
              onClose();
              onPressCreateCategory();
            }}
            fullWidth
          />
        ) : undefined
      }
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready' || categories.length > 0}
        errorBanner={errorBanner}
        emptyIcon="pricetag-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.timerNoCategory,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <Section grouped>
          <ListRow
            testID="time-category-option-none"
            title={m.timerNoCategory}
            selected={selectedCategoryId === null}
            divider={categories.length > 0}
            leading={
              <View
                style={[
                  styles.dot,
                  {
                    backgroundColor: theme.colors.surfaceSunken,
                    borderColor: theme.colors.mutedForeground,
                    borderWidth: 1,
                  },
                ]}
              />
            }
            trailing={
              selectedCategoryId === null ? (
                <Ionicons
                  name="checkmark"
                  size={18}
                  color={theme.colors.primary}
                  accessible={false}
                  importantForAccessibility="no"
                />
              ) : undefined
            }
            onPress={() => handleSelect(null)}
          />
          {categories.map((cat, idx) => {
            const isSelected = cat.id === selectedCategoryId;
            const dotHue = cat.color
              ? theme.hues[categoryTokenToSorbetHue(cat.color)]
              : null;
            return (
              <ListRow
                key={cat.id}
                testID={`time-category-option-${cat.id}`}
                title={cat.name}
                selected={isSelected}
                divider={idx < categories.length - 1}
                leading={
                  <View
                    style={[
                      styles.dot,
                      {
                        backgroundColor: dotHue
                          ? dotHue.ink
                          : theme.colors.borderStrong,
                      },
                    ]}
                  />
                }
                trailing={
                  <View style={[styles.trailing, { gap: theme.space['2'] }]}>
                    {cat.syncPending ? (
                      <Badge
                        testID={`time-category-sync-${cat.id}`}
                        label={m.offlineEditQueued}
                        tone="orange"
                      />
                    ) : null}
                    {isSelected ? (
                      <Ionicons
                        name="checkmark"
                        size={18}
                        color={theme.colors.primary}
                        accessible={false}
                        importantForAccessibility="no"
                      />
                    ) : null}
                  </View>
                }
                onPress={() => handleSelect(cat.id)}
              />
            );
          })}
        </Section>
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  dot: {
    width: 14,
    height: 14,
    borderRadius: 7,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
