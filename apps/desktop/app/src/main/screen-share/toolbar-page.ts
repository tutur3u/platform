/** It has no script and can load nothing: the preload writes into it. */
export const TOOLBAR_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:">
<title></title>
<style>
:root { font-size: var(--text-size, 100%); background: transparent; color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; color: var(--foreground); font: 0.75rem/1rem var(--font, system-ui), system-ui; cursor: default; user-select: none; overflow: hidden; }
main { display: flex; align-items: center; gap: 0.25rem; width: max-content; padding: 0.375rem 0.5rem; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-xl); }
button { font: inherit; cursor: var(--control-cursor, default); }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
.act { display: grid; justify-items: center; gap: 0.125rem; min-width: 3.75rem; padding: 0.25rem; border: 0; border-radius: var(--radius-xl); background: none; color: inherit; }
.act i { display: grid; place-items: center; width: 2rem; height: 2rem; border: 1px solid var(--border); border-radius: 50%; }
.act:hover i { background: var(--accent); }
.act[aria-pressed=true] i { border-color: transparent; background: var(--primary); color: var(--primary-foreground); }
.act[data-off] i { border-color: var(--foreground); }
svg { width: 1rem; height: 1rem; fill: none; stroke: currentColor; stroke-width: 2; stroke-linecap: round; stroke-linejoin: round; }
.act:not([data-off]) .slash { display: none; }
.stop { min-height: 2rem; margin-inline: 0.5rem 0.25rem; padding: 0.25rem 1rem; border: 0; border-radius: var(--sorbet-control-radius); background: var(--primary); color: var(--primary-foreground); font-size: 0.8125rem; font-weight: 600; white-space: nowrap; }
.stop:hover { opacity: 0.9; }
.say { margin: 0 0.25rem; font-size: 0.8125rem; white-space: nowrap; }
[hidden] { display: none !important; }
</style>
<main role="toolbar">
<button type="button" class="act" data-act="microphone" hidden><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 19v3M19 10v2a7 7 0 0 1-14 0v-2M12 2a3 3 0 0 0-3 3v7a3 3 0 0 0 6 0V5a3 3 0 0 0-3-3Z"/><path class="slash" d="m2 2 20 20"/></svg></i><span data-text="shareBarMicrophone"></span></button>
<button type="button" class="act" data-act="camera" hidden><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="m16 13 5.2 3.5a.5.5 0 0 0 .8-.4V7.9a.5.5 0 0 0-.8-.4L16 10.5M4 6h10a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2Z"/><path class="slash" d="m2 2 20 20"/></svg></i><span data-text="shareBarCamera"></span></button>
<button type="button" class="act" data-act="sound" data-title="shareSound" hidden><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M11 4.7a.7.7 0 0 0-1.2-.5L6.4 7.6A1.4 1.4 0 0 1 5.4 8H3a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h2.4a1.4 1.4 0 0 1 1 .4l3.4 3.4a.7.7 0 0 0 1.2-.5ZM16 9a5 5 0 0 1 0 6M19.4 18.4a9 9 0 0 0 0-12.8"/></svg></i><span data-text="shareBarSound"></span></button>
<button type="button" class="act" data-act="motion" data-title="shareMotion"><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 3h16a2 2 0 0 1 2 2v10a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2ZM8 21h8M10 7.5v5l4-2.5Z"/></svg></i><span data-text="shareBarMotion"></span></button>
<button type="button" class="act" data-act="change" data-title="shareChange" hidden><i><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 3 4 7l4 4M4 7h16M16 21l4-4-4-4M20 17H4"/></svg></i><span data-text="shareBarChange"></span></button>
<button type="button" class="stop" data-act="stop" data-text="shareStop"></button>
<p class="say" role="status" hidden></p>
</main>
</html>`)}`;
