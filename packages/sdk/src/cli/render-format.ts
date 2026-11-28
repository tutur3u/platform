import { escapeTerminalText } from './select';

export type RenderableRecord = Record<string, unknown>;
export type ColorCode = 1 | 2 | 22 | 31 | 32 | 33 | 34 | 35 | 36 | 37 | 90;

export function asRecord(value: unknown): RenderableRecord {
  return value && typeof value === 'object' ? (value as RenderableRecord) : {};
}

export function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

export function asString(value: unknown, fallback = '') {
  return typeof value === 'string' && value.trim() ? value : fallback;
}

export function asTerminalString(value: unknown, fallback = '') {
  return escapeTerminalText(asString(value, fallback));
}

export function supportsColor() {
  return (
    process.stdout.isTTY &&
    process.env.NO_COLOR === undefined &&
    process.env.TERM !== 'dumb'
  );
}

export function colorize(code: ColorCode, value: string) {
  return supportsColor() ? `\x1b[${code}m${value}\x1b[0m` : value;
}

export const color = {
  blue: (value: string) => colorize(34, value),
  bold: (value: string) => colorize(1, value),
  cyan: (value: string) => colorize(36, value),
  dim: (value: string) => colorize(2, value),
  green: (value: string) => colorize(32, value),
  magenta: (value: string) => colorize(35, value),
  red: (value: string) => colorize(31, value),
  yellow: (value: string) => colorize(33, value),
};
