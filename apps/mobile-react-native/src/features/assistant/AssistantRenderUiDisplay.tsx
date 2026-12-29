import React from 'react';
import { StyleSheet, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { getMessages, type Locale } from '../../l10n';
import {
  Avatar,
  Badge,
  Banner,
  Button,
  Card,
  ListRow,
  Text,
  useTheme,
  type IconName,
} from '../../ui';
import { AssistantFormattedAnswer } from './AssistantFormattedAnswer';
import {
  formatUnknownResultAsPlainText,
  parseRenderUiNumber,
  type RenderUiElementNode,
} from './assistantRenderUiParser';
import type {
  AssistantRenderUiTasksInsight,
  AssistantRenderUiTimeStats,
  SafeToolLink,
} from './chatTypes';
import { resolveSafeToolUrl } from './toolUrl';

function asString(value: unknown): string {
  return typeof value === 'string' ? value : '';
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function mapRenderIcon(name: string): IconName {
  switch (name) {
    case 'Calendar':
      return 'calendar-outline';
    case 'Wallet':
      return 'wallet-outline';
    case 'Check':
      return 'checkmark-circle-outline';
    case 'AlertTriangle':
      return 'warning-outline';
    case 'Clock':
      return 'time-outline';
    case 'TrendingUp':
      return 'trending-up-outline';
    case 'TrendingDown':
      return 'trending-down-outline';
    case 'BookOpen':
      return 'book-outline';
    default:
      return 'sparkles-outline';
  }
}

function mapBadgeTone(variant: string) {
  if (variant === 'success') return 'green' as const;
  if (variant === 'warning') return 'orange' as const;
  if (variant === 'error') return 'destructive' as const;
  return 'neutral' as const;
}

function mapBannerTone(variant: string) {
  if (variant === 'success') return 'success' as const;
  if (variant === 'warning') return 'warning' as const;
  if (variant === 'error') return 'error' as const;
  return 'info' as const;
}

export interface RenderUiDisplayElementProps {
  readonly scopeKey: string;
  readonly conversationId: string | null;
  readonly elementId: string;
  readonly node: RenderUiElementNode;
  readonly renderedChildren: React.ReactNode;
  readonly renderChildById: (childId: string) => React.ReactNode;
  readonly locale: Locale;
  readonly testID: string;
  readonly canManage: boolean;
  readonly offline: boolean;
  readonly locked: boolean;
  readonly hasActionHandler: boolean;
  readonly selectedTabId: string | undefined;
  readonly onSelectTab: (tabId: string) => void;
  readonly onUiAction: (label: string) => void;
  readonly onRequestOpenLink?: (link: SafeToolLink) => void;
  readonly isOwnMediaUrl: (url: string) => boolean;
  readonly tasksInsight: AssistantRenderUiTasksInsight | null;
  readonly timeStats: AssistantRenderUiTimeStats | null;
}

/**
 * Renders non-form display elements for `AssistantRenderUiCard`, degrading any
 * unknown element type safely to plain text without crashing.
 */
export function AssistantRenderUiDisplayElement({
  scopeKey,
  conversationId,
  elementId,
  node,
  renderedChildren,
  renderChildById,
  locale,
  testID,
  canManage,
  offline,
  locked,
  hasActionHandler,
  selectedTabId,
  onSelectTab,
  onUiAction,
  onRequestOpenLink,
  isOwnMediaUrl,
  tasksInsight,
  timeStats,
}: RenderUiDisplayElementProps) {
  const theme = useTheme();
  const m = getMessages(locale);
  const props = node.props;

  switch (node.type) {
    case 'Card':
      return (
        <Card style={{ gap: theme.space['2'] }}>
          {asString(props.title) ? (
            <Text variant="heading">{asString(props.title)}</Text>
          ) : null}
          {asString(props.description) ? (
            <Text variant="small" tone="muted">
              {asString(props.description)}
            </Text>
          ) : null}
          {renderedChildren}
        </Card>
      );
    case 'Stack':
      return (
        <View
          style={[
            props.direction === 'horizontal' ? styles.wrapRow : styles.column,
            { gap: theme.space['2'] },
          ]}
        >
          {renderedChildren}
        </View>
      );
    case 'Grid':
      return (
        <View style={[styles.wrapRow, { gap: theme.space['2'] }]}>
          {renderedChildren}
        </View>
      );
    case 'Icon':
      return (
        <Ionicons
          name={mapRenderIcon(asString(props.name))}
          size={18}
          color={theme.colors.foreground}
          accessible={false}
        />
      );
    case 'Text': {
      const text = asString(props.content) || asString(props.text);
      const variant = asString(props.variant);
      if (variant === 'h1' || variant === 'h2') {
        return <Text variant="heading">{text}</Text>;
      }
      if (variant === 'h3' || variant === 'h4') {
        return <Text variant="ui">{text}</Text>;
      }
      if (variant === 'small' || variant === 'tiny') {
        return (
          <Text variant="small" tone="muted">
            {text}
          </Text>
        );
      }
      return (
        <AssistantFormattedAnswer
          scopeKey={scopeKey}
          conversationId={conversationId}
          content={text}
          isOwnMediaUrl={isOwnMediaUrl}
          locale={locale}
          onRequestOpenLink={onRequestOpenLink}
          testID={`${testID}-text-${elementId}`}
        />
      );
    }
    case 'Badge':
      return (
        <Badge
          label={asString(props.label)}
          tone={mapBadgeTone(asString(props.variant))}
        />
      );
    case 'Avatar': {
      const safeAvatar = resolveSafeToolUrl(asString(props.src));
      const allowedUri =
        safeAvatar !== null &&
        typeof isOwnMediaUrl === 'function' &&
        isOwnMediaUrl(safeAvatar.href) === true
          ? safeAvatar.href
          : null;
      return <Avatar name={asString(props.fallback) || '?'} uri={allowedUri} />;
    }
    case 'Separator':
      return (
        <View
          style={[styles.separator, { backgroundColor: theme.colors.border }]}
        />
      );
    case 'Callout':
      return (
        <Banner
          title={
            asString(props.title) ||
            asString(props.content) ||
            asString(props.text)
          }
          description={
            asString(props.title)
              ? asString(props.content) || asString(props.text) || undefined
              : undefined
          }
          tone={mapBannerTone(asString(props.variant))}
        />
      );
    case 'ListItem': {
      const actionId = asString(props.action);
      const title = asString(props.title);
      return (
        <Card padded={false}>
          <ListRow
            title={title}
            subtitle={asString(props.subtitle) || undefined}
            value={asString(props.trailing) || undefined}
            leadingIcon={mapRenderIcon(asString(props.icon))}
            disabled={!canManage || offline || locked}
            onPress={
              actionId && title && hasActionHandler
                ? () => onUiAction(title)
                : undefined
            }
          />
        </Card>
      );
    }
    case 'Progress': {
      const pct = Math.max(
        0,
        Math.min(100, parseRenderUiNumber(props.value) ?? 0)
      );
      return (
        <Card style={{ gap: theme.space['1.5'] }}>
          {asString(props.label) ? (
            <Text variant="ui-sm">{asString(props.label)}</Text>
          ) : null}
          <View
            style={[
              styles.progressTrack,
              {
                backgroundColor: theme.colors.surfaceSunken,
                borderRadius: theme.radius.full,
              },
            ]}
          >
            <View
              style={[
                styles.progressFill,
                {
                  width: `${pct}%`,
                  backgroundColor: theme.colors.primary,
                  borderRadius: theme.radius.full,
                },
              ]}
            />
          </View>
          {props.showValue === true ? (
            <Text variant="small" tone="muted">{`${Math.round(pct)}%`}</Text>
          ) : null}
        </Card>
      );
    }
    case 'Tabs': {
      const tabs = (Array.isArray(props.tabs) ? props.tabs : [])
        .filter(isRecord)
        .map((t) => ({ id: asString(t.id), label: asString(t.label) }))
        .filter((t) => t.id.length > 0);
      const activeTab =
        selectedTabId ?? (asString(props.defaultTab) || tabs[0]?.id || '');
      return (
        <View style={{ gap: theme.space['2'] }}>
          <View style={[styles.wrapRow, { gap: theme.space['1.5'] }]}>
            {tabs.map((tab) => (
              <Button
                key={tab.id}
                label={tab.label}
                size="sm"
                variant={activeTab === tab.id ? 'primary' : 'outline'}
                onPress={() => onSelectTab(tab.id)}
              />
            ))}
          </View>
          {activeTab && node.children.includes(activeTab)
            ? renderChildById(activeTab)
            : null}
        </View>
      );
    }
    case 'BarChart': {
      const rows = (Array.isArray(props.data) ? props.data : []).filter(
        isRecord
      );
      const maxVal = rows.reduce(
        (acc, item) => Math.max(acc, parseRenderUiNumber(item.value) ?? 0),
        0
      );
      return (
        <Card style={{ gap: theme.space['2'] }}>
          {rows.map((item, idx) => {
            const val = parseRenderUiNumber(item.value) ?? 0;
            const pct =
              maxVal > 0 ? Math.max(4, Math.round((val / maxVal) * 100)) : 0;
            return (
              <View key={idx} style={{ gap: 4 }}>
                <View style={styles.rowBetween}>
                  <Text variant="small">{asString(item.label)}</Text>
                  <Text variant="small" tone="muted">
                    {String(Math.round(val))}
                  </Text>
                </View>
                <View
                  style={[
                    styles.progressTrack,
                    { backgroundColor: theme.colors.surfaceSunken },
                  ]}
                >
                  <View
                    style={[
                      styles.progressFill,
                      {
                        width: `${pct}%`,
                        backgroundColor: theme.colors.primary,
                      },
                    ]}
                  />
                </View>
              </View>
            );
          })}
        </Card>
      );
    }
    case 'ArticleHeader':
      return (
        <Card style={{ gap: theme.space['1'] }}>
          {asString(props.eyebrow) ? (
            <Text variant="label" tone="muted">
              {asString(props.eyebrow)}
            </Text>
          ) : null}
          <Text variant="heading">{asString(props.title)}</Text>
          {asString(props.subtitle) ? (
            <Text variant="body-sm" tone="muted">
              {asString(props.subtitle)}
            </Text>
          ) : null}
        </Card>
      );
    case 'InsightSection':
      return (
        <Card style={{ gap: theme.space['2'] }}>
          {asString(props.title) ? (
            <Text variant="heading">{asString(props.title)}</Text>
          ) : null}
          {asString(props.summary) ? (
            <Text variant="body-sm" tone="muted">
              {asString(props.summary)}
            </Text>
          ) : null}
          {renderedChildren}
        </Card>
      );
    case 'KeyPoints': {
      const points = Array.isArray(props.points)
        ? props.points.map((p) => formatUnknownResultAsPlainText(p))
        : [];
      const ordered = props.ordered === true;
      return (
        <Card style={{ gap: theme.space['1.5'] }}>
          {asString(props.title) ? (
            <Text variant="ui">{asString(props.title)}</Text>
          ) : null}
          {points.map((point, idx) => (
            <Text key={idx} variant="body-sm">
              {ordered ? `${idx + 1}. ${point}` : `\u2022 ${point}`}
            </Text>
          ))}
        </Card>
      );
    }
    case 'SourceList': {
      const sources = (
        Array.isArray(props.sources) ? props.sources : []
      ).filter(isRecord);
      return (
        <Card style={{ gap: theme.space['2'] }}>
          {asString(props.title) ? (
            <Text variant="ui">{asString(props.title)}</Text>
          ) : null}
          {sources.map((src, idx) => {
            const safeLink = resolveSafeToolUrl(asString(src.url));
            return (
              <View key={idx} style={{ gap: 2 }}>
                {asString(src.title) ? (
                  <Text variant="ui-sm">{asString(src.title)}</Text>
                ) : null}
                {asString(src.publisher) ? (
                  <Text variant="small" tone="muted">
                    {asString(src.publisher)}
                  </Text>
                ) : null}
                {safeLink ? (
                  <Button
                    testID={`${testID}-source-${idx}`}
                    label={`${m.meetOpenLink}: ${safeLink.host}`}
                    size="sm"
                    variant="ghost"
                    onPress={
                      onRequestOpenLink
                        ? () => onRequestOpenLink(safeLink)
                        : undefined
                    }
                  />
                ) : null}
              </View>
            );
          })}
        </Card>
      );
    }
    case 'Stat':
    case 'Metric':
      return (
        <Card style={{ gap: 4 }}>
          <Text variant="small" tone="muted">
            {asString(props.label) || asString(props.title)}
          </Text>
          <Text variant="heading">{asString(props.value)}</Text>
          {asString(props.trendValue) ? (
            <Text variant="small" tone="muted">
              {`${asString(props.trend)} ${asString(props.trendValue)}`.trim()}
            </Text>
          ) : null}
        </Card>
      );
    case 'MyTasks': {
      const allTasks = tasksInsight
        ? [
            ...tasksInsight.overdue,
            ...tasksInsight.today,
            ...tasksInsight.upcoming,
          ].slice(0, 8)
        : [];
      return (
        <Card style={{ gap: theme.space['1.5'] }}>
          <Text variant="heading">{m.dashboardAssignedToMe}</Text>
          {allTasks.map((task) => (
            <ListRow
              key={task.id}
              title={task.name}
              subtitle={
                [task.listName, task.boardName].filter(Boolean).join(' · ') ||
                undefined
              }
              value={task.endDateLabel ?? undefined}
            />
          ))}
        </Card>
      );
    }
    case 'TimeTrackingStats':
      return (
        <Card style={{ gap: 4 }}>
          <Text variant="heading">{m.timerStatsTitle}</Text>
          {timeStats ? (
            <>
              <Text variant="body-sm">{`${timeStats.totalDurationSeconds}s`}</Text>
              <Text variant="small" tone="muted">
                {`${timeStats.sessionCount} · ${timeStats.categoryCount}`}
              </Text>
            </>
          ) : (
            <Text variant="small" tone="muted">
              {m.commonLoading}
            </Text>
          )}
        </Card>
      );
    default: {
      const plain = formatUnknownResultAsPlainText(props);
      return (
        <Card testID={`${testID}-unknown-${elementId}`} style={{ gap: 4 }}>
          <Badge label={m.assistantUnknownResultLabel} tone="neutral" />
          <Text variant="body-sm">
            {plain || node.type || m.assistantToolStepDone}
          </Text>
        </Card>
      );
    }
  }
}

const styles = StyleSheet.create({
  column: { flexDirection: 'column' },
  wrapRow: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center' },
  rowBetween: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  separator: { height: StyleSheet.hairlineWidth, width: '100%' },
  progressTrack: { height: 8, width: '100%', overflow: 'hidden' },
  progressFill: { height: '100%' },
});
