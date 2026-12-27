import { readFile } from 'node:fs/promises';
import type { WebContents } from 'electron';

const FILE = new URL('../../assets/this-mac/nunito.ttf', import.meta.url);
let style: Promise<string> | null = null;

const read = async () =>
  `@font-face { font-family: 'Nunito Variable'; font-weight: 200 1000; font-display: swap; src: url(data:font/ttf;base64,${await readFile(FILE, 'base64')}); }`;

/**
 * Gives the sidebar the font of the other pages. The sidebar can load no file,
 * so the font comes with the style. Until then it writes in the system's own.
 */
export async function giveFont(contents: WebContents): Promise<void> {
  try {
    const css = await (style ??= read());
    if (!contents.isDestroyed()) await contents.insertCSS(css);
  } catch {
    // The system's own font stays.
  }
}
