import React, { useEffect, useMemo, useRef } from 'react';
import { Platform, View } from 'react-native';
import { getMessages, type Messages } from '../../l10n';
import {
  Badge,
  Banner,
  EmptyState,
  ErrorState,
  ListRow,
  Section,
  Sheet,
  SkeletonRows,
  useTheme,
} from '../../ui';
import {
  PALETTE_SHORTCUT_ORDER,
  PALETTE_SHORTCUT_SPECS,
  type PaletteShortcutHelpSheetProps,
  type PaletteShortcutId,
  type ShortcutPlatform,
} from './partsTypes';

export function formatPaletteShortcutHint(
  id: PaletteShortcutId,
  platform: ShortcutPlatform,
  m: Messages
): string {
  const keyLabel = PALETTE_SHORTCUT_SPECS[id].keyLabel;
  return platform === 'macos'
    ? `⌘${keyLabel}`
    : `${m.commandPaletteControl}+${keyLabel}`;
}

export function paletteShortcutLabel(
  id: PaletteShortcutId,
  m: Messages
): string {
  switch (id) {
    case 'palette':
      return m.commandPaletteTitle;
    case 'home':
      return m.navHome;
    case 'apps':
      return m.navApps;
    case 'mira':
      return m.navMira;
    case 'notifications':
      return m.notificationsTitle;
    case 'profile':
      return m.profileTitle;
    case 'settings':
      return m.settingsTitle;
    case 'help':
      return m.commandPaletteShortcuts;
    case 'newItem':
      return m.commandPaletteNewItem;
  }
}

interface HelpRowItem {
  readonly id: string;
  readonly title: string;
  readonly subtitle?: string;
  readonly hint: string;
}

export function PaletteShortcutHelpSheet({
  scopeKey,
  visible,
  status = 'ready',
  offline = false,
  errorDescription,
  locale = 'en',
  platform = Platform.OS === 'macos' ? 'macos' : 'other',
  shortcuts = PALETTE_SHORTCUT_ORDER,
  onRetry,
  onClose,
}: PaletteShortcutHelpSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const previousScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    if (previousScopeRef.current !== scopeKey) {
      previousScopeRef.current = scopeKey;
      if (visible) {
        onCloseRef.current();
      }
    }
  }, [scopeKey, visible]);

  const rows = useMemo<readonly HelpRowItem[]>(() => {
    const seen = new Set<PaletteShortcutId>();
    const list: HelpRowItem[] = [];
    for (const id of shortcuts) {
      if (seen.has(id)) continue;
      seen.add(id);
      list.push({
        id: `shortcut-${id}`,
        title: paletteShortcutLabel(id, m),
        subtitle:
          id === 'newItem' ? m.commandPaletteNewItemDescription : undefined,
        hint: formatPaletteShortcutHint(id, platform, m),
      });
    }

    list.push(
      {
        id: 'nav-move',
        title: m.commandPaletteMoveSelection,
        hint: '↑ / ↓',
      },
      {
        id: 'nav-run',
        title: m.commandPaletteRunSelection,
        hint: m.commandPaletteEnterKey,
      },
      {
        id: 'nav-close',
        title: m.commonClose,
        hint: m.commandPaletteEscapeKey,
      }
    );

    return list;
  }, [shortcuts, platform, m]);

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
          testID="shortcut-help-no-permission"
          icon="lock-closed-outline"
          tone="gray"
          title={m.screenNoPermissionTitle}
          description={m.screenNoPermissionDescription}
        />
      );
    }

    if (status === 'error') {
      if (offline) {
        return (
          <EmptyState
            testID="shortcut-help-offline"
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
          testID="shortcut-help-error"
          title={m.commonSomethingWentWrong}
          description={errorDescription}
          retryLabel={onRetry ? m.commonRetry : undefined}
          onRetry={onRetry}
        />
      );
    }

    if (status === 'empty') {
      if (offline) {
        return (
          <EmptyState
            testID="shortcut-help-offline"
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
          testID="shortcut-help-empty"
          icon="keypad-outline"
          tone="gray"
          title={m.commandPaletteNoResults}
        />
      );
    }

    return (
      <View style={{ gap: theme.space['3'] }}>
        {offline ? (
          <Banner
            testID="shortcut-help-offline-banner"
            tone="offline"
            title={m.screenOfflineTitle}
            description={m.screenOfflineDescription}
          />
        ) : null}

        <Section grouped>
          {rows.map((row, index) => (
            <ListRow
              key={row.id}
              testID={`palette-help-${row.id}`}
              title={row.title}
              subtitle={row.subtitle}
              trailing={<Badge label={row.hint} tone="neutral" calm />}
              divider={index < rows.length - 1}
            />
          ))}
        </Section>
      </View>
    );
  };

  return (
    <Sheet
      testID="palette-shortcut-help-sheet"
      visible={visible}
      onClose={onClose}
      title={m.commandPaletteShortcuts}
      closeLabel={m.commonClose}
    >
      {renderBody()}
    </Sheet>
  );
}
