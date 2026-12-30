import React, { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Banner,
  Dialog,
  EmptyState,
  ErrorState,
  IconButton,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { AppsDragHandle } from './AppsDragHandle';
import {
  APP_CATEGORY_ORDER,
  arrangePickerApps,
  filterUsableApps,
  moveItemInList,
  type AppCategoryId,
  type AppsOrderEditorSheetProps,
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

function sanitizeIdList(
  ids: readonly string[],
  usableIdSet: ReadonlySet<string>
): string[] {
  const seen = new Set<string>();
  const clean: string[] = [];
  for (const id of ids) {
    if (seen.has(id) || !usableIdSet.has(id)) continue;
    seen.add(id);
    clean.push(id);
  }
  return clean;
}

function appendPreservedIds(
  primary: readonly string[],
  ...extras: readonly (readonly string[])[]
): string[] {
  const seen = new Set<string>(primary);
  const merged = [...primary];
  for (const list of extras) {
    for (const id of list) {
      if (seen.has(id)) continue;
      seen.add(id);
      merged.push(id);
    }
  }
  return merged;
}

export function AppsOrderEditorSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorDescription,
  locale = 'en',
  apps,
  allowedAppIds,
  pinnedAppIds,
  appOrder,
  hiddenAppIds,
  canManage = false,
  onSavePinnedOrder,
  onSaveAppOrder,
  onToggleAppHidden,
  onRetry,
  onClose,
}: AppsOrderEditorSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const usableApps = useMemo(
    () => filterUsableApps(apps, allowedAppIds),
    [apps, allowedAppIds]
  );
  const usableIdSet = useMemo(
    () => new Set(usableApps.map((app) => app.id)),
    [usableApps]
  );

  const savedPinned = useMemo(
    () => sanitizeIdList(pinnedAppIds, usableIdSet),
    [pinnedAppIds, usableIdSet]
  );
  const preservedUnusablePinned = useMemo(() => {
    const seen = new Set<string>();
    const preserved: string[] = [];
    for (const id of pinnedAppIds) {
      if (seen.has(id) || usableIdSet.has(id)) continue;
      seen.add(id);
      preserved.push(id);
    }
    return preserved;
  }, [pinnedAppIds, usableIdSet]);
  const savedOrder = useMemo(
    () => sanitizeIdList(appOrder, usableIdSet),
    [appOrder, usableIdSet]
  );
  const savedHidden = useMemo(
    () => sanitizeIdList(hiddenAppIds, usableIdSet),
    [hiddenAppIds, usableIdSet]
  );

  const savedPinnedKey = savedPinned.join('\0');
  const savedOrderKey = savedOrder.join('\0');
  const savedHiddenKey = savedHidden.join('\0');

  const [localPinnedIds, setLocalPinnedIds] =
    useState<readonly string[]>(savedPinned);
  const [localAppOrder, setLocalAppOrder] =
    useState<readonly string[]>(savedOrder);
  const [localHiddenIds, setLocalHiddenIds] =
    useState<readonly string[]>(savedHidden);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [pendingHideApp, setPendingHideApp] = useState<PickerAppItem | null>(
    null
  );

  const saveLock = useSubmitLock();
  const activeScopeRef = useRef(scopeKey);
  const scopeEpochRef = useRef(0);
  const previousScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  const previousKeysRef = useRef({
    pinned: savedPinnedKey,
    order: savedOrderKey,
    hidden: savedHiddenKey,
  });
  activeScopeRef.current = scopeKey;
  onCloseRef.current = onClose;

  useEffect(() => {
    if (previousScopeRef.current !== scopeKey) {
      previousScopeRef.current = scopeKey;
      scopeEpochRef.current += 1;
      previousKeysRef.current = {
        pinned: savedPinnedKey,
        order: savedOrderKey,
        hidden: savedHiddenKey,
      };
      setSaveError(null);
      setPendingHideApp(null);
      setLocalPinnedIds(savedPinned);
      setLocalAppOrder(savedOrder);
      setLocalHiddenIds(savedHidden);
      if (visible) {
        onCloseRef.current();
      }
      return;
    }

    if (previousKeysRef.current.pinned !== savedPinnedKey) {
      previousKeysRef.current.pinned = savedPinnedKey;
      setLocalPinnedIds(savedPinned);
    }
    if (previousKeysRef.current.order !== savedOrderKey) {
      previousKeysRef.current.order = savedOrderKey;
      setLocalAppOrder(savedOrder);
    }
    if (previousKeysRef.current.hidden !== savedHiddenKey) {
      previousKeysRef.current.hidden = savedHiddenKey;
      setLocalHiddenIds(savedHidden);
    }
  }, [
    scopeKey,
    visible,
    savedPinned,
    savedOrder,
    savedHidden,
    savedPinnedKey,
    savedOrderKey,
    savedHiddenKey,
  ]);

  useEffect(() => {
    if (!visible) {
      setSaveError(null);
      setPendingHideApp(null);
    }
  }, [visible]);

  useEffect(() => {
    if (status === 'no-permission' || !canManage) {
      setPendingHideApp(null);
    }
  }, [status, canManage]);

  const hiddenSet = useMemo(() => new Set(localHiddenIds), [localHiddenIds]);
  const pinnedSet = useMemo(() => new Set(localPinnedIds), [localPinnedIds]);
  const usableById = useMemo(
    () => new Map(usableApps.map((app) => [app.id, app])),
    [usableApps]
  );

  const arrangedApps = useMemo(
    () => arrangePickerApps(usableApps, localAppOrder, localHiddenIds),
    [usableApps, localAppOrder, localHiddenIds]
  );

  const orderedPinnedApps = useMemo(
    () =>
      localPinnedIds
        .filter((id) => !hiddenSet.has(id))
        .map((id) => usableById.get(id))
        .filter((app): app is PickerAppItem => app !== undefined),
    [localPinnedIds, hiddenSet, usableById]
  );

  const visibleApps = useMemo(
    () => arrangedApps.filter((app) => !hiddenSet.has(app.id)),
    [arrangedApps, hiddenSet]
  );
  const hiddenApps = useMemo(
    () => arrangedApps.filter((app) => hiddenSet.has(app.id)),
    [arrangedApps, hiddenSet]
  );
  const categoryGroups = useMemo(
    () =>
      APP_CATEGORY_ORDER.map((category) => ({
        category,
        title: categoryLabel(category, locale),
        items: visibleApps.filter((app) => app.category === category),
      })).filter((group) => group.items.length > 0),
    [visibleApps, locale]
  );

  const allowEdit = status === 'ready' && canManage;

  const runScopedSave = (
    applyOptimistic: () => void,
    persist: () => boolean | void | Promise<boolean | void>,
    rollback: () => void,
    errorMessage: string
  ) => {
    const epoch = scopeEpochRef.current;
    const scope = scopeKey;
    saveLock.run(async () => {
      setSaveError(null);
      applyOptimistic();
      try {
        const result = await persist();
        if (
          activeScopeRef.current !== scope ||
          scopeEpochRef.current !== epoch
        ) {
          return;
        }
        if (result === false) {
          rollback();
          setSaveError(errorMessage);
        }
      } catch {
        if (
          activeScopeRef.current !== scope ||
          scopeEpochRef.current !== epoch
        ) {
          return;
        }
        rollback();
        setSaveError(errorMessage);
      }
    });
  };

  const commitPinnedIds = (nextPinnedIds: readonly string[]) => {
    if (!allowEdit || !onSavePinnedOrder) return;
    const previousPinned = localPinnedIds;
    const payloadPinnedIds = appendPreservedIds(
      nextPinnedIds,
      preservedUnusablePinned
    );
    runScopedSave(
      () => setLocalPinnedIds(nextPinnedIds),
      () => onSavePinnedOrder(payloadPinnedIds),
      () => setLocalPinnedIds(previousPinned),
      m.appsPinSaveFailed
    );
  };

  const handleMovePinned = (fromIndex: number, toIndex: number) => {
    const visiblePinnedIds = orderedPinnedApps.map((app) => app.id);
    if (
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= visiblePinnedIds.length ||
      toIndex >= visiblePinnedIds.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const reorderedVisible = moveItemInList(
      visiblePinnedIds,
      fromIndex,
      toIndex
    );
    const hiddenPinnedIds = localPinnedIds.filter((id) => hiddenSet.has(id));
    commitPinnedIds([...reorderedVisible, ...hiddenPinnedIds]);
  };

  const handleTogglePin = (app: PickerAppItem) => {
    const nextPinnedIds = pinnedSet.has(app.id)
      ? localPinnedIds.filter((id) => id !== app.id)
      : [...localPinnedIds.filter((id) => id !== app.id), app.id];
    commitPinnedIds(nextPinnedIds);
  };

  const handleMoveInCategory = (
    category: AppCategoryId,
    fromIndex: number,
    toIndex: number
  ) => {
    if (!allowEdit || !onSaveAppOrder) return;
    const group = categoryGroups.find((g) => g.category === category);
    if (
      !group ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= group.items.length ||
      toIndex >= group.items.length ||
      fromIndex === toIndex
    ) {
      return;
    }
    const reorderedGroup = moveItemInList(group.items, fromIndex, toIndex);
    const visibleOrderIds = categoryGroups.flatMap((candidate) =>
      (candidate.category === category ? reorderedGroup : candidate.items).map(
        (item) => item.id
      )
    );
    const hiddenOrderIds = hiddenApps.map((app) => app.id);
    const nextLocalOrder = appendPreservedIds(
      visibleOrderIds,
      localAppOrder,
      hiddenOrderIds
    );
    const payloadOrderIds = appendPreservedIds(nextLocalOrder, appOrder);
    const previousOrder = localAppOrder;
    runScopedSave(
      () => setLocalAppOrder(nextLocalOrder),
      () => onSaveAppOrder(payloadOrderIds),
      () => setLocalAppOrder(previousOrder),
      m.appsOrderSaveFailed
    );
  };

  const commitVisibility = (app: PickerAppItem, nextHidden: boolean) => {
    if (!allowEdit || !onToggleAppHidden) return;
    const previousHidden = localHiddenIds;
    const nextHiddenIds = nextHidden
      ? [...localHiddenIds.filter((id) => id !== app.id), app.id]
      : localHiddenIds.filter((id) => id !== app.id);
    runScopedSave(
      () => setLocalHiddenIds(nextHiddenIds),
      () => onToggleAppHidden(app.id, nextHidden),
      () => setLocalHiddenIds(previousHidden),
      m.appsVisibilitySaveFailed
    );
  };

  const renderReorderControls = (
    prefix: 'pinned' | 'app',
    app: PickerAppItem,
    index: number,
    count: number,
    onMove: (from: number, to: number) => void
  ) => (
    <>
      <IconButton
        testID={`${prefix}-move-up-${app.id}`}
        icon="chevron-up"
        accessibilityLabel={formatMessage(
          m.appsMoveUp,
          { app: app.name },
          locale
        )}
        disabled={index === 0 || saveLock.isLocked}
        onPress={() => onMove(index, index - 1)}
      />
      <IconButton
        testID={`${prefix}-move-down-${app.id}`}
        icon="chevron-down"
        accessibilityLabel={formatMessage(
          m.appsMoveDown,
          { app: app.name },
          locale
        )}
        disabled={index === count - 1 || saveLock.isLocked}
        onPress={() => onMove(index, index + 1)}
      />
      <AppsDragHandle
        testID={`${prefix}-drag-handle-${app.id}`}
        accessibilityLabel={m.appsReorder}
        index={index}
        count={count}
        disabled={saveLock.isLocked}
        onDropAt={(target) => onMove(index, target)}
      />
    </>
  );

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
          testID="apps-editor-no-permission"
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
            testID="apps-editor-offline"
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
          testID="apps-editor-error"
          title={m.commonSomethingWentWrong}
          description={errorDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty' || usableApps.length === 0) {
      if (offline) {
        return (
          <EmptyState
            testID="apps-editor-offline"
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
          testID="apps-editor-empty"
          icon="grid-outline"
          tone="gray"
          title={m.appsHubEmpty}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['4'] }}>
        {offline ? (
          <Banner
            testID="apps-editor-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
          />
        ) : null}

        {saveError ? (
          <Banner
            testID="apps-editor-save-error"
            tone="error"
            title={saveError}
          />
        ) : null}

        {orderedPinnedApps.length > 0 ? (
          <Section title={m.appsPinnedSection} grouped>
            {orderedPinnedApps.map((app, index) => (
              <ListRow
                key={app.id}
                testID={`apps-editor-pinned-${app.id}`}
                title={app.name}
                leadingIcon={app.icon}
                leadingTone={app.tone ?? 'blue'}
                divider={index < orderedPinnedApps.length - 1}
                trailing={
                  allowEdit ? (
                    <View style={styles.rowActions}>
                      {onSavePinnedOrder && orderedPinnedApps.length > 1
                        ? renderReorderControls(
                            'pinned',
                            app,
                            index,
                            orderedPinnedApps.length,
                            handleMovePinned
                          )
                        : null}
                      {onSavePinnedOrder ? (
                        <IconButton
                          testID={`pinned-unpin-${app.id}`}
                          icon="pin"
                          accessibilityLabel={formatMessage(
                            m.appsUnpin,
                            { app: app.name },
                            locale
                          )}
                          disabled={saveLock.isLocked}
                          onPress={() => handleTogglePin(app)}
                        />
                      ) : null}
                    </View>
                  ) : undefined
                }
              />
            ))}
          </Section>
        ) : null}

        {categoryGroups.map((group) => (
          <Section key={group.category} title={group.title} grouped>
            {group.items.map((app, index) => {
              const isPinned = pinnedSet.has(app.id);
              return (
                <ListRow
                  key={app.id}
                  testID={`apps-editor-row-${app.id}`}
                  title={app.name}
                  leadingIcon={app.icon}
                  leadingTone={app.tone ?? 'blue'}
                  divider={index < group.items.length - 1}
                  trailing={
                    allowEdit ? (
                      <View style={styles.rowActions}>
                        {onSavePinnedOrder ? (
                          <IconButton
                            testID={`app-pin-toggle-${app.id}`}
                            icon={isPinned ? 'pin' : 'pin-outline'}
                            selected={isPinned}
                            accessibilityLabel={formatMessage(
                              isPinned ? m.appsUnpin : m.appsPin,
                              { app: app.name },
                              locale
                            )}
                            disabled={saveLock.isLocked}
                            onPress={() => handleTogglePin(app)}
                          />
                        ) : null}
                        {onToggleAppHidden ? (
                          <IconButton
                            testID={`app-visibility-toggle-${app.id}`}
                            icon="remove-circle-outline"
                            accessibilityLabel={m.appsHide}
                            disabled={saveLock.isLocked}
                            onPress={() => setPendingHideApp(app)}
                          />
                        ) : null}
                        {onSaveAppOrder && group.items.length > 1
                          ? renderReorderControls(
                              'app',
                              app,
                              index,
                              group.items.length,
                              (from, to) =>
                                handleMoveInCategory(group.category, from, to)
                            )
                          : null}
                      </View>
                    ) : undefined
                  }
                />
              );
            })}
          </Section>
        ))}

        {hiddenApps.length > 0 ? (
          <Section title={m.appsHiddenSection} grouped>
            {hiddenApps.map((app, index) => (
              <ListRow
                key={app.id}
                testID={`apps-editor-hidden-${app.id}`}
                title={app.name}
                leadingIcon={app.icon}
                leadingTone="gray"
                divider={index < hiddenApps.length - 1}
                trailing={
                  allowEdit && onToggleAppHidden ? (
                    <IconButton
                      testID={`app-visibility-toggle-${app.id}`}
                      icon="eye-outline"
                      accessibilityLabel={m.appsShow}
                      disabled={saveLock.isLocked}
                      onPress={() => commitVisibility(app, false)}
                    />
                  ) : undefined
                }
              />
            ))}
          </Section>
        ) : null}
      </View>
    );
  };

  return (
    <>
      <Sheet
        testID="apps-order-editor-sheet"
        visible={visible}
        onClose={onClose}
        title={m.appsCustomize}
        closeLabel={m.commonClose}
        dismissDisabled={saveLock.isLocked}
      >
        {renderBody()}
      </Sheet>

      <Dialog
        testID="apps-hide-confirm-dialog"
        visible={visible && pendingHideApp !== null}
        title={m.appsHideConfirmTitle}
        description={m.appsHideConfirmDescription}
        confirmLabel={m.appsHide}
        cancelLabel={m.commonCancel}
        confirmLoading={saveLock.isLocked}
        onCancel={() => setPendingHideApp(null)}
        onConfirm={() => {
          const target = pendingHideApp;
          setPendingHideApp(null);
          if (target) commitVisibility(target, true);
        }}
      />
    </>
  );
}

const styles = StyleSheet.create({
  rowActions: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
