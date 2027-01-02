/** Put in by the app, so the rules of the page about styles don't matter. */
export const WINDOW_STYLE = `
:root { font-size: var(--text-size, 100%); background: transparent; color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; color: var(--foreground); font: 0.8125rem/1.125rem var(--font, system-ui), system-ui; cursor: default; user-select: none; overflow: hidden; -webkit-app-region: drag; }
main { display: flex; flex-direction: column; gap: 0.5rem; padding: 0.5rem; overflow: hidden; background: var(--card); border: 1px solid var(--border); border-radius: var(--radius-xl); }
header { display: flex; align-items: center; gap: 0.25rem; }
header p { display: flex; align-items: center; gap: 0.25rem; min-width: 0; margin: 0 auto 0 0; padding: 0.125rem 0.5rem; border-radius: 99px; background: var(--accent); font-size: 0.75rem; line-height: 1rem; font-weight: 600; }
header p span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
header p svg { flex: none; width: 0.875rem; height: 0.875rem; color: var(--primary); }
video { display: block; width: 100%; height: 100%; object-fit: cover; }
.preview { flex: none; height: 7.625rem; border-radius: 0.5rem; overflow: hidden; background: var(--accent); }
.preview video { object-fit: contain; }
.self { flex: none; width: 6rem; height: 3.375rem; border-radius: 0.5rem; overflow: hidden; background: var(--accent); }
.self video { transform: scaleX(-1); }
.people { display: flex; flex-direction: column; gap: 0.375rem; max-height: 18rem; overflow-y: auto; overscroll-behavior: contain; -webkit-app-region: no-drag; }
.person { position: relative; flex: none; aspect-ratio: 16 / 9; border-radius: 0.5rem; overflow: hidden; background: var(--accent); }
.person span { position: absolute; inset: auto auto 0.375rem 0.375rem; max-width: calc(100% - 0.75rem); padding: 0.0625rem 0.375rem; border-radius: 0.375rem; background: color-mix(in oklab, var(--card) 85%, transparent); font-size: 0.6875rem; line-height: 0.875rem; font-weight: 600; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.speaking::after { content: ''; position: absolute; inset: 0; border: 2px solid var(--primary); border-radius: inherit; }
footer { display: grid; gap: 0.5rem; }
.controls { display: flex; justify-content: center; gap: 0.5rem; }
button { font: inherit; font-weight: 600; cursor: var(--control-cursor, default); -webkit-app-region: no-drag; }
button:focus-visible { outline: 2px solid var(--ring); outline-offset: 1px; }
button svg { width: 1rem; height: 1rem; }
.icon { display: grid; place-items: center; flex: none; width: 2rem; height: 2rem; padding: 0; border: 1px solid var(--border); border-radius: 50%; background: var(--card); color: var(--foreground); }
.icon:hover { background: var(--accent); }
.icon.off { background: var(--foreground); color: var(--card); }
.icon:disabled { opacity: 0.4; }
header .icon { width: 1.5rem; height: 1.5rem; border-color: transparent; }
.stop { min-height: 2rem; padding: 0.25rem 0.75rem; border: 0; border-radius: var(--sorbet-control-radius); background: var(--primary); color: var(--primary-foreground); }
.stop:hover { opacity: 0.9; }
[data-size='small'] footer { grid-template-columns: auto 1fr; }
[hidden] { display: none !important; }
`;
