import type { Contract } from './engine.ts';

/**
 * An engine without pages says `desktopService: 1`. A version alone is not
 * enough: an older one with the same number served the whole of Lumen.
 * `background` says whether it may do Lumen's own work, such as Autopilot. That
 * has to be exactly what this app asked for at the start.
 */
export const fits = (
  { version, format }: Contract,
  said: {
    version?: unknown;
    desktopService?: unknown;
    background?: unknown;
    format?: unknown;
  },
  works: boolean
): boolean =>
  said.desktopService === 1 &&
  said.background === works &&
  typeof said.format === 'number' &&
  Number.isSafeInteger(said.format) &&
  (version === null || said.version === version) &&
  (format === null || said.format === format);
