import React, { useMemo, useRef, useState } from 'react';
import {
  PanResponder,
  StyleSheet,
  View,
  type AccessibilityActionEvent,
} from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useTheme } from '../../ui';

const DRAG_ROW_STEP_PX = 56;

export interface AppsDragHandleProps {
  testID: string;
  accessibilityLabel: string;
  index: number;
  count: number;
  disabled: boolean;
  onDropAt: (targetIndex: number) => void;
}

export function AppsDragHandle({
  testID,
  accessibilityLabel,
  index,
  count,
  disabled,
  onDropAt,
}: AppsDragHandleProps) {
  const theme = useTheme();
  const [dragging, setDragging] = useState(false);
  const startYRef = useRef<number | null>(null);

  const responder = useMemo(
    () =>
      PanResponder.create({
        onStartShouldSetPanResponder: () => !disabled && count > 1,
        onMoveShouldSetPanResponder: () => !disabled && count > 1,
        onPanResponderGrant: (evt) => {
          if (disabled) return;
          setDragging(true);
          startYRef.current =
            typeof evt?.nativeEvent?.pageY === 'number'
              ? evt.nativeEvent.pageY
              : null;
        },
        onPanResponderRelease: (evt, gestureState) => {
          setDragging(false);
          const startY = startYRef.current;
          startYRef.current = null;
          if (disabled || count <= 1) return;

          const rawDy =
            gestureState &&
            Number.isFinite(gestureState.dy) &&
            gestureState.dy !== 0
              ? gestureState.dy
              : startY !== null && typeof evt?.nativeEvent?.pageY === 'number'
                ? evt.nativeEvent.pageY - startY
                : 0;

          const deltaSlots = Math.round(rawDy / DRAG_ROW_STEP_PX);
          const target = Math.max(0, Math.min(count - 1, index + deltaSlots));
          if (target !== index) {
            onDropAt(target);
          }
        },
        onPanResponderTerminate: () => {
          setDragging(false);
          startYRef.current = null;
        },
      }),
    [disabled, count, index, onDropAt]
  );

  const handleAccessibilityAction = (event: AccessibilityActionEvent) => {
    if (disabled || count <= 1) return;
    if (event.nativeEvent.actionName === 'increment' && index > 0) {
      onDropAt(index - 1);
    } else if (
      event.nativeEvent.actionName === 'decrement' &&
      index < count - 1
    ) {
      onDropAt(index + 1);
    }
  };

  return (
    <View
      testID={testID}
      accessible
      accessibilityRole="adjustable"
      accessibilityLabel={accessibilityLabel}
      accessibilityState={{ disabled }}
      accessibilityActions={[{ name: 'increment' }, { name: 'decrement' }]}
      onAccessibilityAction={handleAccessibilityAction}
      {...responder.panHandlers}
      style={[
        styles.dragHandle,
        {
          minWidth: theme.mobile.touchTarget,
          minHeight: theme.mobile.touchTarget,
          borderRadius: theme.radius.control,
          backgroundColor: dragging ? theme.colors.accent : 'transparent',
          opacity: disabled ? 0.4 : 1,
        },
      ]}
    >
      <Ionicons
        name="reorder-two-outline"
        size={20}
        color={theme.colors.mutedForeground}
        accessible={false}
        importantForAccessibility="no"
      />
    </View>
  );
}

const styles = StyleSheet.create({
  dragHandle: {
    alignItems: 'center',
    justifyContent: 'center',
  },
});
