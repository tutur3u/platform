import React, { useEffect, useMemo, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Banner,
  EmptyState,
  IconButton,
  ScreenStateGate,
  SearchField,
  Sheet,
  Switch,
  Text,
  matchesSearchQuery,
  useTheme,
  type ScreenStatus,
} from '../../ui';
import { AssistantModelPickerTile } from './AssistantModelPickerTile';
import { useScopedActionLock } from './useScopedActionLock';
import {
  isAssistantModelAllowed,
  type AssistantGatewayModelItem,
  type AssistantToggleModelFavoritePayload,
} from './partsTypes';

export interface AssistantModelPickerSheetProps {
  /** Account + workspace key; changing it resets filters/errors and ignores late answers. */
  scopeKey: string;
  /** Active conversation identifier; changing it resets transient picker state. */
  conversationId?: string | null;
  visible: boolean;
  onClose: () => void;
  status?: ScreenStatus;
  offline?: boolean;
  canManage?: boolean;
  locale?: Locale;
  models: readonly AssistantGatewayModelItem[];
  selectedModelId: string | null;
  allowedModels?: readonly string[];
  favoriteModelIds?: readonly string[];
  favoritesLoading?: boolean;
  favoritesError?: boolean;
  canSyncFavorites?: boolean;
  pendingSyncModelIds?: readonly string[];
  errorDescription?: string;
  onSelectModel?: (
    model: AssistantGatewayModelItem
  ) => void | boolean | Promise<void | boolean>;
  onToggleFavorite?: (
    payload: AssistantToggleModelFavoritePayload
  ) => void | Promise<void>;
  onRefreshFavorites?: () => void | Promise<void>;
  onRetry?: () => void;
}

function buildFavoriteSet(
  models: readonly AssistantGatewayModelItem[],
  favoriteModelIds?: readonly string[]
): Set<string> {
  if (favoriteModelIds) {
    return new Set(favoriteModelIds);
  }
  const set = new Set<string>();
  for (const model of models) {
    if (model.isFavorite) set.add(model.id);
  }
  return set;
}

