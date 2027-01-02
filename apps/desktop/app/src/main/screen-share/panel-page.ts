/** It has no script and can load nothing: the preload writes into it. */
export const PANEL_PAGE = `data:text/html;charset=utf-8,${encodeURIComponent(`<!doctype html>
<html>
<meta charset="utf-8">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; font-src data:; img-src data:; form-action 'none'">
<title></title>
<style>
:root { font-size: var(--text-size, 100%); color-scheme: light dark; }
* { box-sizing: border-box; }
body { margin: 0; height: 100vh; background: var(--card); color: var(--foreground); font: 0.875rem/1.25rem var(--font, system-ui), system-ui; cursor: default; user-select: none; }
main { display: grid; grid-template-columns: minmax(0, 1fr) minmax(0, 1fr); height: 100%; }
h2 { margin: 0; font-size: 0.875rem; line-height: 1.25rem; font-weight: 700; }
.sources { overflow-y: auto; padding: 1.125rem; border-inline-end: 1px solid var(--border); }
.sources section + section { margin-top: 1.125rem; }
.grid { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 0.625rem; margin-top: 0.625rem; }
.card { position: relative; display: block; min-width: 0; padding: 0.5rem; border: 1px solid var(--border); border-radius: var(--radius-xl); }
.card:hover { background: var(--accent); }
.card:has(:checked) { border-color: var(--primary); box-shadow: inset 0 0 0 1px var(--primary); background: var(--accent); }
.card:has(:focus-visible) { outline: 2px solid var(--ring); outline-offset: 2px; }
.card input { position: absolute; opacity: 0; }
.picture { display: block; width: 100%; height: 5.25rem; border-radius: 0.375rem; object-fit: contain; }
.name { display: flex; align-items: center; gap: 0.375rem; margin-top: 0.375rem; font-size: 0.75rem; line-height: 1rem; }
.name img { flex: none; width: 1rem; height: 1rem; }
.name span { min-width: 0; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.chosen { display: flex; flex-direction: column; min-height: 0; overflow-y: auto; padding: 1.125rem; background: color-mix(in oklab, var(--accent) 35%, var(--card)); }
.preview { display: grid; place-items: center; flex: none; height: 15rem; margin: 0.625rem 0 0.875rem; border: 1px solid var(--border); border-radius: var(--radius-xl); overflow: hidden; color: var(--muted-foreground); text-align: center; }
.preview img { display: block; width: 100%; height: 100%; min-height: 0; object-fit: contain; }
.preview p { margin: 0; padding: 1rem; }
.option { display: flex; align-items: center; justify-content: space-between; gap: 1rem; padding: 0.4375rem 0; }
.option input { appearance: none; flex: none; position: relative; width: 2.25rem; height: 1.25rem; margin: 0; border-radius: 99px; background: color-mix(in oklab, var(--muted-foreground) 55%, transparent); }
.option input::after { content: ''; position: absolute; inset: 0.125rem auto auto 0.125rem; width: 1rem; height: 1rem; border-radius: 50%; background: var(--card); }
.option input:checked { background: var(--primary); }
.option input:checked::after { inset-inline-start: 1.125rem; }
.buttons { display: flex; justify-content: flex-end; gap: 0.5rem; margin-top: auto; padding-top: 0.875rem; }
button { min-height: 2.125rem; padding: 0.25rem 1rem; border: 1px solid var(--border); border-radius: var(--sorbet-control-radius); background: var(--card); color: var(--foreground); font: inherit; font-weight: 600; cursor: var(--control-cursor, default); }
button:hover { background: var(--accent); }
button.main { border-color: transparent; background: var(--primary); color: var(--primary-foreground); }
button.main:hover { opacity: 0.9; }
button:disabled { opacity: 0.5; }
button:focus-visible, .option input:focus-visible { outline: 2px solid var(--ring); outline-offset: 2px; }
.refused { display: flex; flex-direction: column; justify-content: center; max-width: 30rem; height: 100%; margin: 0 auto; padding: 1.5rem; }
.refused h2 { font-size: 1.125rem; line-height: 1.5rem; }
.refused p { margin: 0.5rem 0 0; color: var(--muted-foreground); }
.refused .buttons { margin-top: 0; }
[hidden] { display: none !important; }
</style>
<div class="refused" data-view="waiting" role="status">
<p data-text="shareWaiting"></p>
<div class="buttons"><button type="button" data-press="cancel" data-text="shareCancel"></button></div>
</div>
<main data-view="pictures" hidden>
<div class="sources">
<section><h2 data-text="shareScreens"></h2><div class="grid" data-kind="screen" role="radiogroup"></div></section>
<section><h2 data-text="shareWindows"></h2><div class="grid" data-kind="window" role="radiogroup"></div></section>
<section><h2 data-text="shareElsewhere"></h2><div class="grid" data-kind="elsewhere" role="radiogroup"></div></section>
</div>
<div class="chosen">
<h2 data-text="sharePreview"></h2>
<div class="preview"><p data-text="shareChoose"></p><img alt="" hidden></div>
<label class="option" data-offer="sound"><span data-text="shareSound"></span><input type="checkbox" role="switch"></label>
<label class="option" data-offer="motion"><span data-text="shareMotion"></span><input type="checkbox" role="switch"></label>
<div class="buttons"><button type="button" data-press="cancel" data-text="shareCancel"></button><button type="button" class="main" data-press="share" data-text="shareStart" disabled></button></div>
</div>
</main>
<div class="refused" data-view="late" role="alert" hidden>
<h2 data-text="shareLateTitle"></h2><p data-text="shareLateBody"></p>
<div class="buttons"><button type="button" data-press="cancel" data-text="shareCancel"></button><button type="button" class="main" data-press="again" data-text="retry"></button></div>
</div>
<div class="refused" data-view="refused" role="alert" hidden>
<h2 data-text="shareRefusedTitle"></h2><p data-text="shareRefusedBody"></p>
<div class="buttons"><button type="button" data-press="cancel" data-text="shareCancel"></button><button type="button" class="main" data-press="settings" data-text="shareSettings"></button></div>
</div>
</html>`)}`;
