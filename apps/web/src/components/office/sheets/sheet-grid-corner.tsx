interface SheetGridCornerProps {
  columnHeaderHeight: number;
  frozenHeight: number;
  frozenWidth: number;
  rowHeaderWidth: number;
  selectAllLabel: string;
}

export function SheetGridCorner({
  columnHeaderHeight,
  frozenHeight,
  frozenWidth,
  rowHeaderWidth,
  selectAllLabel,
}: SheetGridCornerProps) {
  return (
    <>
      <button
        type="button"
        tabIndex={-1}
        data-select-all
        aria-label={selectAllLabel}
        className="absolute top-0 left-0 border-border border-r border-b bg-muted hover:bg-accent"
        style={{ width: rowHeaderWidth, height: columnHeaderHeight }}
      />
      {frozenWidth > 0 ? (
        <div
          aria-hidden
          className="pointer-events-none absolute top-0 bottom-0 w-0.5 bg-border"
          style={{ left: rowHeaderWidth + frozenWidth - 1 }}
        />
      ) : null}
      {frozenHeight > 0 ? (
        <div
          aria-hidden
          className="pointer-events-none absolute right-0 left-0 h-0.5 bg-border"
          style={{ top: columnHeaderHeight + frozenHeight - 1 }}
        />
      ) : null}
    </>
  );
}
