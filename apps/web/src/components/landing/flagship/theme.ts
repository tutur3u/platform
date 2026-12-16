import sorbet from '@tuturuuu/ui/sorbet-tokens.json';

function theme(mode: 'light' | 'dark') {
  const variables: Record<string, string> = { ...sorbet.color[mode] };
  for (const [name, colors] of Object.entries(sorbet.hues)) {
    variables[name] = colors[mode].fill;
    variables[`${name}-ink`] = colors[mode].ink;
    variables[`${name}-calm`] = colors[mode].calm;
  }
  for (const [name, shadow] of Object.entries(sorbet.shadow[mode])) {
    variables[`shadow-${name}`] = shadow;
  }
  const night = mode === 'dark';
  for (const [i, hue] of (['pink', 'blue', 'green'] as const).entries()) {
    const pair = sorbet.hues[hue][mode];
    variables[`u${i + 1}`] = night ? pair.ink : pair.fill;
    variables[`u${i + 1}t`] = night ? sorbet.color.dark.background : pair.ink;
  }
  variables.stage = night ? 'var(--purple)' : 'var(--yellow)';
  variables.midnight = night ? 'var(--surface-sunken)' : 'var(--foreground)';
  return Object.entries(variables)
    .map(([name, value]) => `--${name}:${value}`)
    .join(';');
}

const boothColors = Object.entries(sorbet.hues)
  .map(
    ([hue, pair]) =>
      `#edufest .${hue}{--k:${pair.light.fill};--s:${pair.light.ink}}`
  )
  .join('');

export const palette = `
:root{color-scheme:light dark;${theme('light')};
  --paper:${sorbet.color.light.background};--lemon:${sorbet.hues.yellow.light.fill};
  --rose:${sorbet.hues.pink.light.fill};--lime:${sorbet.hues.green.light.fill};
  --ease:cubic-bezier(.3,0,0,1);--gut:clamp(20px,5vw,72px);--round:clamp(40px,7vw,110px);
  --pad:clamp(68px,8vw,124px);--sheet:${sorbet.radius.xl}px}
@media(prefers-color-scheme:dark){:root{${theme('dark')}}}
${boothColors}
.hall{height:auto;overflow:visible}
#edufest .f1{fill:var(--surface)}#edufest .f2{fill:var(--border-strong)}
#edufest .grid{stroke:var(--border);stroke-width:.06;fill:none}
#edufest .t{fill:var(--k)}
#edufest .l{fill:color-mix(in oklab,var(--k),var(--s) 26%)}
#edufest .r{fill:color-mix(in oklab,var(--k),var(--s) 48%)}
#edufest .p rect,#edufest .p circle{fill:var(--s)}
#edufest .sh{fill:var(--scrim)}
@media(prefers-color-scheme:dark){#edufest .p rect,#edufest .p circle{fill:var(--k)}}
`;
