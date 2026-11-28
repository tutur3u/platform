export const MAX_COLUMN_INDEX = 3_817_158_266_467_285;
export const MAX_ROW_INDEX = Number.MAX_SAFE_INTEGER - 1;
export const fail = (message: string): never => {
  throw new RangeError(message);
};
export function assertSafe(value: number, label: string): void {
  if (!Number.isSafeInteger(value)) fail(`${label} must be a safe integer`);
}
export function assertBound(value: number, max: number, label: string): void {
  assertSafe(value, label);
  if (value < 0 || value > max) fail(`${label} is outside the sheet`);
}
export const assertColumn = (n: number) =>
  assertBound(n, MAX_COLUMN_INDEX, 'column');
export const assertRow = (row: number): void =>
  assertBound(row, MAX_ROW_INDEX, 'row');
export function safeProduct(left: number, right: number): number | null {
  if (left < 0 || right < 0) return null;
  if (right > 0 && left > Number.MAX_SAFE_INTEGER / right) return null;
  return left * right;
}
