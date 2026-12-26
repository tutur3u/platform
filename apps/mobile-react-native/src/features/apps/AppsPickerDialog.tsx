import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Banner,
  EmptyState,
  ErrorState,
  ListRow,
  SearchField,
  Section,
  Sheet,
  SkeletonRows,
  useTheme,
} from '../../ui';
import { AppLauncherPins } from './AppLauncherPins';
import {
  APP_CATEGORY_ORDER,
  arrangePickerApps,
  filterPickerApps,
  filterUsableApps,
  type AppCategoryId,
  type AppsPickerDialogProps,
  type PickerAppItem,
} from './partsTypes';

function categoryLabel(category: AppCategoryId, locale: Locale): string {
  const m = getMessages(locale);
  switch (category) {
    case 'work':
      return m.appsCategoryWork;
    case 'communication':
      return m.appsCategoryCommunication;
    case 'learning':
      return m.appsCategoryLearning;
    case 'money':
      return m.appsCategoryMoney;
    case 'tools':
      return m.appsCategoryTools;
  }
}

export function AppsPickerDialog({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorBanner,
  errorDescription,
  locale = 'en',
  apps,
  allowedAppIds,
  pinnedAppIds,
  recentAppIds,
  appOrder = [],
  hiddenAppIds = [],
  hasBlockingDraft = false,
  canManagePins = false,
  onOpenApp,
  onManagePins,
  onRetry,
  onClose,
}: AppsPickerDialogProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [query, setQuery] = useState('');
  const activeScopeRef = useRef(scopeKey);
  activeScopeRef.current = scopeKey;
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (prevScopeRef.current !== scopeKey) {
      prevScopeRef.current = scopeKey;
      setQuery('');
      if (visible) {
        onCloseRef.current();
      }
    }
  }, [scopeKey, visible]);

  useEffect(() => {
    if (!visible) {
      setQuery('');
    }
  }, [visible]);

  const hiddenSet = useMemo(() => {
    const set = new Set<string>(hiddenAppIds);
    for (const app of apps) {
      if (app.hidden) set.add(app.id);
    }
    return set;
  }, [apps, hiddenAppIds]);

  const usableApps = useMemo(
    () =>
      arrangePickerApps(
        filterUsableApps(apps, allowedAppIds),
        appOrder,
        Array.from(hiddenSet)
      ),
    [apps, allowedAppIds, appOrder, hiddenSet]
  );

  const usableById = useMemo(
    () => new Map(usableApps.map((app) => [app.id, app])),
    [usableApps]
  );

  const visibleApps = useMemo(
    () => usableApps.filter((app) => !hiddenSet.has(app.id)),
    [usableApps, hiddenSet]
  );

  const resolvedPinnedApps = useMemo(() => {
    const ids =
      pinnedAppIds ??
      visibleApps.filter((app) => app.pinned).map((app) => app.id);
    const seen = new Set<string>();
    const list: PickerAppItem[] = [];
    for (const id of ids) {
      if (seen.has(id) || hiddenSet.has(id)) continue;
      const app = usableById.get(id);
      if (app) {
        seen.add(id);
        list.push(app);
      }
    }
    return list;
  }, [pinnedAppIds, visibleApps, hiddenSet, usableById]);

  const resolvedRecentApps = useMemo(() => {
    const pinnedSet = new Set(resolvedPinnedApps.map((app) => app.id));
    const ids =
      recentAppIds ??
      visibleApps.filter((app) => app.recent).map((app) => app.id);
    const list: PickerAppItem[] = [];
    for (const id of ids) {
      if (list.length >= 4) break;
      if (pinnedSet.has(id) || hiddenSet.has(id)) continue;
      const app = usableById.get(id);
      if (app) list.push(app);
    }
    return list;
  }, [recentAppIds, visibleApps, resolvedPinnedApps, hiddenSet, usableById]);

  const isSearching = query.trim().length > 0;

  const searchMatches = useMemo(() => {
    if (!isSearching)
      return { visible: [] as PickerAppItem[], hidden: [] as PickerAppItem[] };
    const matched = filterPickerApps(usableApps, query, m.notesTitle);
    return {
      visible: matched.filter((app) => !hiddenSet.has(app.id)),
      hidden: matched.filter((app) => hiddenSet.has(app.id)),
    };
  }, [isSearching, usableApps, query, m.notesTitle, hiddenSet]);

  const handleLaunchApp = (app: PickerAppItem) => {
    if (status === 'no-permission') return;
    if (hasBlockingDraft) return;
    if (hiddenSet.has(app.id)) return;
    if (!usableById.has(app.id)) return;
    if (activeScopeRef.current !== scopeKey) return;
    onOpenApp(app);
  };

  const handleSubmitSearch = () => {
    if (!isSearching || hasBlockingDraft || status === 'no-permission') return;
    if (searchMatches.visible.length === 1) {
      const onlyMatch = searchMatches.visible[0];
      if (onlyMatch) handleLaunchApp(onlyMatch);
    }
  };

  const renderBody = () => {
    if (status === 'loading') {
      return (
        <View style={{ paddingVertical: theme.space['2'] }}>
          <SkeletonRows count={5} loadingLabel={m.commonLoading} />
        </View>
      );
    }

    if (status === 'no-permission') {
      return (
        <EmptyState
          testID="apps-picker-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }

    if (status === 'error' && (!offline || usableApps.length === 0)) {
      if (offline) {
        return (
          <EmptyState
            testID="apps-picker-offline"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <ErrorState
          testID="apps-picker-error"
          title={m.commonSomethingWentWrong}
          description={errorDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty' || (usableApps.length === 0 && !isSearching)) {
      if (offline) {
        return (
          <EmptyState
            testID="apps-picker-offline"
            icon="cloud-offline-outline"
            tone="orange"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        );
      }
      return (
        <EmptyState
          testID="apps-picker-empty"
          icon="grid-outline"
          tone="gray"
          title={m.appsHubEmpty}
        />
      );
    }

    const categoriesWithApps = APP_CATEGORY_ORDER.map((category) => ({
      category,
      title: categoryLabel(category, locale),
      items: visibleApps.filter((app) => app.category === category),
    })).filter((group) => group.items.length > 0);

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="apps-picker-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        {errorBanner ? (
          <Banner
            testID="apps-picker-error-banner"
            tone="error"
            title={errorBanner}
            actionLabel={onRetry ? m.commonRetry : undefined}
            onAction={onRetry}
          />
        ) : null}

        <SearchField
          testID="apps-picker-search"
          value={query}
          onChangeText={setQuery}
          onSubmitEditing={handleSubmitSearch}
          placeholder={m.appsHubSearchHint}
          clearLabel={m.commonClearSearch}
        />

        {isSearching ? (
          searchMatches.visible.length === 0 &&
          searchMatches.hidden.length === 0 ? (
            <EmptyState
              testID="apps-picker-no-matches"
              icon="search-outline"
              tone="gray"
              title={m.appsNoMatches}
              actionLabel={m.commonClearSearch}
              onAction={() => setQuery('')}
            />
          ) : (
            <View style={{ gap: theme.space['3'] }}>
              {searchMatches.visible.length > 0 ? (
                <Section title={m.appsHubSearchResults} grouped>
                  {searchMatches.visible.map((app, idx) => (
                    <ListRow
                      key={app.id}
                      testID={`apps-picker-result-${app.id}`}
                      title={app.name}
                      subtitle={app.description}
                      leadingIcon={app.icon}
                      leadingTone={app.tone ?? 'blue'}
                      showChevron={!hasBlockingDraft}
                      disabled={hasBlockingDraft}
                      divider={idx < searchMatches.visible.length - 1}
                      onPress={() => handleLaunchApp(app)}
                    />
                  ))}
                </Section>
              ) : null}

              {searchMatches.hidden.length > 0 ? (
                <Section title={m.appsHiddenSection} grouped>
                  {searchMatches.hidden.map((app, idx) => (
                    <ListRow
                      key={app.id}
                      testID={`apps-picker-hidden-${app.id}`}
                      title={app.name}
                      subtitle={app.description}
                      leadingIcon={app.icon}
                      leadingTone="gray"
                      trailing={
                        <Badge label={m.appsHiddenSection} tone="neutral" />
                      }
                      disabled
                      divider={idx < searchMatches.hidden.length - 1}
                    />
                  ))}
                </Section>
              ) : null}
            </View>
          )
        ) : (
          <View style={{ gap: theme.space['4'] }}>
            {resolvedPinnedApps.length > 0 ||
            (canManagePins && onManagePins) ? (
              <AppLauncherPins
                title={m.appsPinnedSection}
                apps={resolvedPinnedApps}
                allowedAppIds={allowedAppIds}
                hiddenAppIds={Array.from(hiddenSet)}
                locale={locale}
                canManage={canManagePins}
                onSelectApp={handleLaunchApp}
                onManage={onManagePins}
              />
            ) : null}

            {resolvedRecentApps.length > 0 ? (
              <Section title={m.appsRecentSection} grouped>
                {resolvedRecentApps.map((app, idx) => (
                  <ListRow
                    key={app.id}
                    testID={`apps-picker-recent-${app.id}`}
                    title={app.name}
                    subtitle={app.description}
                    leadingIcon={app.icon}
                    leadingTone={app.tone ?? 'blue'}
                    showChevron={!hasBlockingDraft}
                    disabled={hasBlockingDraft}
                    divider={idx < resolvedRecentApps.length - 1}
                    onPress={() => handleLaunchApp(app)}
                  />
                ))}
              </Section>
            ) : null}

            {categoriesWithApps.length === 0 ? (
              <EmptyState
                testID="apps-picker-empty"
                icon="grid-outline"
                tone="gray"
                title={m.appsHubEmpty}
              />
            ) : (
              categoriesWithApps.map((group) => (
                <Section key={group.category} title={group.title} grouped>
                  {group.items.map((app, idx) => (
                    <ListRow
                      key={app.id}
                      testID={`apps-picker-item-${app.id}`}
                      title={app.name}
                      subtitle={app.description}
                      leadingIcon={app.icon}
                      leadingTone={app.tone ?? 'blue'}
                      showChevron={!hasBlockingDraft}
                      disabled={hasBlockingDraft}
                      divider={idx < group.items.length - 1}
                      onPress={() => handleLaunchApp(app)}
                    />
                  ))}
                </Section>
              ))
            )}
          </View>
        )}
      </View>
    );
  };

  return (
    <Sheet
      testID="apps-picker-dialog"
      visible={visible}
      onClose={onClose}
      title={m.navApps}
      closeLabel={m.commonClose}
    >
      <View style={styles.content}>{renderBody()}</View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  content: {
    flexShrink: 1,
  },
});
