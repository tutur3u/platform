import React, {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  Pressable,
  ScrollView,
  StyleSheet,
  View,
  VirtualizedList,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { Text, useTheme } from '../../ui';
import type { SheetCellCoord, SheetCellDisplay } from './editTypes';
import {
  cellsEqual,
  formatCellA1,
  sheetColumnLabel,
} from './sheetWorkbookModel';

const COLUMN_WIDTH = 104;
const ROW_HEIGHT = 44;
const ROW_HEADER_WIDTH = 48;
const COLUMN_HEADER_HEIGHT = 36;
const VISIBLE_COLUMNS = 12;
const DOUBLE_TAP_MS = 300;

export interface SheetGridViewProps {
  /** Account + workspace key; resets tap tracking and scroll window on change. */
  scopeKey: string;
  sheetId: string;
  sheetName: string;
  columnCount: number;
  rowCount: number;
  selection: SheetCellCoord;
  readOnly: boolean;
  getDisplay: (cell: SheetCellCoord) => SheetCellDisplay;
  onSelect: (cell: SheetCellCoord) => void;
  onActivate?: (cell: SheetCellCoord) => void;
}

export function SheetGridView({
  scopeKey,
  sheetId,
  sheetName,
  columnCount,
  rowCount,
  selection,
  readOnly,
  getDisplay,
  onSelect,
  onActivate,
}: SheetGridViewProps) {
  const theme = useTheme();
  const [colStart, setColStart] = useState(0);
  const lastTapRef = useRef<{ cell: SheetCellCoord; at: number } | null>(null);
  const prevSelectionColRef = useRef(selection.column);

  useEffect(() => {
    lastTapRef.current = null;
    prevSelectionColRef.current = selection.column;
    setColStart(0);
    // Reset only when switching scope or worksheet tab.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scopeKey, sheetId]);

  useEffect(() => {
    const maxStart = Math.max(0, columnCount - VISIBLE_COLUMNS);
    if (selection.column === prevSelectionColRef.current) {
      setColStart((prev) => (prev > maxStart ? maxStart : prev));
      return;
    }
    prevSelectionColRef.current = selection.column;
    setColStart((prev) => {
      const clampedPrev = Math.min(prev, maxStart);
      const prevEnd = Math.min(
        columnCount - 1,
        clampedPrev + VISIBLE_COLUMNS - 1
      );
      if (selection.column < clampedPrev) {
        return Math.max(0, selection.column - 1);
      }
      if (selection.column > prevEnd) {
        return Math.max(0, Math.min(maxStart, selection.column - 1));
      }
      return clampedPrev;
    });
  }, [selection.column, columnCount]);

  const visibleColumns = useMemo(() => {
    const cols: number[] = [];
    const safeEnd = Math.min(columnCount - 1, colStart + VISIBLE_COLUMNS - 1);
    for (let c = colStart; c <= safeEnd; c += 1) {
      cols.push(c);
    }
    return cols;
  }, [colStart, columnCount]);

  const leftSpacerWidth = colStart * COLUMN_WIDTH;
  const rightSpacerWidth = Math.max(
    0,
    (columnCount - (colStart + visibleColumns.length)) * COLUMN_WIDTH
  );
  const totalWidth = ROW_HEADER_WIDTH + columnCount * COLUMN_WIDTH;

  const handleHorizontalScroll = useCallback(
    (event: NativeSyntheticEvent<NativeScrollEvent>) => {
      const offsetX = Math.max(0, event.nativeEvent.contentOffset.x);
      const nextStart = Math.max(
        0,
        Math.min(
          Math.max(0, columnCount - VISIBLE_COLUMNS),
          Math.floor(offsetX / COLUMN_WIDTH) - 1
        )
      );
      setColStart((prev) => (prev === nextStart ? prev : nextStart));
    },
    [columnCount]
  );

  const handleCellPress = useCallback(
    (cell: SheetCellCoord) => {
      const now = Date.now();
      const prev = lastTapRef.current;
      const isDoubleTap =
        prev !== null &&
        cellsEqual(prev.cell, cell) &&
        now - prev.at <= DOUBLE_TAP_MS;
      lastTapRef.current = isDoubleTap ? null : { cell, at: now };
      onSelect(cell);
      if (isDoubleTap && !readOnly) {
        onActivate?.(cell);
      }
    },
    [onSelect, onActivate, readOnly]
  );

  const renderRow = useCallback(
    ({ item: rowIndex }: { item: number }) => {
      const isActiveRow = rowIndex === selection.row;
      return (
        <View style={styles.gridRow}>
          <View
            style={[
              styles.rowHeaderCell,
              {
                minHeight: Math.max(ROW_HEIGHT, theme.mobile.touchTarget),
                backgroundColor: isActiveRow
                  ? theme.colors.accent
                  : theme.colors.surface,
                borderColor: theme.colors.border,
              },
            ]}
          >
            <Text
              variant="numeric"
              tone={isActiveRow ? 'primary' : 'muted'}
              align="center"
            >
              {String(rowIndex + 1)}
            </Text>
          </View>

          {leftSpacerWidth > 0 ? (
            <View style={{ width: leftSpacerWidth }} />
          ) : null}

          {visibleColumns.map((columnIndex) => {
            const coord: SheetCellCoord = {
              column: columnIndex,
              row: rowIndex,
            };
            const address = formatCellA1(coord);
            const display = getDisplay(coord);
            const isSelected = cellsEqual(coord, selection);

            return (
              <Pressable
                key={address}
                testID={`sheet-cell-${address}`}
                accessibilityRole="button"
                accessibilityLabel={`${address}: ${display.text}`}
                accessibilityState={{ selected: isSelected }}
                onPress={() => handleCellPress(coord)}
                style={[
                  styles.dataCell,
                  {
                    minHeight: Math.max(ROW_HEIGHT, theme.mobile.touchTarget),
                    borderColor: isSelected
                      ? theme.colors.primary
                      : theme.colors.border,
                    borderWidth: isSelected ? 2 : StyleSheet.hairlineWidth,
                    backgroundColor: theme.colors.background,
                  },
                ]}
              >
                <Text
                  variant={display.kind === 'number' ? 'numeric' : 'body'}
                  tone={
                    display.kind === 'error'
                      ? 'destructive'
                      : display.kind === 'unsupported'
                        ? 'muted'
                        : 'default'
                  }
                  align={display.kind === 'number' ? 'right' : 'left'}
                  numberOfLines={1}
                  style={
                    display.kind === 'unsupported'
                      ? styles.italicCell
                      : undefined
                  }
                >
                  {display.text}
                </Text>
              </Pressable>
            );
          })}

          {rightSpacerWidth > 0 ? (
            <View style={{ width: rightSpacerWidth }} />
          ) : null}
        </View>
      );
    },
    [
      selection,
      theme,
      leftSpacerWidth,
      rightSpacerWidth,
      visibleColumns,
      getDisplay,
      handleCellPress,
    ]
  );

  const extraData = useMemo(
    () => ({ selection, colStart, getDisplay }),
    [selection, colStart, getDisplay]
  );

  return (
    <View
      testID="sheet-grid"
      accessibilityLabel={sheetName}
      style={styles.flex}
    >
      <ScrollView
        testID="sheet-grid-scroll"
        horizontal
        onScroll={handleHorizontalScroll}
        scrollEventThrottle={16}
        contentContainerStyle={{
          paddingHorizontal: theme.mobile.gutter,
          paddingBottom: theme.space['2'],
        }}
      >
        <View
          style={[
            styles.grid,
            { width: totalWidth, borderColor: theme.colors.border },
          ]}
        >
          <View style={styles.gridRow}>
            <View
              style={[
                styles.cornerCell,
                {
                  backgroundColor: theme.colors.surface,
                  borderColor: theme.colors.border,
                },
              ]}
            />
            {leftSpacerWidth > 0 ? (
              <View style={{ width: leftSpacerWidth }} />
            ) : null}
            {visibleColumns.map((columnIndex) => {
              const isActiveCol = columnIndex === selection.column;
              return (
                <View
                  key={columnIndex}
                  style={[
                    styles.colHeaderCell,
                    {
                      backgroundColor: isActiveCol
                        ? theme.colors.accent
                        : theme.colors.surface,
                      borderColor: theme.colors.border,
                    },
                  ]}
                >
                  <Text
                    variant="label"
                    tone={isActiveCol ? 'primary' : 'muted'}
                    align="center"
                  >
                    {sheetColumnLabel(columnIndex)}
                  </Text>
                </View>
              );
            })}
            {rightSpacerWidth > 0 ? (
              <View style={{ width: rightSpacerWidth }} />
            ) : null}
          </View>

          <VirtualizedList<number>
            data={null}
            getItemCount={() => rowCount}
            getItem={(_data, index) => index}
            keyExtractor={(rowIndex) => String(rowIndex)}
            getItemLayout={(_data, index) => ({
              length: ROW_HEIGHT,
              offset: ROW_HEIGHT * index,
              index,
            })}
            initialNumToRender={12}
            maxToRenderPerBatch={12}
            windowSize={5}
            extraData={extraData}
            renderItem={renderRow}
            keyboardShouldPersistTaps="handled"
          />
        </View>
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: {
    flex: 1,
  },
  grid: {
    flex: 1,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderLeftWidth: StyleSheet.hairlineWidth,
  },
  gridRow: {
    flexDirection: 'row',
  },
  cornerCell: {
    width: ROW_HEADER_WIDTH,
    height: COLUMN_HEADER_HEIGHT,
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  colHeaderCell: {
    width: COLUMN_WIDTH,
    height: COLUMN_HEADER_HEIGHT,
    justifyContent: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  rowHeaderCell: {
    width: ROW_HEADER_WIDTH,
    justifyContent: 'center',
    borderRightWidth: StyleSheet.hairlineWidth,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  dataCell: {
    width: COLUMN_WIDTH,
    paddingHorizontal: 8,
    justifyContent: 'center',
  },
  italicCell: {
    fontStyle: 'italic',
  },
});
