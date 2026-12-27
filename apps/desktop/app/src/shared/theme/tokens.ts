import type { Colours, Drawn, Side } from './ready.ts';

/**
 * The names that the shared design uses, for one theme in one mode. Lumen's
 * page and the app's own pages read the same names, so both get this list.
 */
const COLOUR_OF: Record<string, keyof Colours> = {
  '--root-background': 'ground',
  '--background': 'surface',
  '--foreground': 'ink',
  '--card': 'card',
  '--card-foreground': 'ink',
  '--popover': 'card',
  '--popover-foreground': 'ink',
  '--primary': 'accent',
  '--primary-foreground': 'accentInk',
  '--secondary': 'ground',
  '--secondary-foreground': 'ink',
  '--muted': 'ground',
  '--muted-foreground': 'muted',
  '--accent': 'soft',
  '--accent-foreground': 'ink',
  '--border': 'hairline',
  '--input': 'field',
  '--ring': 'ring',
  '--sorbet-field-stroke': 'field',
  '--sidebar-background': 'ground',
  '--sidebar-foreground': 'ink',
  '--sidebar-primary': 'accent',
  '--sidebar-primary-foreground': 'accentInk',
  '--sidebar-accent': 'soft',
  '--sidebar-accent-foreground': 'ink',
  '--sidebar-border': 'hairline',
  '--sidebar-ring': 'ring',
};

/** Fields and buttons, cards, panels. */
const RADII = {
  straight: ['0.25rem', '0.375rem', '0.5rem', '0.375rem'],
  slight: ['0.625rem', '0.75rem', '1rem', '0.625rem'],
  round: ['0.75rem', '1.125rem', '1.5rem', '9999px'],
} as const;

export const FONT_FAMILY = {
  nunito: "'Nunito Variable'",
  inter: "'Inter Variable'",
  system: 'system-ui',
  serif: 'ui-serif',
} as const;

const mixed = (ground: string, ink: string, share: number) => {
  const part = (hex: string, at: number) =>
    Number.parseInt(hex.slice(at, at + 2), 16);
  const mix = (at: number) =>
    Math.round(part(ground, at) * (1 - share) + part(ink, at) * share)
      .toString(16)
      .padStart(2, '0');
  return `#${mix(1)}${mix(3)}${mix(5)}`;
};

/** The marked row has this much of the writing's colour: 24 in hex below. */
export const MARKED = 0.14;
/** Every colour that writing on a coloured side stands on. */
export const sideGrounds = ({ stops, ink }: Side) =>
  stops.flatMap((stop) => [stop, mixed(stop, ink, MARKED)]);

/**
 * The picture lies on top of a plain colour of its own, so that writing also
 * reads where a page draws no picture.
 */
function sideTokens({ stops, ink, muted }: Side): Record<string, string> {
  const [, middle] = stops;
  return {
    '--sidebar-background': middle,
    '--side-picture': `linear-gradient(${stops.join(', ')})`,
    '--side-muted': muted,
    '--sidebar-foreground': ink,
    '--sidebar-primary': ink,
    '--sidebar-primary-foreground': middle,
    '--sidebar-accent': `${ink}24`,
    '--sidebar-accent-foreground': ink,
    '--sidebar-border': `${ink}2e`,
    '--sidebar-ring': ink,
  };
}

export function tokensOf({ colours, side, corners, font }: Drawn) {
  const [field, card, panel, button] = RADII[corners];
  const tokens: Record<string, string> = Object.fromEntries(
    Object.entries(COLOUR_OF).map(([name, colour]) => [name, colours[colour]])
  );
  return {
    ...tokens,
    '--side-picture': 'none',
    '--side-muted': colours.muted,
    ...(side && sideTokens(side)),
    '--radius': field,
    '--radius-xl': card,
    '--radius-2xl': panel,
    '--sorbet-sheet-radius': panel,
    '--sorbet-control-radius': button,
    '--font-sorbet-sans': FONT_FAMILY[font],
  };
}
