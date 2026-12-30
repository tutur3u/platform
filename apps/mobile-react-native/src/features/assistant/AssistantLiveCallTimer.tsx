import React, { useEffect, useState } from 'react';
import { getMessages, type Locale } from '../../l10n';
import { Text } from '../../ui';
import { formatLiveCallDuration } from './callTypes';

export interface AssistantLiveCallTimerProps {
  /** Timestamp when the call first connected (Date or epoch ms). */
  startedAt: Date | number;
  locale?: Locale;
  /** Optional clock provider for deterministic tests. */
  clock?: () => number;
  testID?: string;
}

function toTimestampMs(value: Date | number): number {
  return value instanceof Date ? value.getTime() : value;
}

/**
 * Elapsed call timer aligned to whole seconds so the surrounding call screen
 * does not re-render on each tick.
 */
export function AssistantLiveCallTimer({
  startedAt,
  locale = 'en',
  clock = Date.now,
  testID = 'assistant-live-call-timer',
}: AssistantLiveCallTimerProps) {
  const m = getMessages(locale);
  const startedMs = toTimestampMs(startedAt);
  const [, setTick] = useState(0);

  useEffect(() => {
    let timeoutId: ReturnType<typeof setTimeout> | null = null;
    let active = true;

    const schedule = () => {
      const elapsed = Math.max(0, clock() - startedMs);
      const remainder = 1000 - (elapsed % 1000);
      const delay = Math.max(1, Math.min(1000, remainder));
      timeoutId = setTimeout(() => {
        if (!active) return;
        setTick((value) => value + 1);
        schedule();
      }, delay);
    };

    schedule();
    return () => {
      active = false;
      if (timeoutId !== null) clearTimeout(timeoutId);
    };
  }, [clock, startedMs]);

  const elapsedMs = Math.max(0, clock() - startedMs);
  const formatted = formatLiveCallDuration(elapsedMs);

  return (
    <Text
      testID={testID}
      variant="numeric"
      tone="muted"
      accessibilityLabel={m.assistantLiveCallDuration}
      accessibilityValue={{ text: formatted }}
    >
      {formatted}
    </Text>
  );
}
