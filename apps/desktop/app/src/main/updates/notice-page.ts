/**
 * The page of the notice. It has no script and can load nothing: the preload
 * writes the words and the colours into it.
 */
export const NOTICE_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<title></title>
<style>
:root { font-size: var(--text-size, 100%); background: transparent; }
* { box-sizing: border-box; }
body { margin: 0; color: var(--foreground); font: 0.875rem/1.25rem var(--font, system-ui), system-ui; cursor: default; user-select: none; overflow: hidden auto; }
main { padding: 0.875rem 1rem; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-xl); }
h1 { margin: 0; font-size: 0.875rem; line-height: 1.25rem; font-weight: 600; overflow-wrap: anywhere; }
p { margin: 0.125rem 0 0; color: var(--muted-foreground); font-size: 0.8125rem; line-height: 1.125rem; font-variant-numeric: tabular-nums; }
.bar { height: 0.25rem; margin-top: 0.625rem; overflow: hidden; border-radius: 9999px; background: var(--accent); }
.bar div { width: 100%; height: 100%; border-radius: inherit; background: var(--primary); transform-origin: left; }
.bar.moving div { width: 35%; animation: moving 1.6s ease-in-out infinite alternate; }
@keyframes moving { from { transform: translateX(0); } to { transform: translateX(186%); } }
footer { display: flex; flex-wrap: wrap; justify-content: flex-end; gap: 0.5rem; margin-top: 0.75rem; }
button { min-height: 2rem; padding: 0.25rem 0.75rem; border: 1px solid var(--border); border-radius: var(--sorbet-control-radius); background: transparent; color: inherit; font: inherit; font-weight: 600; cursor: var(--control-cursor, default); }
button:hover { background: var(--accent); }
#main { border-color: transparent; background: var(--primary); color: var(--primary-foreground); }
#main:hover { opacity: 0.9; }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
[hidden] { display: none !important; }
/* Without motion the whole bar is dim, which reads as no amount at all. */
:root[data-calm='true'] .bar.moving div { width: 100%; opacity: 0.4; animation: none; }
@media (prefers-reduced-motion: reduce) {
  :root:not([data-calm='false']) .bar.moving div { width: 100%; opacity: 0.4; animation: none; }
}
</style>
<main hidden>
<h1 id="title" role="status"></h1>
<p id="detail" hidden></p>
<div class="bar" role="progressbar" aria-labelledby="title" aria-valuemin="0" aria-valuemax="100" hidden><div></div></div>
<footer><button type="button" id="later"></button><button type="button" id="main"></button></footer>
</main>
</html>`)}`;
