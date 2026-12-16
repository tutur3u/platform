import sorbet from '@tuturuuu/ui/sorbet-tokens.json';

export const latin = '/media/field-guide/latin.8a5b5841729c.woff2';
export const vietnamese = '/media/field-guide/vietnamese.58a2faf88435.woff2';

// Standalone documents do not load the dashboard stylesheet.
function theme(mode: 'light' | 'dark') {
  const variables: Record<string, string> = { ...sorbet.color[mode] };
  for (const [name, colors] of Object.entries(sorbet.hues)) {
    for (const [tone, value] of Object.entries(colors[mode])) {
      variables[`${name}-${tone}`] = value;
    }
  }
  return Object.entries(variables)
    .filter(([name]) => rules.includes(`var(--${name})`))
    .map(([name, value]) => `--${name}:${value}`)
    .join(';');
}

const rules = `
:root{--emphasis:var(--purple-ink);
  --sky:var(--ground);
  --haze:var(--orange-fill);
  --sun:var(--yellow-fill);
  --orange:var(--orange-fill);
  --silk:var(--surface);
  --canopy:var(--red-ink);
  --mist:var(--red-fill);
  --far:color-mix(in srgb,var(--red-fill),var(--purple-fill));
  --ridge:color-mix(in srgb,var(--purple-fill) 76%,var(--purple-ink));
  --water:var(--orange-calm);
  --river:var(--purple-fill);
  --woods:color-mix(in srgb,var(--purple-ink),var(--purple-fill));
  --pine:color-mix(in srgb,var(--purple-ink) 40%,var(--foreground));
  --front:var(--foreground)}
@media(prefers-color-scheme:dark){:root{--sky:var(--blue-calm);
  --haze:var(--purple-fill);
  --sun:var(--yellow-ink);
  --orange:var(--orange-ink);
  --mist:var(--purple-fill);
  --far:var(--blue-fill);
  --ridge:var(--blue-calm);
  --water:var(--purple-ink);
  --river:var(--blue-fill);
  --woods:var(--purple-calm);
  --pine:var(--ground);
  --front:var(--background);
  --silk:var(--foreground)}}
* {box-sizing:border-box}
body,h1,h2,p,figure {margin:0}
body {background:var(--background);color:var(--foreground);font:1rem/1.5 system-ui,sans-serif}
a {color:inherit;text-decoration:none}
a:hover {text-decoration:underline;text-underline-offset:.3em}
a:focus-visible {outline:3px solid var(--ring);outline-offset:5px}
header,nav,.brand,.actions,.pill,footer {display:flex;align-items:center}
header,footer {width:min(90%,88rem);margin:auto;justify-content:space-between;gap:1rem}
header {min-height:5.5rem;background:var(--background)}
.brand,h1,h2 {font-family:Display,system-ui,sans-serif;font-weight:800;letter-spacing:-.06em}
.brand {gap:.5rem;font-size:1.5rem}
.brand img {object-fit:contain}
nav {gap:2rem}
nav,.actions,.pill {font-size:.9375rem;font-weight:600}
nav a,.actions a {padding-block:.75rem}
.actions {gap:1.5rem}
.actions a {min-width:1.75rem;text-align:center}
.actions a[lang] {text-transform:uppercase}
.pill {background:var(--primary);color:var(--primary-foreground);justify-content:center;gap:1rem;border-radius:var(--full);padding:1rem 1.75rem;width:fit-content;margin:auto}
.pill:hover {background:var(--emphasis);text-decoration:none}
.hero {position:relative;isolation:isolate;overflow:hidden;background:linear-gradient(var(--background) 14%,var(--sky) 57%,var(--haze) 78%);text-align:center}
.intro {position:relative;z-index:1;margin:0 auto;padding-top:clamp(3rem,6vw,7rem);width:min(96%,72rem)}
h1 {font-size:clamp(2.5rem,7.7vw,8rem);line-height:1.03}
em {display:block;font-family:Georgia,"Times New Roman",serif;font-weight:400;color:var(--emphasis);letter-spacing:-.055em;font-size:1.13em;line-height:1.06}
.intro p {max-width:34rem;width:91%;margin:1.5rem auto 1.75rem;text-wrap:balance;font-size:clamp(1.05rem,1.45vw,1.3125rem);line-height:1.5}
.valley {display:block;width:max(100%,64rem);height:auto;position:relative;left:50%;transform:translateX(-50%);margin-bottom:-1px;margin-top:clamp(-21rem,-14vw,-9rem);pointer-events:none}
@media(max-width:46rem){
header {min-height:4.5rem}
nav {display:none}
.brand {font-size:1.25rem}
.actions {gap:1rem}
.intro {padding-top:3rem}
h1 {font-size:clamp(2rem,10.2vw,4.5rem)}
.intro p {margin-block:1.25rem}
.valley {width:clamp(34rem,160vw,64rem);margin-top:clamp(-8rem,-18vw,-4rem)}
}
@media(max-width:38rem){
.birds {transform:translate(485px,245px) scale(.8)}
.birds2 {transform:translate(1100px,279px) scale(-.65,.65)}
.float use:first-child {transform:translate(1180px,176px) scale(1.08)}
.float use:last-child {transform:translate(416px,202px) scale(.72)}
}

.skip {position:absolute;z-index:3;top:1rem;left:1rem;transform:translateY(-200%);background:var(--surface);padding:1rem}
.skip:focus {transform:none}
:lang(vi) h1 {line-height:1.16}
:lang(vi) em {line-height:1.23}
:lang(vi) .intro p {max-width:40rem}
.tour {background:var(--front);color:var(--background);padding:5rem 5vw;text-align:center}
.tour a,.chapter a {display:inline-flex;align-items:center;gap:.75rem;min-height:3rem;font-weight:650}
.tour a {margin-top:2rem}
.tour a:focus-visible {outline-color:currentColor}
h2 {font-size:clamp(2.25rem,4.6vw,5rem);line-height:1.13;text-wrap:balance}
.tour h2 {max-width:19ch;margin:auto}
.chapter {width:min(88%,74rem);margin:auto;padding-block:clamp(4rem,8vw,8rem);display:grid;grid-template-columns:1fr 1fr;align-items:center;gap:8%;border-bottom:1px solid var(--border)}
.figure-first figure {order:-1}
.chapter h2 {font-size:clamp(2rem,3.6vw,3.75rem);margin-top:1rem}
.chapter p,.end p {font-size:clamp(1.0625rem,1.5vw,1.25rem);line-height:1.65;color:var(--muted-foreground);margin:1.25rem 0}
.chapter a {color:var(--emphasis)}
.tag {font:600 .875rem ui-monospace,monospace;letter-spacing:.03em}
figure {background:var(--wash);padding:10%;border-radius:var(--xl)}
.window {background:var(--surface);border:1px solid var(--border);border-radius:var(--xl);padding:8%;box-shadow:0 1.5rem 3rem -2rem var(--scrim);font-size:clamp(.82rem,1.3vw,1rem)}
.window strong,.window b {display:block}
.window strong {font:800 1.35em/1.25 Display,system-ui,sans-serif;letter-spacing:-.045em}
.window b {margin:1.5em auto .7em}
.poll,.chart {display:grid;grid-template-columns:repeat(3,1fr);gap:.5rem;margin:1.25rem 0;text-align:center}
.poll span,.stamp {padding:.65em .25em;border-radius:var(--md);background:var(--ground);font-weight:600;font-size:.875em}
.poll span:nth-child(2),.stamp {color:var(--green-ink);background:var(--green-calm)}
.task {display:flex;align-items:center;padding:.6em 0;gap:.7em;border-top:1px solid var(--border)}
.task::before {content:'';border:1px solid var(--field-stroke);border-radius:var(--full);width:1em;height:1em}
.task:first-of-type::before {background:var(--green-fill);border-color:var(--green-ink)}
.chart {align-items:end;font-size:.875em}
.chart span::before {content:'';display:block;background:var(--blue-fill);border-radius:var(--md) var(--md) 0 0;margin-block:.5rem;height:6em}
.chart span:nth-child(2)::before {height:4em;background:var(--purple-fill)}
.chart span:last-child::before {height:2.8em;background:var(--teal-fill)}
.stamp {display:block;margin-top:1.25rem;padding-inline:1em;width:fit-content}
.window svg {width:100%;height:auto;border-radius:var(--md);margin-bottom:1rem}
.plan {--wash:var(--purple-calm)}
.notes {--wash:var(--blue-calm)}
.lesson {--wash:var(--orange-calm)}
.end {text-align:center;padding:clamp(5rem,10vw,9rem) 5%}
.end h2 {max-width:16ch;margin:0 auto 2.5rem}
.end p {max-width:34rem;text-wrap:balance;margin:3rem auto 0}
.end p a {color:var(--emphasis);font-weight:650;white-space:nowrap}
footer {border-top:1px solid var(--border);padding-block:2rem;flex-wrap:wrap}
footer nav {display:flex;flex-wrap:wrap;gap:.5rem 1.25rem}
@media(max-width:46rem){
  .chapter {grid-template-columns:1fr;gap:2rem}
  .figure-first figure {order:0}
  .tour {padding-block:3.5rem}
  figure {padding:7%}
  .window {font-size:.9375rem}
}
@media(prefers-color-scheme:dark){
  .tour {color:var(--foreground)}
}
@media(prefers-reduced-motion:no-preference){
  @view-transition {navigation:auto}
  html {scroll-behavior:smooth}
  .float {animation:drift 4s ease-in-out}
  .pill:hover {transition:background-color .18s}
  @supports (animation-timeline:view()) {
    .window {animation:unfold linear both;animation-timeline:view();animation-range:entry 0% entry 100%}
  }
}
@keyframes drift {50% {transform:translateY(-12px)}}
@keyframes unfold {from {transform:translateY(10%) rotate(-3deg)}to {transform:none}}
`;

export const styles = `
@font-face {
  font-family:Display; font-weight:800; font-display:optional;
  src:url(${latin}) format("woff2");
}
@font-face {
  font-family:Display; font-weight:800; font-display:optional;
  src:url(${vietnamese}) format("woff2");
  unicode-range:U+0102-0103,U+0110-0111,U+0128-0129,U+0168-0169,U+01A0-01A1,U+01AF-01B0,U+0300-0301,U+0303-0304,U+0308-0309,U+0323,U+0329,U+1EA0-1EF9,U+20AB;
}
:root { color-scheme: light dark; ${theme('light')}; --md:${sorbet.radius.md}px; --xl:${sorbet.radius.xl}px; --full:${sorbet.radius.full}px }
@media(prefers-color-scheme:dark) { :root { ${theme('dark')} } }
${rules}
`;
