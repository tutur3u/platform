import { createHash } from 'node:crypto';

type Files = Record<string, { body: string | Blob; type: string }>;

const EMBEDDED = /url\(["']?data:font\/woff2;base64,([\w+/=]+)["']?\)/g;

/**
 * The page may load fonts only from the app's own files, and the bundler writes
 * some into the stylesheet. Each of them becomes a file of its own here. One
 * that is left would be refused, and nobody would notice but by its look.
 */
export async function ownFonts(files: Files): Promise<number> {
  let count = 0;
  for (const [path, file] of Object.entries(files)) {
    if (!path.endsWith('.css')) continue;
    const before =
      typeof file.body === 'string' ? file.body : await file.body.text();
    const css = before.replace(EMBEDDED, (_all, text: string) => {
      const bytes = Buffer.from(text, 'base64');
      const name = createHash('sha256').update(bytes).digest('hex');
      const own = `/assets/font-${name.slice(0, 16)}.woff2`;
      files[own] = { body: new Blob([bytes]), type: 'font/woff2' };
      count += 1;
      return `url(${own})`;
    });
    if (/data:(?:application\/(?:x-)?)?font/i.test(css))
      throw new Error(`A font is still inside ${path}`);
    if (css !== before) files[path] = { ...file, body: css };
  }
  return count;
}
