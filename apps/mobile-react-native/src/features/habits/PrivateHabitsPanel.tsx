import React, { useEffect, useState } from 'react';
import { AppState, StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import { Button, Card, Sheet, Text, TextField, useTheme } from '../../ui';
import { privateHabitMessages } from './privateHabitMessages';
import {
  clockText,
  emptyDay,
  limits,
  localDay,
  validTotal,
  type Metric,
} from './privateHabits';
import type { PrivateHabitController } from './usePrivateHabits';

interface Props {
  controller: PrivateHabitController;
  locale: Locale;
}

export function PrivateHabitsButton({ controller, locale }: Props) {
  const [open, setOpen] = useState(false);
  const m = privateHabitMessages[locale];
  return (
    <>
      <Button
        label={m.title}
        icon="lock-closed-outline"
        variant="secondary"
        testID="private-habits-open"
        onPress={() => setOpen(true)}
      />
      {open ? (
        <Sheet
          title={m.title}
          visible
          closeLabel={getMessages(locale).commonClose}
          onClose={() => setOpen(false)}
        >
          <PrivateHabitsPanel controller={controller} locale={locale} />
        </Sheet>
      ) : null}
    </>
  );
}

export function PrivateHabitsPanel({ controller, locale }: Props) {
  const m = privateHabitMessages[locale];
  const common = getMessages(locale);
  const theme = useTheme();
  const [offset, setOffset] = useState(0);
  const { data, busy, error, apply } = controller;
  const day = offset ? localDay(Date.now(), offset) : controller.day;
  const totals = data?.days[day] ?? emptyDay;
  const group = { gap: theme.space['2'] };
  return (
    <View style={group}>
      <Text tone="muted" variant="small">
        {m.privacy}
      </Text>
      {error ? (
        <Text accessibilityRole="alert" tone="destructive">
          {m[error]}
        </Text>
      ) : null}
      {!data ? (
        error ? (
          <Button label={common.commonRetry} onPress={controller.reload} />
        ) : (
          <Text>{common.commonLoading}</Text>
        )
      ) : (
        <>
          <View style={styles.row}>
            <Button
              label={m.earlier}
              variant="outline"
              disabled={busy || offset === 6}
              onPress={() => setOffset(offset + 1)}
            />
            <Text accessibilityLiveRegion="polite">
              {offset ? day : m.today}
            </Text>
            <Button
              label={m.later}
              variant="outline"
              disabled={busy || !offset}
              onPress={() => setOffset(offset - 1)}
            />
          </View>
          {(['water', 'focus'] as const).map((metric) => (
            <Card key={metric}>
              <View style={group}>
                <Text variant="ui" accessibilityLiveRegion="polite">
                  {m[metric]} ·{' '}
                  {metric === 'water'
                    ? `${totals.water} mL`
                    : clockText(totals.focus)}
                </Text>
                {!offset && metric === 'water' ? (
                  <View style={styles.row}>
                    {([150, 250, 500] as const).map((ml) => (
                      <Button
                        key={ml}
                        label={`+${ml} mL`}
                        accessibilityLabel={`${m.add} ${ml} mL`}
                        variant={ml === 250 ? 'primary' : 'secondary'}
                        testID={`private-water-${ml}`}
                        disabled={busy}
                        onPress={() => void apply({ type: 'water', ml })}
                      />
                    ))}
                  </View>
                ) : null}
                {!offset && metric === 'focus' ? (
                  data.startedAt === null ? (
                    <Button
                      label={m.start}
                      icon="play-outline"
                      disabled={busy}
                      onPress={() => void apply({ type: 'start' })}
                    />
                  ) : (
                    <FocusTimer
                      controller={controller}
                      locale={locale}
                      startedAt={data.startedAt}
                    />
                  )
                ) : null}
                <Correction
                  key={`${day}-${totals[metric]}`}
                  controller={controller}
                  locale={locale}
                  metric={metric}
                  day={day}
                  value={totals[metric]}
                  canUndo={totals.undo?.[metric] !== undefined}
                />
              </View>
            </Card>
          ))}
        </>
      )}
    </View>
  );
}

function FocusTimer({
  controller,
  locale,
  startedAt,
}: Props & { startedAt: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | undefined;
    function update(active: boolean) {
      clearInterval(timer);
      if (!active) return;
      setNow(Date.now());
      timer = setInterval(() => setNow(Date.now()), 1000);
    }
    update(AppState.currentState !== 'background');
    const subscription = AppState.addEventListener('change', (state) => {
      update(state === 'active');
    });
    return () => {
      clearInterval(timer);
      subscription.remove();
    };
  }, []);
  const m = privateHabitMessages[locale];
  const elapsed = Math.floor((now - startedAt) / 1000);
  const tooLong = elapsed + (controller.today?.focus ?? 0) > limits.focus;
  return (
    <>
      <Text accessibilityRole="timer" variant="ui">
        {clockText(Math.max(0, elapsed))}
      </Text>
      <Text tone="muted" variant="small">
        {elapsed < 0 ? m.clock : tooLong ? m.timeLimit : m.finishDay}
      </Text>
      <View style={styles.row}>
        <Button
          label={m.finish}
          disabled={controller.busy || elapsed < 1 || tooLong}
          onPress={() => void controller.apply({ type: 'finish' })}
        />
        <Button
          label={m.discard}
          variant="outline"
          disabled={controller.busy}
          onPress={() => void controller.apply({ type: 'discard' })}
        />
      </View>
    </>
  );
}

