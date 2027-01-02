import React, { useEffect, useState } from 'react';
import { View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  Card,
  IconButton,
  Text,
  useSubmitLock,
  useTheme,
} from '../../ui';
import { Garden } from './Garden';
import {
  cardIds,
  defaultLayout,
  editLayout,
  type CardId,
  type HomeLayout,
  type PersonalProgress,
} from './homeLayout';
import type { HomePreferences } from './homePreferences';

export interface HomeContent {
  preferences: HomePreferences;
  cards: Partial<Record<Exclude<CardId, 'garden'>, React.ReactNode>>;
  /** Current member's entries for this week and current tracker streaks. */
  progress?: PersonalProgress;
}

export function HomeCards({
  home,
  locale,
}: {
  home: HomeContent;
  locale: Locale;
}) {
  const m = getMessages(locale);
  const theme = useTheme();
  const [rows, setRows] = useState<HomeLayout | null>(null);
  const [width, setWidth] = useState(0);
  const twoColumns = width >= 640;
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<'load' | 'save' | null>(null);
  const [reading, setReading] = useState(false);
  const [retry, setRetry] = useState(0);
  const save = useSubmitLock({ onError: () => setError('save') });
  const [preferences] = useState(home.preferences);

  useEffect(() => {
    let active = true;
    preferences.load().then(
      (layout) => {
        if (active) {
          setReading(false);
          setRows(layout);
        }
      },
      () => {
        if (active) {
          setReading(false);
          setRows(preferences.initial ?? defaultLayout());
          setError('load');
        }
      }
    );
    return () => {
      active = false;
    };
  }, [preferences, retry]);

  if (!rows) return null;

  const labels = {
    habits: m.homeCardsHabits,
    water: m.homeCardsWater,
    focus: m.homeCardsFocus,
    tasks: m.homeCardsTasks,
    calendar: m.homeCardsCalendar,
    'week-ahead': m.homeCardsWeekAhead,
    'tasks-week': m.homeCardsFinished,
    garden: m.homeCardsGarden,
  };
  const content = {
    ...home.cards,
    garden: home.progress ? (
      <Garden progress={home.progress} locale={locale} />
    ) : null,
  };
  const available = cardIds.filter((id) => content[id] != null);
  const visible = rows.filter(({ id }) => available.includes(id));
  if (!available.length) return null;

  return (
    <View style={{ gap: theme.space['2'] }}>
      {error === 'load' ? (
        <View>
          <Text accessibilityRole="alert" tone="muted">
            {m.homeCardsLoadError}
          </Text>
          {!editing ? (
            <Button
              label={m.commonRetry}
              variant="ghost"
              onPress={() => {
                setReading(true);
                setError(null);
                setRetry(retry + 1);
              }}
            />
          ) : null}
        </View>
      ) : null}
      {preferences.save ? (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
          <Button
            variant="ghost"
            size="sm"
            icon={editing ? 'checkmark-outline' : 'options-outline'}
            label={editing ? m.homeCardsDone : m.homeCardsEdit}
            disabled={reading}
            loading={save.isLocked}
            onPress={() => {
              if (!editing) return setEditing(true);
              setError(null);
              save.run(async () => {
                await preferences.save?.(rows);
                setEditing(false);
              });
            }}
          />
          {editing ? (
            <Button
              label={m.homeCardsReset}
              variant="ghost"
              size="sm"
              disabled={save.isLocked}
              onPress={() => setRows(preferences.initial ?? defaultLayout())}
            />
          ) : null}
        </View>
      ) : null}
      {error === 'save' ? (
        <Text accessibilityRole="alert" tone="destructive">
          {m.homeCardsSaveError}
        </Text>
      ) : null}
      <View
        testID="home-card-grid"
        onLayout={(event) => setWidth(event.nativeEvent.layout.width)}
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          columnGap: '2%',
          rowGap: theme.space['2'],
        }}
      >
        {visible.map(({ id, wide }, index) => (
          <Card
            key={id}
            testID={`home-card-${id}`}
            style={{
              // Leave rounding room before Yoga wraps, then grow to fill the row.
              flexGrow: 1,
              width: !twoColumns || editing || wide ? '100%' : '48%',
            }}
          >
            <Text variant="body-sm" tone="muted">
              {labels[id]}
            </Text>
            {editing ? (
              <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
                <IconButton
                  icon="arrow-up-outline"
                  accessibilityLabel={m.homeCardsUp + ' ' + labels[id]}
                  disabled={save.isLocked || index === 0}
                  onPress={() => setRows(editLayout(rows, id, 'up', available))}
                />
                <IconButton
                  icon="arrow-down-outline"
                  accessibilityLabel={m.homeCardsDown + ' ' + labels[id]}
                  disabled={save.isLocked || index === visible.length - 1}
                  onPress={() =>
                    setRows(editLayout(rows, id, 'down', available))
                  }
                />
                {twoColumns ? (
                  <IconButton
                    icon={wide ? 'contract-outline' : 'expand-outline'}
                    accessibilityLabel={
                      (wide ? m.homeCardsCompact : m.homeCardsWide) +
                      ' ' +
                      labels[id]
                    }
                    disabled={save.isLocked}
                    onPress={() => setRows(editLayout(rows, id, 'resize'))}
                  />
                ) : null}
                <IconButton
                  icon="remove-circle-outline"
                  accessibilityLabel={m.homeCardsRemove + ' ' + labels[id]}
                  disabled={save.isLocked}
                  onPress={() =>
                    setRows(
                      editLayout(
                        rows,
                        id,
                        'toggle',
                        available,
                        preferences.initial
                      )
                    )
                  }
                />
              </View>
            ) : (
              content[id]
            )}
          </Card>
        ))}
      </View>
      {editing
        ? available
            .filter((id) => !rows.some((row) => row.id === id))
            .map((id) => (
              <Button
                key={id}
                icon="add-outline"
                variant="outline"
                label={m.homeCardsAdd + ' ' + labels[id]}
                disabled={save.isLocked}
                onPress={() =>
                  setRows(
                    editLayout(
                      rows,
                      id,
                      'toggle',
                      available,
                      preferences.initial
                    )
                  )
                }
              />
            ))
        : null}
    </View>
  );
}
