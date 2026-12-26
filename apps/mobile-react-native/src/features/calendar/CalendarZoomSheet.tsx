import React, { useEffect, useRef, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { getMessages, type Locale } from '../../l10n';
import {
  Button,
  IconButton,
  ScreenStateGate,
  Sheet,
  Text,
  useTheme,
  type ScreenStatus,
} from '../../ui';

export const CALENDAR_TIMELINE_MIN_ZOOM = 0.65;
export const CALENDAR_TIMELINE_MAX_ZOOM = 2.5;
export const CALENDAR_TIMELINE_ZOOM_STEP = 1.2;

export function clampCalendarTimelineZoom(value: number): number {
  if (!Number.isFinite(value)) return 1;
  return Math.min(
    CALENDAR_TIMELINE_MAX_ZOOM,
    Math.max(CALENDAR_TIMELINE_MIN_ZOOM, value)
  );
}

export function computeCalendarZoomOffset(params: {
  readonly anchorHours: number;
  readonly hourHeight: number;
  readonly focalY: number;
  readonly maxExtent: number;
}): number {
  const raw = params.anchorHours * params.hourHeight - params.focalY;
  const max = Math.max(0, params.maxExtent);
  return Math.min(max, Math.max(0, raw));
}

export interface CalendarZoomSheetProps {
  scopeKey: string;
  visible: boolean;
  zoom: number;
  locale?: Locale;
  status?: ScreenStatus;
  offline?: boolean;
  errorDescription?: string;
  onZoomChange: (nextZoom: number) => void;
  onClose: () => void;
  onRetry?: () => void;
}

export function CalendarZoomSheet({
  scopeKey,
  visible,
  zoom,
  locale = 'en',
  status = 'ready',
  offline = false,
  errorDescription,
  onZoomChange,
  onClose,
  onRetry,
}: CalendarZoomSheetProps) {
  const theme = useTheme();
  const m = getMessages(locale);

  const [currentZoom, setCurrentZoom] = useState(() =>
    clampCalendarTimelineZoom(zoom)
  );
  const prevScopeRef = useRef(scopeKey);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  useEffect(() => {
    setCurrentZoom(clampCalendarTimelineZoom(zoom));
  }, [scopeKey, visible, zoom]);

  useEffect(() => {
    if (prevScopeRef.current === scopeKey) return;
    prevScopeRef.current = scopeKey;
    if (visible) {
      onCloseRef.current();
    }
    // Close open zoom sheet when account or workspace changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey]);

  const applyZoom = (next: number) => {
    const clamped = clampCalendarTimelineZoom(next);
    setCurrentZoom(clamped);
    onZoomChange(clamped);
  };

  const percent = Math.round(currentZoom * 100);
  const atMin = currentZoom <= CALENDAR_TIMELINE_MIN_ZOOM;
  const atMax = currentZoom >= CALENDAR_TIMELINE_MAX_ZOOM;
  const atDefault = Math.abs(currentZoom - 1) < 1e-6;

  return (
    <Sheet
      testID="calendar-zoom-sheet"
      visible={visible}
      onClose={onClose}
      title={m.calendarTimelineZoom}
      closeLabel={m.commonClose}
    >
      <ScreenStateGate
        status={status}
        offline={offline}
        hasSavedContent={status === 'ready'}
        onRetry={onRetry}
        labels={{
          loading: m.commonLoading,
          emptyTitle: m.calendarEmpty,
          errorTitle: m.calendarLoadError,
          errorDescription: errorDescription ?? m.homeSectionLoadFailed,
          retryLabel: m.commonRetry,
          offlineTitle: m.screenOfflineTitle,
          offlineDescription: m.screenOfflineDescription,
          noPermissionTitle: m.screenNoPermissionTitle,
          noPermissionDescription: m.screenNoPermissionDescription,
        }}
      >
        <View
          style={[
            styles.body,
            { gap: theme.space['4'], paddingVertical: theme.space['2'] },
          ]}
        >
          <View
            testID="calendar-zoom-percent"
            accessible
            accessibilityLabel={m.calendarTimelineZoom}
            accessibilityValue={{ text: `${percent}%` }}
          >
            <Text variant="title" align="center">
              {percent}%
            </Text>
          </View>

          <View style={[styles.controlsRow, { gap: theme.space['4'] }]}>
            <IconButton
              testID="calendar-zoom-out"
              icon="remove-circle-outline"
              variant="surface"
              accessibilityLabel={m.calendarZoomOut}
              disabled={atMin}
              onPress={() =>
                applyZoom(currentZoom / CALENDAR_TIMELINE_ZOOM_STEP)
              }
            />
            <Button
              testID="calendar-zoom-reset"
              label={m.calendarZoomReset}
              variant="outline"
              disabled={atDefault}
              onPress={() => applyZoom(1)}
            />
            <IconButton
              testID="calendar-zoom-in"
              icon="add-circle-outline"
              variant="surface"
              accessibilityLabel={m.calendarZoomIn}
              disabled={atMax}
              onPress={() =>
                applyZoom(currentZoom * CALENDAR_TIMELINE_ZOOM_STEP)
              }
            />
          </View>
        </View>
      </ScreenStateGate>
    </Sheet>
  );
}

const styles = StyleSheet.create({
  body: {
    alignItems: 'center',
  },
  controlsRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
  },
});
