import { createRequire } from 'node:module';
import { CHANNEL } from '../../shared/news/entries.ts';
import { PRODUCT_NAME, BUNDLE_ID, DATA_NAME } from '../config.ts';

// Shared packaged macOS Canary only. Neither account settings nor other channels grant access.
const CANARY_VAL = {
  product: 'Tuturuuu (Canary)',
  id: 'com.tuturuuu.desktop.canary',
  data: 'Tuturuuu Canary',
} as const;

export function permitsVal(
  channel: string,
  product: string,
  platform: string,
  packaged: boolean,
  id: string,
  data: string
): boolean {
  return (
    channel === 'canary' &&
    product === CANARY_VAL.product &&
    id === CANARY_VAL.id &&
    data === CANARY_VAL.data &&
    platform === 'darwin' &&
    packaged === true
  );
}

export function valHere(): boolean {
  if (process.type !== 'browser') return false;
  const { app } = createRequire(import.meta.url)(
    'electron'
  ) as typeof import('electron');
  return permitsVal(
    CHANNEL,
    PRODUCT_NAME,
    process.platform,
    app.isPackaged,
    BUNDLE_ID,
    DATA_NAME
  );
}
