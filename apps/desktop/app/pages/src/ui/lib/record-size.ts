export const OPEN_MODES = ['near', 'dialog', 'pane'] as const;
export type OpenMode = (typeof OPEN_MODES)[number];
/** How records open, and how wide the side pane is. */
export interface FrameSize { mode: OpenMode; width: number }

export const DEFAULT_SIZE: FrameSize = { mode: 'near', width: 520 };
const LEAST = 360;
/** What a docked pane leaves for the sidebar and the graph beside it. */
const PAGE = 640;

/**
 * The choice kept from last time. Before there was a choice only the side panel existed, in sizes with other names:
 * those open near full screen, and a width someone dragged stays the width of the side pane.
 */
export function parseSize(stored: string | null): FrameSize {
  try {
    const { mode, width } = JSON.parse(stored ?? '') as { mode?: unknown; width?: unknown };
    return {
      mode: OPEN_MODES.find((item) => item === mode) ?? DEFAULT_SIZE.mode,
      width: typeof width === 'number' && Number.isFinite(width) ? width : DEFAULT_SIZE.width,
    };
  } catch { /* Nothing kept yet. */ }
  return DEFAULT_SIZE;
}

export const nextMode = (mode: OpenMode) => OPEN_MODES[(OPEN_MODES.indexOf(mode) + 1) % OPEN_MODES.length]!;

/** A width that fits the window and, when docked, keeps the graph readable. */
export const clampWidth = (width: number, viewport: number, docked: boolean) =>
  Math.round(Math.max(LEAST, Math.min(width, docked ? viewport - PAGE : viewport - 80)));
