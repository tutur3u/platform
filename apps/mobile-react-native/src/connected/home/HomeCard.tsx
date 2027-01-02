import React from 'react';
import { Pressable, View } from 'react-native';
import { formatMessage, getMessages, type Locale } from '../../l10n';
import {
  Button,
  type IconName,
  ListRow,
  SkeletonRows,
  type SorbetHueName,
  Text,
  useTheme,
} from '../../ui';

const MOST_ROWS = 5;

export interface HomeCardRow {
  readonly id: string;
  readonly title: string;
  readonly detail?: string;
  /** What the screen reader says when the title alone is not clear. */
  readonly label?: string;
  readonly icon: IconName;
  readonly tone?: SorbetHueName;
}

/** What one card knows, whatever happened to the others. */
export interface HomeCardState {
  readonly status: 'loading' | 'ready' | 'problem';
  readonly rows: readonly HomeCardRow[];
  /** Why there is nothing to show, or why it could not be brought up to date. */
  readonly problem: string | null;
}

export function HomeCard({
  state: { status, rows, problem },
  name,
  empty,
  locale,
  testID,
  onOpen,
  onRetry,
  children,
}: {
  readonly state: HomeCardState;
  readonly name: string;
  readonly empty: string;
  readonly locale: Locale;
  readonly testID: string;
  readonly onOpen: () => void;
  readonly onRetry: () => void;
  /** Shown in place of the rows. */
  readonly children?: React.ReactNode;
}) {
  const theme = useTheme();
  const m = getMessages(locale);
  if (status === 'loading') {
    return <SkeletonRows count={2} loadingLabel={m.commonLoading} />;
  }
  const notice = problem ? (
    <View style={{ gap: theme.space['2'], alignItems: 'flex-start' }}>
      <Text variant="body-sm" tone="muted" accessibilityRole="alert">
        {problem}
      </Text>
      <Button
        testID={`${testID}-retry`}
        label={m.commonRetry}
        accessibilityLabel={`${m.commonRetry}: ${name}`}
        size="sm"
        variant="ghost"
        onPress={onRetry}
      />
    </View>
  ) : null;
  if (status === 'problem') return notice;
  if (children) {
    return (
      <View style={{ gap: theme.space['2'] }}>
        {notice}
        {children}
      </View>
    );
  }

  const more = rows.length - MOST_ROWS;
  return (
    <View style={{ gap: theme.space['1'] }}>
      {notice}
      {rows.length === 0 ? (
        <Pressable
          testID={testID}
          accessibilityRole="button"
          accessibilityLabel={`${name}. ${empty}`}
          onPress={onOpen}
          style={{
            minHeight: theme.mobile.touchTarget,
            justifyContent: 'center',
          }}
        >
          <Text>{empty}</Text>
        </Pressable>
      ) : null}
      {rows
        .slice(0, MOST_ROWS)
        .map(({ id, title, detail, label, icon, tone }) => (
          <ListRow
            key={id}
            testID={`${testID}-${id}`}
            title={title}
            subtitle={detail}
            accessibilityLabel={label}
            leadingIcon={icon}
            leadingTone={tone}
            onPress={onOpen}
          />
        ))}
      {more > 0 ? (
        <ListRow
          testID={`${testID}-more`}
          title={formatMessage(m.homeMoreItems, { count: more }, locale)}
          showChevron
          onPress={onOpen}
        />
      ) : null}
    </View>
  );
}