export function AssistantModelPickerSheet({
  scopeKey,
  conversationId = null,
  visible,
  onClose,
  status = 'ready',
  offline = false,
  canManage = false,
  locale = 'en',
  models,
  selectedModelId,
  allowedModels = [],
  favoriteModelIds,
  favoritesLoading = false,
  favoritesError = false,
  canSyncFavorites = false,
  pendingSyncModelIds = [],
  errorDescription,
  onSelectModel,
  onToggleFavorite,
  onRefreshFavorites,
  onRetry,
}: AssistantModelPickerSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const isNoPermission = status === 'no-permission';

  const [searchQuery, setSearchQuery] = useState('');
  const [selectedProvider, setSelectedProvider] = useState<string | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [hideLocked, setHideLocked] = useState(true);
  const [favorites, setFavorites] = useState<Set<string>>(() =>
    buildFavoriteSet(models, favoriteModelIds)
  );
  const [pendingFavoriteId, setPendingFavoriteId] = useState<string | null>(
    null
  );
  const [localFavoritesError, setLocalFavoritesError] = useState(false);
  const [selectionError, setSelectionError] = useState<string | null>(null);

  const epochRef = useRef(0);
  const selectLock = useScopedActionLock({ scopeKey, conversationId });
  const refreshLock = useScopedActionLock({ scopeKey, conversationId });
  const favoritesSourceRef = useRef({ models, favoriteModelIds });
  favoritesSourceRef.current = { models, favoriteModelIds };
  const favoritesPropKey = useMemo(() => {
    const set = buildFavoriteSet(models, favoriteModelIds);
    return Array.from(set).sort().join('\0');
  }, [models, favoriteModelIds]);
  const prevFavoritesPropKeyRef = useRef(favoritesPropKey);

  useEffect(() => {
    epochRef.current += 1;
    setSearchQuery('');
    setSelectedProvider(null);
    setFavoritesOnly(false);
    setHideLocked(true);
    setPendingFavoriteId(null);
    setLocalFavoritesError(false);
    setSelectionError(null);
    const nextFavorites = buildFavoriteSet(
      favoritesSourceRef.current.models,
      favoritesSourceRef.current.favoriteModelIds
    );
    prevFavoritesPropKeyRef.current = Array.from(nextFavorites)
      .sort()
      .join('\0');
    setFavorites(nextFavorites);
  }, [scopeKey, conversationId]);

  useEffect(() => {
    if (prevFavoritesPropKeyRef.current === favoritesPropKey) return;
    if (pendingFavoriteId === null) {
      prevFavoritesPropKeyRef.current = favoritesPropKey;
      setFavorites(buildFavoriteSet(models, favoriteModelIds));
    }
  }, [favoritesPropKey, models, favoriteModelIds, pendingFavoriteId]);

  const providers = useMemo(() => {
    const unique = new Set<string>();
    for (const model of models) {
      if (model.provider.trim().length > 0) unique.add(model.provider);
    }
    return Array.from(unique).sort((a, b) => a.localeCompare(b));
  }, [models]);

  const pendingSyncSet = useMemo(
    () => new Set(pendingSyncModelIds),
    [pendingSyncModelIds]
  );

  const visibleModels = useMemo(() => {
    return models
      .filter((model) => {
        if (selectedProvider !== null && model.provider !== selectedProvider) {
          return false;
        }
        if (favoritesOnly && !favorites.has(model.id)) {
          return false;
        }
        if (hideLocked && !isAssistantModelAllowed(model, allowedModels)) {
          return false;
        }
        return matchesSearchQuery(
          [
            model.provider,
            model.label,
            model.description ?? '',
            ...(model.tags ?? []),
          ],
          searchQuery
        );
      })
      .sort((a, b) => {
        const favDiff =
          (favorites.has(b.id) ? 1 : 0) - (favorites.has(a.id) ? 1 : 0);
        if (favDiff !== 0) return favDiff;
        const providerDiff = a.provider.localeCompare(b.provider);
        if (providerDiff !== 0) return providerDiff;
        return a.label.localeCompare(b.label);
      });
  }, [
    allowedModels,
    favorites,
    favoritesOnly,
    hideLocked,
    models,
    searchQuery,
    selectedProvider,
  ]);

  const handleToggleFavorite = (model: AssistantGatewayModelItem) => {
    if (
      isNoPermission ||
      !canManage ||
      !canSyncFavorites ||
      !onToggleFavorite ||
      favoritesLoading ||
      pendingFavoriteId !== null
    ) {
      return;
    }
    const wasFavorite = favorites.has(model.id);
    const nextIsFavorited = !wasFavorite;
    const capturedEpoch = epochRef.current;

    setPendingFavoriteId(model.id);
    setLocalFavoritesError(false);
    setFavorites((prev) => {
      const next = new Set(prev);
      if (nextIsFavorited) {
        next.add(model.id);
      } else {
        next.delete(model.id);
      }
      return next;
    });

    Promise.resolve()
      .then(() =>
        onToggleFavorite({ modelId: model.id, nextFavorited: nextIsFavorited })
      )
      .then(
        () => {
          if (epochRef.current !== capturedEpoch) return;
          setPendingFavoriteId(null);
        },
        () => {
          if (epochRef.current !== capturedEpoch) return;
          setLocalFavoritesError(true);
          setFavorites((prev) => {
            const next = new Set(prev);
            if (wasFavorite) {
              next.add(model.id);
            } else {
              next.delete(model.id);
            }
            return next;
          });
          setPendingFavoriteId(null);
        }
      );
  };

  const handleRefreshFavorites = () => {
    if (
      isNoPermission ||
      !canSyncFavorites ||
      !onRefreshFavorites ||
      favoritesLoading ||
      pendingFavoriteId !== null
    ) {
      return;
    }
    const capturedEpoch = epochRef.current;
    setLocalFavoritesError(false);
    refreshLock.run(async () => {
      try {
        await onRefreshFavorites();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setLocalFavoritesError(true);
      }
    });
  };

  const handleSelectModel = (model: AssistantGatewayModelItem) => {
    if (
      isNoPermission ||
      !canManage ||
      offline ||
      !onSelectModel ||
      !isAssistantModelAllowed(model, allowedModels)
    ) {
      return;
    }
    const capturedEpoch = epochRef.current;
    setSelectionError(null);
    selectLock.run(async () => {
      try {
        const result = await onSelectModel(model);
        if (epochRef.current !== capturedEpoch) return;
        if (result === false) {
          setSelectionError(m.assistantSettingsSelectionDenied);
          return;
        }
        onClose();
      } catch {
        if (epochRef.current !== capturedEpoch) return;
        setSelectionError(m.assistantSettingsSelectionUnconfirmed);
      }
    });
  };

  const showFavoritesError = favoritesError || localFavoritesError;

  const renderFilterChip = (
    key: string,
    label: string,
    selected: boolean,
    onPress: () => void,
    disabled = false
  ) => (
    <Pressable
      key={key}
      testID={`assistant-model-chip-${key}`}
      disabled={disabled}
      accessibilityRole="radio"
      accessibilityLabel={label}
      accessibilityState={{ selected, disabled }}
      onPress={onPress}
      style={({ pressed }) => [
        styles.chip,
        {
          minHeight: theme.mobile.touchTarget,
          paddingHorizontal: theme.space['3'],
          borderRadius: theme.radius.full,
          backgroundColor: selected
            ? theme.colors.primary
            : theme.colors.surfaceSunken,
          borderColor: selected ? theme.colors.primary : theme.colors.border,
          opacity: disabled ? 0.45 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Text variant="ui-sm" tone={selected ? 'onPrimary' : 'default'}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <Sheet
      testID="assistant-model-picker-sheet"
      visible={visible}
      onClose={onClose}
      title={m.assistantModelLabel}
      closeLabel={m.commonClose}
      dismissDisabled={selectLock.isLocked}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={models.length > 0}
        emptyIcon="sparkles-outline"
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.assistantModelEmpty,
          errorTitle: m.commonSomethingWentWrong,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View style={{ gap: theme.space['3'] }}>
          <View style={[styles.searchRow, { gap: theme.space['2'] }]}>
            <View style={styles.flex}>
              <SearchField
                testID="assistant-model-search"
                value={searchQuery}
                onChangeText={setSearchQuery}
                placeholder={m.assistantSearchModels}
                clearLabel={m.commonClearSearch}
              />
            </View>
            {canSyncFavorites && onRefreshFavorites ? (
              <IconButton
                testID="assistant-model-refresh-favorites"
                icon="refresh-outline"
                variant="surface"
                accessibilityLabel={m.commonRefresh}
                disabled={
                  favoritesLoading ||
                  refreshLock.isLocked ||
                  pendingFavoriteId !== null
                }
                onPress={handleRefreshFavorites}
              />
            ) : null}
          </View>

          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={[styles.chipRow, { gap: theme.space['2'] }]}
          >
            {renderFilterChip(
              'all',
              m.assistantModelAll,
              !favoritesOnly && selectedProvider === null,
              () => {
                setFavoritesOnly(false);
                setSelectedProvider(null);
              }
            )}
            {canSyncFavorites
              ? renderFilterChip(
                  'favorites',
                  m.assistantModelFavorites,
                  favoritesOnly,
                  () => {
                    setFavoritesOnly(true);
                    setSelectedProvider(null);
                  },
                  favoritesLoading
                )
              : null}
            {providers.map((provider) =>
              renderFilterChip(
                `provider-${provider}`,
                provider,
                !favoritesOnly && selectedProvider === provider,
                () => {
                  setFavoritesOnly(false);
                  setSelectedProvider(provider);
                }
              )
            )}
          </ScrollView>

          <Switch
            testID="assistant-model-hide-locked"
            label={m.assistantModelHideLocked}
            value={hideLocked}
            onValueChange={setHideLocked}
          />

          {showFavoritesError ? (
            <Banner
              testID="assistant-model-favorites-error"
              tone="error"
              title={m.assistantModelFavoritesError}
              actionLabel={onRefreshFavorites ? m.commonRetry : undefined}
              onAction={onRefreshFavorites ? handleRefreshFavorites : undefined}
            />
          ) : null}

          {selectionError ? (
            <Banner
              testID="assistant-model-selection-error"
              tone="error"
              title={selectionError}
            />
          ) : null}

          {visibleModels.length === 0 ? (
            <EmptyState
              testID="assistant-model-filtered-empty"
              icon="sparkles-outline"
              tone="gray"
              title={m.assistantModelEmpty}
            />
          ) : (
            <View style={{ gap: theme.space['2'] }}>
              {visibleModels.map((model) => {
                const allowed = isAssistantModelAllowed(model, allowedModels);
                return (
                  <AssistantModelPickerTile
                    key={model.id}
                    model={model}
                    locale={locale}
                    selected={model.id === selectedModelId}
                    allowed={allowed}
                    selectDisabled={
                      !canManage || offline || selectLock.isLocked
                    }
                    favorited={favorites.has(model.id)}
                    showFavorite={
                      canSyncFavorites && canManage && Boolean(onToggleFavorite)
                    }
                    favoriteEnabled={
                      !favoritesLoading &&
                      pendingFavoriteId === null &&
                      !selectLock.isLocked
                    }
                    pendingSync={pendingSyncSet.has(model.id)}
                    onFavorite={() => handleToggleFavorite(model)}
                    onSelect={() => handleSelectModel(model)}
                  />
                );
              })}
            </View>
          )}
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  searchRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
  chipRow: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingVertical: 2,
  },
  chip: {
    borderWidth: 1,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
