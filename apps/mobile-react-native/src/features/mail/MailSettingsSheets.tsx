import React, { useEffect, useMemo, useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Badge,
  ListRow,
  Select,
  Sheet,
  useTheme,
  type SelectOption,
} from '../../ui';
import type {
  MailSwipeAction,
  MailSwipePreferencesValue,
} from './mailSettingsTypes';

export interface MailSwipeActionsSheetProps {
  /** Required account and workspace scope key; changing it closes the sheet. */
  scopeKey: string;
  visible: boolean;
  preferences: MailSwipePreferencesValue;
  onChange: (next: MailSwipePreferencesValue) => void;
  onClose: () => void;
  locale?: Locale;
}

export function MailSwipeActionsSheet({
  scopeKey,
  visible,
  preferences,
  onChange,
  onClose,
  locale = 'en',
}: MailSwipeActionsSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const prevScopeRef = useRef(scopeKey);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onClose();
    }
  }, [onClose, scopeKey, visible]);

  const swipeOptions = useMemo<readonly SelectOption<MailSwipeAction>[]>(
    () => [
      { value: 'archive', label: m.mailArchive },
      { value: 'trash', label: m.mailTrash },
      { value: 'read', label: m.mailSwipeRead },
      { value: 'star', label: m.mailSwipeStar },
      { value: 'move', label: m.mailSwipeMove },
      { value: 'snooze', label: m.mailSnooze },
      { value: 'mute', label: m.mailMute },
      { value: 'none', label: m.mailSwipeNone },
    ],
    [
      m.mailArchive,
      m.mailMute,
      m.mailSnooze,
      m.mailSwipeMove,
      m.mailSwipeNone,
      m.mailSwipeRead,
      m.mailSwipeStar,
      m.mailTrash,
    ]
  );

  return (
    <Sheet
      testID="mail-swipe-actions-sheet"
      visible={visible}
      onClose={onClose}
      title={m.mailSwipeActions}
      closeLabel={m.commonClose}
    >
      <View key={scopeKey} style={{ gap: theme.space['3'] }}>
        <Select<MailSwipeAction>
          testID="mail-swipe-right-select"
          label={m.mailSwipeRight}
          value={preferences.right}
          options={swipeOptions}
          placeholder={m.mailSelectSwipeActionPlaceholder}
          closeLabel={m.commonClose}
          onChange={(right) => onChange({ ...preferences, right })}
        />
        <Select<MailSwipeAction>
          testID="mail-swipe-left-select"
          label={m.mailSwipeLeft}
          value={preferences.left}
          options={swipeOptions}
          placeholder={m.mailSelectSwipeActionPlaceholder}
          closeLabel={m.commonClose}
          onChange={(left) => onChange({ ...preferences, left })}
        />
      </View>
    </Sheet>
  );
}

export interface MailKeyboardShortcutsSheetProps {
  visible: boolean;
  onClose: () => void;
  locale?: Locale;
}

export function MailKeyboardShortcutsSheet({
  visible,
  onClose,
  locale = 'en',
}: MailKeyboardShortcutsSheetProps) {
  const m = getMessages(locale);

  const shortcuts = useMemo(
    () => [
      { id: 'navigate', keys: 'J / K', label: m.mailKeyboardNavigate },
      { id: 'open', keys: 'Enter / O', label: m.commonOpen },
      { id: 'archive', keys: 'E', label: m.mailArchive },
      { id: 'delete', keys: '#', label: m.commonDelete },
      { id: 'reply', keys: 'R', label: m.mailReply },
      { id: 'reply-all', keys: 'A', label: m.mailReplyAll },
      { id: 'forward', keys: 'F', label: m.mailForward },
      { id: 'unread', keys: 'U', label: m.mailMarkUnread },
      { id: 'star', keys: 'S', label: m.mailSwipeStar },
      { id: 'select', keys: 'X', label: m.mailKeyboardSelect },
      { id: 'select-all', keys: 'Shift + X', label: m.mailSelectAll },
      { id: 'compose', keys: 'C', label: m.mailCompose },
      { id: 'search', keys: '/', label: m.mailSearch },
      { id: 'help', keys: '?', label: m.mailKeyboardShortcuts },
      { id: 'back', keys: 'Esc', label: m.mailKeyboardBack },
    ],
    [
      m.commonDelete,
      m.commonOpen,
      m.mailArchive,
      m.mailCompose,
      m.mailForward,
      m.mailKeyboardBack,
      m.mailKeyboardNavigate,
      m.mailKeyboardSelect,
      m.mailKeyboardShortcuts,
      m.mailMarkUnread,
      m.mailReply,
      m.mailReplyAll,
      m.mailSearch,
      m.mailSelectAll,
      m.mailSwipeStar,
    ]
  );

  return (
    <Sheet
      testID="mail-keyboard-shortcuts-sheet"
      visible={visible}
      onClose={onClose}
      title={m.mailKeyboardShortcuts}
      closeLabel={m.commonClose}
    >
      <View style={styles.list}>
        {shortcuts.map((item, index) => (
          <ListRow
            key={item.id}
            testID={`mail-shortcut-${item.id}`}
            title={item.label}
            divider={index < shortcuts.length - 1}
            trailing={<Badge label={item.keys} tone="gray" calm />}
          />
        ))}
      </View>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  list: {
    width: '100%',
  },
});
