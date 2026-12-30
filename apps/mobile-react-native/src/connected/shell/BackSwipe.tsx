import React, { useRef, useState } from 'react';
import { PanResponder, Platform, StyleSheet, View } from 'react-native';
import { goBack } from './backSteps';

const EDGE = 24;
const BEGIN = 12;
const DISTANCE = 64;
const SPEED = 0.5;

type Movement = {
  readonly moveX: number;
  readonly dx: number;
  readonly dy: number;
};

/** From the left edge, and clearly sideways. */
export const beginsBackSwipe = ({ moveX, dx, dy }: Movement): boolean =>
  moveX - dx <= EDGE && dx > BEGIN && dx > 2 * Math.abs(dy);

/** The swipe from the left edge on iPhone. Android has its own gesture. */
export function BackSwipe({
  enabled,
  children,
}: {
  readonly enabled: boolean;
  readonly children: React.ReactNode;
}) {
  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;
  const [pan] = useState(() =>
    PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_event, movement) =>
        Platform.OS === 'ios' &&
        enabledRef.current &&
        beginsBackSwipe(movement),
      onPanResponderTerminationRequest: () => false,
      onPanResponderRelease: (_event, { dx, vx }) => {
        if (enabledRef.current && (dx > DISTANCE || vx > SPEED)) goBack();
      },
    })
  );
  return (
    <View testID="backSwipe" style={styles.flex} {...pan.panHandlers}>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ flex: { flex: 1 } });
