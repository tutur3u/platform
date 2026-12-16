import sorbet from '@tuturuuu/ui/sorbet-tokens.json';

function theme(mode: 'light' | 'dark') {
  const variables: Record<string, string> = { ...sorbet.color[mode] };
  for (const [name, colors] of Object.entries(sorbet.hues)) {
    variables[name] = colors[mode].fill;
    variables[`${name}-pastel`] = colors.light.fill;
    variables[`${name}-deep`] = colors.light.ink;
    variables[`${name}-pop`] =
      mode === 'dark' ? colors.dark.ink : colors.light.fill;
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
      `:is(#edufest,.td-hive) .${hue}{--k:${pair.light.fill};--s:${pair.light.ink};--lift:var(--row-${hue},0px)}`
  )
  .join('');

export const palette = `
:root{color-scheme:light dark;${theme('light')};
  --day-ink:${sorbet.color.light.foreground};--paper:${sorbet.color.light.background};--lemon:${sorbet.hues.yellow.light.fill};
  --rose:${sorbet.hues.pink.light.fill};--lime:${sorbet.hues.green.light.fill};
  --ease:cubic-bezier(.3,0,0,1);--gut:clamp(20px,5vw,72px);--round:clamp(40px,7vw,110px);
  --pad:clamp(68px,8vw,124px);--sheet:${sorbet.radius.xl}px}
@media(prefers-color-scheme:dark){:root{${theme('dark')}}}
${boothColors}
.hall{height:auto;overflow:visible}
:is(#edufest,.td-hive) .f1{fill:var(--surface)}:is(#edufest,.td-hive) .f2{fill:var(--border-strong)}
:is(#edufest,.td-hive) .grid{stroke:var(--border);stroke-width:.06;fill:none}
:is(#edufest,.td-hive) .t{fill:var(--k)}
:is(#edufest,.td-hive) .l{fill:color-mix(in oklab,var(--k),var(--s) 26%)}
:is(#edufest,.td-hive) .r{fill:color-mix(in oklab,var(--k),var(--s) 48%)}
:is(#edufest,.td-hive) .p rect,:is(#edufest,.td-hive) .p circle{fill:var(--s)}
:is(#edufest,.td-hive) .sh{fill:var(--scrim)}
@media(prefers-color-scheme:dark){:is(#edufest,.td-hive) .p rect,:is(#edufest,.td-hive) .p circle{fill:var(--k)}}
`;
