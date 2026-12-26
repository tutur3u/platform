import React from 'react';
import { StyleSheet, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Badge,
  Card,
  IconButton,
  ListRow,
  Text,
  useTheme,
  type BadgeTone,
  type IconName,
} from '../../ui';
import {
  formatTaskLinkLabel,
  inspectOpenableLink,
  isTaskLinkRemovable,
  normalizeTaskLinkKind,
  type TaskLinkGroup,
} from './taskHistoryLogic';
import type { TaskLink, TaskLinkKind, TaskLinkState } from './taskHistoryTypes';

function linkKindIcon(kind: TaskLinkKind): IconName {
  switch (kind) {
    case 'pullRequest':
      return 'git-pull-request-outline';
    case 'commit':
      return 'git-commit-outline';
    case 'ciRun':
      return 'git-network-outline';
    case 'issue':
      return 'alert-circle-outline';
    case 'doc':
      return 'document-text-outline';
    case 'url':
      return 'link-outline';
  }
}

function linkStateTone(state: TaskLinkState): BadgeTone {
  switch (state) {
    case 'open':
    case 'success':
      return 'green';
    case 'merged':
      return 'purple';
    case 'closed':
    case 'failure':
      return 'red';
    case 'pending':
      return 'orange';
    case 'draft':
    case 'cancelled':
      return 'gray';
  }
}

export interface TaskLinkGroupListProps {
  groups: readonly TaskLinkGroup[];
  locale: Locale;
  canShowRemove: boolean;
  enabled: boolean;
  offline: boolean;
  removeLocked: boolean;
  onOpenLink?: (url: string) => void;
  onRequestRemove: (link: TaskLink) => void;
}

export function TaskLinkGroupList({
  groups,
  locale,
  canShowRemove,
  enabled,
  offline,
  removeLocked,
  onOpenLink,
  onRequestRemove,
}: TaskLinkGroupListProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  return (
    <>
      {groups.map((group) => (
        <View key={group.kind} style={{ gap: theme.space['1.5'] }}>
          <Text variant="label" tone="muted">
            {formatMessage(m.taskCollabLinkKind, { kind: group.kind }, locale)}
          </Text>
          <Card padded={false}>
            {group.links.map((link, idx) => {
              const openable = inspectOpenableLink(link.url);
              const label = formatTaskLinkLabel(link);
              const subtitle = openable
                ? link.legacy
                  ? `${openable.host} · ${m.taskCollabLegacyLinkHint}`
                  : openable.host
                : `${m.taskCollabUnsupportedLink} · ${link.url}`;
              const removable = canShowRemove && isTaskLinkRemovable(link);
              const rowKey = link.id ?? link.url;
              const stateLabel = link.state
                ? formatMessage(
                    m.taskCollabLinkState,
                    { state: link.state },
                    locale
                  )
                : '';

              return (
                <ListRow
                  key={rowKey}
                  testID={`task-link-${rowKey}`}
                  leadingIcon={linkKindIcon(normalizeTaskLinkKind(link.kind))}
                  title={label}
                  subtitle={subtitle}
                  divider={idx < group.links.length - 1}
                  onPress={
                    openable && onOpenLink
                      ? () => onOpenLink(openable.href)
                      : undefined
                  }
                  trailing={
                    stateLabel.length > 0 || removable ? (
                      <View
                        style={[styles.trailingRow, { gap: theme.space['1'] }]}
                      >
                        {link.state && stateLabel.length > 0 ? (
                          <Badge
                            label={stateLabel}
                            tone={linkStateTone(link.state)}
                          />
                        ) : null}
                        {removable ? (
                          <IconButton
                            testID={`task-link-remove-${link.id}`}
                            icon="close"
                            size={18}
                            accessibilityLabel={m.taskCollabRemoveLink}
                            disabled={!enabled || offline || removeLocked}
                            onPress={() => onRequestRemove(link)}
                          />
                        ) : null}
                      </View>
                    ) : undefined
                  }
                />
              );
            })}
          </Card>
        </View>
      ))}
    </>
  );
}

const styles = StyleSheet.create({
  trailingRow: {
    flexDirection: 'row',
    alignItems: 'center',
  },
});
