/** What the window for a key shows. All of it is plain text. */
export type SheetPage = {
  language: 'en' | 'vi';
  title: string;
  /** The first line is about where the key is kept, the others are smaller. */
  lines: string[];
  /** The field's name for a screen reader, and what stands in it at first. */
  label: string;
  placeholder: string;
  /** A regular expression for the whole key. */
  pattern: string;
  /** Said only when that doesn't fit. */
  problem: string;
  save: string;
  saving: string;
  cancel: string;
  /** Without it nothing can be removed here. */
  remove?: string;
  /** Names of the shared design with their values, as other pages have them. */
  look: Record<string, string>;
  isDark: boolean;
};

const escaped = (text: string) =>
  text.replace(/[&<>"']/g, (sign) => `&#${sign.charCodeAt(0)};`);
/** A value of the look can't leave its line. */
const value = (text: string) => text.replace(/[;{}<>]/g, '');

const STYLE = `
* { box-sizing: border-box; }
html { font-size: var(--text-size, 100%); }
body { margin: 0; background: var(--background); color: var(--foreground); font: .875rem/1.25rem var(--font), system-ui, sans-serif; cursor: default; user-select: none; -webkit-font-smoothing: antialiased; overflow: hidden; }
form { padding: 1.5rem; }
h1 { margin: 0 0 .5rem; font-size: 1.125rem; line-height: 1.5rem; font-weight: 600; overflow-wrap: anywhere; }
p { margin: 0; color: var(--muted-foreground); overflow-wrap: anywhere; }
p + p { margin-top: .5rem; font-size: .8125rem; }
input { display: block; width: 100%; height: 2.5rem; margin-top: 1rem; padding: 0 .75rem; border: 1px solid var(--input); border-radius: var(--radius); outline: 0; background: var(--card); color: inherit; font: inherit; }
input::placeholder { color: var(--muted-foreground); opacity: 1; }
input:focus-visible { border-color: var(--ring); box-shadow: 0 0 0 3px color-mix(in srgb, var(--ring) 30%, transparent); }
input[aria-invalid='true'] { border-color: var(--bad); }
#problem { margin-top: .5rem; color: var(--bad); font-size: .8125rem; }
#problem[hidden] { display: none; }
footer { display: flex; justify-content: flex-end; gap: .5rem; margin-top: 1.25rem; }
button { height: 2.25rem; padding: 0 1rem; border: 1px solid var(--border); border-radius: var(--sorbet-control-radius, var(--radius)); background: var(--card); color: inherit; font: inherit; font-weight: 600; white-space: nowrap; cursor: var(--control-cursor, default); }
button:hover { background: color-mix(in srgb, var(--foreground) 6%, var(--card)); }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
button[type='submit'] { min-width: 5.5rem; border-color: transparent; background: var(--primary); color: var(--primary-foreground); }
button[type='submit']:hover { background: color-mix(in srgb, var(--primary) 90%, var(--foreground)); }
button:disabled, input:disabled { opacity: .5; }
#remove { margin-right: auto; color: var(--bad); }`;

/**
 * The page of the window for a key. It has no script and can load nothing: the
 * preload takes the key from its field.
 */
export function sheetPage(page: SheetPage): string {
  const look = Object.entries(page.look)
    .map(([name, text]) => `${name}: ${value(text)};`)
    .join(' ');
  const bad = page.isDark ? '#ffb3ae' : '#a8302e';
  const remove =
    page.remove === undefined
      ? ''
      : `<button type="button" id="remove">${escaped(page.remove)}</button>`;
  return `<!doctype html>
<html lang="${page.language}">
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; form-action 'none'; base-uri 'none'">
<title>${escaped(page.title)}</title>
<style>
:root { color-scheme: ${page.isDark ? 'dark' : 'light'}; ${look} --bad: ${bad}; }${STYLE}
</style>
<body>
<form autocomplete="off" novalidate>
<h1>${escaped(page.title)}</h1>
<div id="about">${page.lines.map((line) => `<p>${escaped(line)}</p>`).join('\n')}</div>
<input id="key" type="password" aria-label="${escaped(page.label)}" placeholder="${escaped(page.placeholder)}" required autofocus autocomplete="off" autocapitalize="off" autocorrect="off" spellcheck="false" draggable="false" pattern="${escaped(page.pattern)}" aria-describedby="about problem">
<p id="problem" role="alert" hidden>${escaped(page.problem)}</p>
<footer>${remove}<button type="button" id="cancel">${escaped(page.cancel)}</button><button type="submit" data-saving="${escaped(page.saving)}" disabled>${escaped(page.save)}</button></footer>
</form>
</body>
</html>`;
}
