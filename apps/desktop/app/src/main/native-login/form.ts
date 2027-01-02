import { readFileSync } from 'node:fs';

const BUILT = new URL('../../pages/sign-in.json', import.meta.url);

/**
 * The app's own form, as an address that holds all of it. The build draws it
 * from the parts of our pages (`pages/src/ui/sign-in`). It has no script, and
 * its words are fixed: nothing a person types and nothing the website says is
 * ever put into it. Null in an app that was built without its pages.
 */
export function loginForm(language: 'en' | 'vi', from = BUILT): string | null {
  try {
    const pages: unknown = JSON.parse(readFileSync(from, 'utf8'));
    const html = (pages as Record<string, unknown> | null)?.[language];
    return typeof html === 'string' && html.startsWith('<!doctype html>')
      ? `data:text/html;charset=utf-8,${encodeURIComponent(html)}`
      : null;
  } catch {
    return null;
  }
}
