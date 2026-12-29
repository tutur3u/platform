import type { OwnTable } from '../pages/own-calls.ts';

/** Settings reads can observe an existing engine, never wake it. */
export function passive<T extends { start(): Promise<boolean> }>(host: T) {
  return { ...host, start: async () => false };
}

export function engineControl(
  start: (current: () => boolean) => Promise<boolean>
): OwnTable {
  return {
    names: ['settings.startEngine'],
    foregroundSettings: ['settings.startEngine'],
    async run(name, value, current) {
      if (
        name !== 'settings.startEngine' ||
        !value ||
        typeof value !== 'object' ||
        Array.isArray(value) ||
        Object.keys(value).length ||
        !current()
      )
        return { ok: false, why: 'not-allowed' };
      return { ok: true, value: await start(current) };
    },
  };
}

/** A window can still own a page while minimized, hidden or quitting. */
export function visibleForStart(
  host: {
    window: {
      isDestroyed(): boolean;
      isVisible(): boolean;
      isMinimized(): boolean;
    };
    acceptsQuestions?(): boolean;
  } | null
): boolean {
  return (
    !!host &&
    !host.window.isDestroyed() &&
    host.window.isVisible() &&
    !host.window.isMinimized() &&
    host.acceptsQuestions?.() === true
  );
}
