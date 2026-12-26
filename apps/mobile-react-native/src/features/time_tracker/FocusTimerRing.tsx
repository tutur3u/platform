import React from 'react';
import { PixelRatio, StyleSheet, View } from 'react-native';
import type { PomodoroPhase } from '../../logic/time-tracker/types';
import { Text, useTheme } from '../../ui';
import { computeFocusRingProgress } from './partsHelpers';

export interface FocusTimerRingProps {
  /** Direct 0..1 progress override; if omitted, computed from whole `remainingSeconds` / `totalSeconds`. */
  progress?: number;
  /** Whole seconds remaining in the active phase. */
  remainingSeconds?: number;
  /** Whole seconds configured for the active phase. */
  totalSeconds?: number;
  phase: PomodoroPhase;
  remainingLabel: string;
  phaseLabel: string;
  /** Optional diameter override; defaults to Flutter's `168 * clamp(fontScale, 1, 2)` capped at 260. */
  size?: number;
  accessibilityLabel?: string;
  children?: React.ReactNode;
  testID?: string;
}

const STROKE_WIDTH = 10;

/**
 * Computes clockwise rotation angles (in degrees) for the right (`borderTop` + `borderRight`)
 * and left (`borderBottom` + `borderLeft`) semicircle arcs starting at 12 o'clock.
 * Because top+right borders cover `-45deg..+135deg` at `0deg`, both halves offset by `-135deg`.
 */
export function computeFocusRingAngles(progress: number): {
  readonly rightDeg: number;
  readonly leftDeg: number;
} {
  const clamped = Number.isFinite(progress)
    ? Math.max(0, Math.min(1, progress))
    : 0;
  const sweep = clamped * 360;
  return {
    rightDeg: Math.min(180, sweep) - 135,
    leftDeg: Math.max(0, sweep - 180) - 135,
  };
}

/**
 * Circular progress ring around the Pomodoro countdown, matching Flutter's
 * `FocusTimerRing` (`focus_timer_ring.dart`) with pure React Native views.
 */
export function FocusTimerRing({
  progress,
  remainingSeconds,
  totalSeconds,
  phase,
  remainingLabel,
  phaseLabel,
  size,
  accessibilityLabel,
  children,
  testID = 'focus-timer-ring',
}: FocusTimerRingProps) {
  const theme = useTheme();

  const rawProgress =
    progress !== undefined
      ? progress
      : remainingSeconds !== undefined && totalSeconds !== undefined
        ? computeFocusRingProgress(remainingSeconds, totalSeconds)
        : 0;
  const clamped = Number.isFinite(rawProgress)
    ? Math.max(0, Math.min(1, rawProgress))
    : 0;
  const percent = Math.round(clamped * 100);

  const fontScale = Math.max(1, Math.min(2, PixelRatio.getFontScale() || 1));
  const diameter = size ?? Math.min(260, Math.round(168 * fontScale));
  const half = diameter / 2;

  const arcColor =
    phase === 'focus'
      ? theme.colors.primary
      : phase === 'idle'
        ? theme.colors.borderStrong
        : theme.hues.green.ink;
  const trackColor = theme.colors.surfaceSunken;

  const { rightDeg, leftDeg } = computeFocusRingAngles(clamped);

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="progressbar"
      accessibilityLabel={
        accessibilityLabel ?? `${phaseLabel}, ${remainingLabel}`
      }
      accessibilityValue={{ min: 0, max: 100, now: percent }}
      style={[
        styles.root,
        {
          width: diameter,
          height: diameter,
          borderRadius: half,
        },
      ]}
    >
      {/* Background track ring */}
      <View
        testID={`${testID}-track`}
        pointerEvents="none"
        style={[
          StyleSheet.absoluteFill,
          {
            borderRadius: half,
            borderWidth: STROKE_WIDTH,
            borderColor: trackColor,
          },
        ]}
      />

      {/* Right semicircle arc (0% -> 50%) */}
      {clamped > 0 ? (
        <View
          pointerEvents="none"
          style={[
            styles.halfClip,
            {
              width: half,
              height: diameter,
              left: half,
            },
          ]}
        >
          <View
            testID={`${testID}-arc-right`}
            style={{
              width: diameter,
              height: diameter,
              left: -half,
              borderRadius: half,
              borderWidth: STROKE_WIDTH,
              borderColor: 'transparent',
              borderTopColor: arcColor,
              borderRightColor: arcColor,
              transform: [{ rotate: `${rightDeg}deg` }],
            }}
          />
        </View>
      ) : null}

      {/* Left semicircle arc (50% -> 100%) */}
      {clamped > 0.5 ? (
        <View
          pointerEvents="none"
          style={[
            styles.halfClip,
            {
              width: half,
              height: diameter,
              left: 0,
            },
          ]}
        >
          <View
            testID={`${testID}-arc-left`}
            style={{
              width: diameter,
              height: diameter,
              left: 0,
              borderRadius: half,
              borderWidth: STROKE_WIDTH,
              borderColor: 'transparent',
              borderBottomColor: arcColor,
              borderLeftColor: arcColor,
              transform: [{ rotate: `${leftDeg}deg` }],
            }}
          />
        </View>
      ) : null}

      {/* Inner countdown label */}
      <View
        style={[
          styles.inner,
          {
            padding: Math.round(diameter * 0.14),
            gap: theme.space['1'],
          },
        ]}
      >
        {children ?? (
          <>
            <Text
              testID={`${testID}-countdown`}
              variant="display-xl"
              align="center"
              adjustsFontSizeToFit
              numberOfLines={1}
              style={styles.tabular}
            >
              {remainingLabel}
            </Text>
            <Text
              testID={`${testID}-phase`}
              variant="small"
              tone="muted"
              align="center"
              numberOfLines={1}
            >
              {phaseLabel}
            </Text>
          </>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    alignItems: 'center',
    justifyContent: 'center',
  },
  halfClip: {
    position: 'absolute',
    top: 0,
    overflow: 'hidden',
  },
  inner: {
    width: '100%',
    alignItems: 'center',
    justifyContent: 'center',
  },
  tabular: {
    fontVariant: ['tabular-nums'],
  },
});
