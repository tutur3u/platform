import {
  assertBound,
  assertColumn,
  assertRow,
  assertSafe,
  fail,
  safeProduct,
} from './bounds.js';

export interface VisibleSpan {
  readonly start: number;
  readonly end: number;
  readonly startOffset: number;
  readonly endOffset: number;
}
export interface AxisOverride {
  readonly index: number;
  readonly size: number;
}

export class AxisModel {
  readonly defaultSize: number;
  readonly maxIndex: number;
  readonly sheetEnd: number;
  private readonly overrides: readonly AxisOverride[];
  constructor(options: {
    readonly axis: 'column' | 'row';
    readonly defaultSize: number;
    readonly maxIndex: number;
    readonly overrides?: readonly AxisOverride[];
  }) {
    const check = options.axis === 'column' ? assertColumn : assertRow;
    check(options.maxIndex);
    assertSafe(options.defaultSize, 'default size');
    if (options.defaultSize <= 0) fail('default size must be positive');
    const overrides = [...(options.overrides ?? [])].sort(
      (left, right) => left.index - right.index
    );
    let prefix = 0;
    for (const [index, override] of overrides.entries()) {
      assertSafe(override.index, 'override index');
      assertSafe(override.size, 'override size');
      const badIndex = override.index < 0 || override.index > options.maxIndex;
      if (badIndex || override.size <= 0) fail('bad override');
      if (overrides[index - 1]?.index === override.index) fail('duplicate');
      prefix += override.size;
      if (!Number.isSafeInteger(prefix)) fail('unsafe override extent');
    }
    this.defaultSize = options.defaultSize;
    this.maxIndex = options.maxIndex;
    this.overrides = overrides;
    const end = this.offset(options.maxIndex) + this.size(options.maxIndex);
    if (!Number.isSafeInteger(end)) fail('axis extent is not a safe integer');
    this.sheetEnd = end;
  }
  size(index: number): number {
    assertBound(index, this.maxIndex, 'index');
    for (const o of this.overrides) if (o.index === index) return o.size;
    return this.defaultSize;
  }
  offset(index: number): number {
    assertBound(index, this.maxIndex, 'index');
    let count = 0;
    let sum = 0;
    for (const override of this.overrides) {
      if (override.index >= index) break;
      count += 1;
      sum += override.size;
    }
    const placed = safeProduct(index - count, this.defaultSize);
    if (placed === null || !Number.isSafeInteger(placed + sum)) fail('offset');
    return placed + sum;
  }
  indexAt(pixel: number): number {
    assertSafe(pixel, 'offset');
    if (pixel < 0 || pixel >= this.sheetEnd) fail('offset is outside the axis');
    let low = 0;
    let high = this.maxIndex < pixel ? this.maxIndex : pixel;
    while (low < high) {
      const mid = low + Math.ceil((high - low) / 2);
      if (this.offset(mid) <= pixel) low = mid;
      else high = mid - 1;
    }
    return low;
  }
  visibleSpan(scroll: number, viewport: number): VisibleSpan {
    assertSafe(scroll, 'scroll');
    assertSafe(viewport, 'viewport');
    if (scroll < 0 || viewport < 0) fail('viewport is negative');
    const endIndex = this.maxIndex + 1;
    if (scroll >= this.sheetEnd || viewport === 0) {
      const past = scroll >= this.sheetEnd;
      const start = past ? endIndex : this.indexAt(scroll);
      const startOffset = past ? this.sheetEnd : this.offset(start);
      const edge = past ? this.sheetEnd : startOffset;
      return {
        start,
        end: past ? endIndex : start,
        startOffset,
        endOffset: edge,
      };
    }
    const start = this.indexAt(scroll);
    const startOffset = this.offset(start);
    const endPixel = scroll + viewport;
    if (!Number.isSafeInteger(endPixel)) fail('unsafe viewport end');
    const last =
      endPixel >= this.sheetEnd ? this.maxIndex : this.indexAt(endPixel - 1);
    const endOffset =
      last === this.maxIndex ? this.sheetEnd : this.offset(last + 1);
    return { start, end: last + 1, startOffset, endOffset };
  }
}
