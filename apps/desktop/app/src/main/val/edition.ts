import { createRequire } from 'node:module';
import { CHANNEL } from '../../shared/news/entries.ts';
import { PRODUCT_NAME, BUNDLE_ID, DATA_NAME } from '../config.ts';

// Packaged macOS builds only. Neither account settings nor other channels grant access.
const EDITIONS = {
  canary: {
    product: 'Tuturuuu (Canary)',
    id: 'com.tuturuuu.desktop.canary',
    data: 'Tuturuuu Canary',
  },
  // Nobody has signed this one, so Val can be tried there without a key: see options.ts.
  dev: {
    product: 'Tuturuuu (Dev)',
    id: 'com.tuturuuu.desktop.dev',
    data: 'Tuturuuu Dev',
  },
} as const;

export type ValEdition = keyof typeof EDITIONS;

/** Which of our apps with Val this is, or null. Every name has to be its own. */
export function valEdition(
  channel: string,
  product: string,
  platform: string,
  packaged: boolean,
  id: string,
  data: string
): ValEdition | null {
  if (channel !== 'canary' && channel !== 'dev') return null;
  const own = EDITIONS[channel];
  return product === own.product &&
    id === own.id &&
    data === own.data &&
    platform === 'darwin' &&
    packaged === true
    ? channel
    : null;
}

export function valHere(): ValEdition | null {
  if (process.type !== 'browser') return null;
  const { app } = createRequire(import.meta.url)(
    'electron'
  ) as typeof import('electron');
  return valEdition(
    CHANNEL,
    PRODUCT_NAME,
    process.platform,
    app.isPackaged,
    BUNDLE_ID,
    DATA_NAME
  );
}
