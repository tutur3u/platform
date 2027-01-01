import type { BaseWindow } from 'electron';
import { openKeySheet } from '../key-window/sheet.ts';
import { appLanguage } from '../language.ts';
import { sheetLook } from '../theme/theme.ts';
import { valKeyPage } from './key-page.ts';

const token = /^[A-Za-z0-9._~+/-]+=*$/;
const isKey = (value: unknown): value is string =>
  typeof value === 'string' && value.length <= 4096 && token.test(value);

/** The caller combines lock and route cancellation and clears the returned buffer after use. */
export async function askValKey(
  parent: BaseWindow,
  signal: AbortSignal,
  /** The window says that it is saving until then. */
  until?: Promise<unknown>
): Promise<Buffer | null> {
  const { look, isDark, colour } = sheetLook();
  const html = valKeyPage(appLanguage(), { look, isDark });
  const typed = await openKeySheet(
    parent,
    { html, colour, isKey },
    signal,
    until
  );
  if (typed === null || typed === 'remove') return null;
  return Buffer.from(typed.key, 'ascii');
}