interface CorrectionProps extends Props {
  metric: Metric;
  day: string;
  value: number;
  canUndo: boolean;
}

function Correction({
  metric,
  day,
  value,
  canUndo,
  controller,
  locale,
}: CorrectionProps) {
  const m = privateHabitMessages[locale];
  const common = getMessages(locale);
  const [editing, setEditing] = useState(false);
  const focus = metric === 'focus';
  const [amount, setAmount] = useState('');
  const [seconds, setSeconds] = useState('');
  const total = focus ? Number(amount) * 60 + Number(seconds) : Number(amount);
  const valid =
    /^\d+$/.test(amount) &&
    validTotal(metric, total) &&
    (!focus || (/^\d{1,2}$/.test(seconds) && Number(seconds) < 60));
  const { busy, apply } = controller;
  if (!editing) {
    return (
      <View style={styles.row}>
        <Button
          label={m.edit}
          accessibilityLabel={`${m.edit} · ${m[metric]}`}
          variant="ghost"
          disabled={busy}
          onPress={() => {
            setAmount(String(focus ? Math.floor(value / 60) : value));
            setSeconds(String(value % 60));
            setEditing(true);
          }}
        />
        {canUndo ? (
          <Button
            label={m.undo}
            accessibilityLabel={`${m.undo} · ${m[metric]}`}
            variant="outline"
            disabled={busy}
            testID={`private-undo-${metric}`}
            onPress={() => void apply({ type: 'undo', metric, day })}
          />
        ) : null}
      </View>
    );
  }
  return (
    <>
      <TextField
        label={focus ? m.minutes : `${m.water} (mL)`}
        value={amount}
        onChangeText={setAmount}
        placeholder="0"
        keyboardType="number-pad"
        editable={!busy}
        maxLength={5}
        errorText={valid ? undefined : m.invalid}
      />
      {focus ? (
        <TextField
          label={m.seconds}
          value={seconds}
          onChangeText={setSeconds}
          placeholder="00"
          keyboardType="number-pad"
          editable={!busy}
          maxLength={2}
        />
      ) : null}
      <View style={styles.row}>
        <Button
          label={common.commonSave}
          disabled={!valid || busy}
          onPress={async () => {
            if (await apply({ type: 'correct', metric, day, value: total })) {
              setEditing(false);
            }
          }}
        />
        <Button
          label={common.commonCancel}
          variant="ghost"
          disabled={busy}
          onPress={() => setEditing(false)}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
});
