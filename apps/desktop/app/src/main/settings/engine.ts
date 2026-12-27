import type { OwnTable } from '../pages/own-calls.ts';

/** Settings reads can observe an existing engine, never wake it. */
export function passive<T extends { start(): Promise<boolean> }>(host: T) {
  return { ...host, start: async () => false };
}

export function engineControl(start: () => Promise<boolean>): OwnTable {
  return {
    names: ['settings.startEngine'],
    afterClick: ['settings.startEngine'],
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
      return { ok: true, value: await start() };
    },
  };
}
