import React from 'react';
import { Pressable, StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import { Badge, IconButton, Text, useTheme } from '../../ui';
import {
  formatModelTokenPrice,
  type AssistantGatewayModelItem,
} from './partsTypes';

export interface AssistantModelPickerTileProps {
  model: AssistantGatewayModelItem;
  locale: Locale;
  selected: boolean;
  allowed: boolean;
  selectDisabled: boolean;
  favorited: boolean;
  showFavorite: boolean;
  favoriteEnabled: boolean;
  pendingSync?: boolean;
  onFavorite?: () => void;
  onSelect?: () => void;
}

export function AssistantModelPickerTile({
  model,
  locale,
  selected,
  allowed,
  selectDisabled,
  favorited,
  showFavorite,
  favoriteEnabled,
  pendingSync = false,
  onFavorite,
  onSelect,
}: AssistantModelPickerTileProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const inputPrice = formatModelTokenPrice(model.inputPricePerToken);
  const outputPrice = formatModelTokenPrice(model.outputPricePerToken);
  const priceParts: string[] = [];
  if (inputPrice) priceParts.push(`${m.assistantModelInputCost} ${inputPrice}`);
  if (outputPrice) {
    priceParts.push(`${m.assistantModelOutputCost} ${outputPrice}`);
  }
  const metaParts = [model.provider, ...priceParts].filter(
    (part) => part.trim().length > 0
  );
  const visibleTags = (model.tags ?? [])
    .filter((tag) => tag.trim().length > 0)
    .slice(0, 3);

  const canPressRow = allowed && !selectDisabled && Boolean(onSelect);

  return (
    <View
      testID={`assistant-model-tile-${model.id}`}
      style={[
        styles.container,
        {
          backgroundColor: selected
            ? theme.colors.accent
            : theme.colors.surface,
          borderColor: selected ? theme.colors.ring : theme.colors.border,
          borderRadius: theme.radius.lg,
          opacity: allowed ? 1 : 0.5,
        },
      ]}
    >
      <Pressable
        testID={`assistant-model-select-${model.id}`}
        disabled={!canPressRow}
        accessibilityRole="button"
        accessibilityLabel={`${model.label}, ${model.provider}`}
        accessibilityState={{ disabled: !canPressRow, selected }}
        onPress={canPressRow ? onSelect : undefined}
        style={({ pressed }) => [
          styles.selectArea,
          {
            minHeight: theme.mobile.listRowMinHeight,
            paddingHorizontal: theme.space['3'],
            paddingVertical: theme.space['3'],
            gap: theme.space['3'],
            opacity: pressed && canPressRow ? 0.82 : 1,
          },
        ]}
      >
        <View
          style={[
            styles.iconTile,
            {
              backgroundColor: allowed
                ? theme.hues.blue.calm
                : theme.hues.gray.calm,
              borderRadius: theme.radius.md,
            },
          ]}
          accessible={false}
        >
          <Ionicons
            name={allowed ? 'sparkles-outline' : 'lock-closed-outline'}
            size={18}
            color={allowed ? theme.hues.blue.ink : theme.hues.gray.ink}
            accessible={false}
            importantForAccessibility="no"
          />
        </View>

        <View style={styles.textBlock}>
          <Text variant="ui" numberOfLines={1}>
            {model.label}
          </Text>
          {metaParts.length > 0 ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {metaParts.join(' · ')}
            </Text>
          ) : null}
          {model.description && model.description.trim().length > 0 ? (
            <Text variant="body-sm" tone="muted" numberOfLines={2}>
              {model.description}
            </Text>
          ) : null}
          {visibleTags.length > 0 ? (
            <Text variant="small" tone="muted" numberOfLines={1}>
              {visibleTags.join(' · ')}
            </Text>
          ) : null}
          {pendingSync ? (
            <Badge
              testID={`assistant-model-pending-${model.id}`}
              label={m.offlineEditQueued}
              tone="orange"
              calm
            />
          ) : null}
        </View>
      </Pressable>

      <View
        style={[
          styles.trailing,
          { paddingRight: theme.space['2'], gap: theme.space['1'] },
        ]}
      >
        {showFavorite && onFavorite ? (
          <IconButton
            testID={`assistant-model-favorite-${model.id}`}
            icon={favorited ? 'star' : 'star-outline'}
            accessibilityLabel={
              favorited ? m.assistantModelUnfavorite : m.assistantModelFavorite
            }
            disabled={!favoriteEnabled}
            selected={favorited}
            onPress={onFavorite}
          />
        ) : null}

        {selected ? (
          <View
            testID={`assistant-model-selected-${model.id}`}
            style={styles.selectedIcon}
            accessible={false}
          >
            <Ionicons
              name="checkmark"
              size={20}
              color={theme.colors.primary}
              accessible={false}
              importantForAccessibility="no"
            />
          </View>
        ) : null}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    alignItems: 'center',
    borderWidth: 1,
    overflow: 'hidden',
  },
  selectArea: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  iconTile: {
    width: 36,
    height: 36,
    alignItems: 'center',
    justifyContent: 'center',
  },
  textBlock: {
    flex: 1,
    gap: 2,
  },
  trailing: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  selectedIcon: {
    width: 28,
    height: 28,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
