import { nativeTheme } from 'electron';
import {
  type AppRows,
  isAppRows,
  USUAL_APP_ROWS,
} from '../../shared/apps/rows.ts';
import type { Drawn } from '../../shared/theme/ready.ts';
import { drawnFor, firstLook, type Look } from '../../shared/theme/look.ts';
import { appLanguage } from '../language.ts';
import { FONT_FAMILY, tokensOf } from '../../shared/theme/tokens.ts';

/**
 * The look in effect, for every page that the app draws. Websites hear only of
 * light or dark, as from the system, and keep their own colours.
 */
let look: Look & { appRows?: unknown } = firstLook();
const listeners = new Set<() => void>();

export function useLook(next: Look & { appRows?: unknown }): void {
  look = next;
  // Tells every page, Lumen's too, and says 'updated' if it is a change.
  if (nativeTheme.themeSource !== next.mode)
    nativeTheme.themeSource = next.mode;
  for (const run of [...listeners]) run();
}

/** Runs when the colours change, by a choice here or by the system. */
export function onColours(run: () => void): () => void {
  listeners.add(run);
  nativeTheme.on('updated', run);
  return () => {
    listeners.delete(run);
    nativeTheme.removeListener('updated', run);
  };
}

const drawn = (dark = nativeTheme.shouldUseDarkColors): Drawn =>
  drawnFor(look, dark);

/** The background of the app's own screens. */
export const ownColour = (): string => drawn().colours.surface;

export const chosenTextSize = () => look.textSize;

/** For Lumen's own settings. What nobody chose here stays as Lumen has it. */
export const lumenChoices = (): Record<string, string> => ({
  ...(look.textSize && { 'lumen.textSize': look.textSize }),
  ...(look.calm !== null && { 'lumen.reduceMotion': `${look.calm}` }),
  ...(look.language && { 'lumen.language': appLanguage() }),
});

let brings: (saved: unknown) => void = () => {};
/** Who keeps what a person had chosen in Lumen. */
export const onLumenChoices = (run: typeof brings) => {
  brings = run;
};
/** Before the app sets its own look there. */
export const lumenHad = (saved: unknown) => brings(saved);

/** How many rows of apps the sidebar shows, also from an older file. */
export const chosenRows = (): AppRows =>
  isAppRows(look.appRows) ? look.appRows : USUAL_APP_ROWS;

const PART = [
  '--background',
  '--foreground',
  '--muted-foreground',
  '--border',
  '--ring',
];

/** What a part of the sidebar over the page is drawn with: as the page is. */
export function partLook(): Record<string, string> {
  const theme = drawn();
  const tokens: Record<string, string> = tokensOf(theme);
  const names = [...PART, '--popover', '--popover-foreground'];
  return {
    ...Object.fromEntries(names.map((name) => [name, tokens[name] ?? ''])),
    '--font': FONT_FAMILY[theme.font],
    '--control-cursor': look.cursor,
    '--text-size': `${look.textSize ?? 100}%`,
  };
}

/** What a window of the app is drawn with, as the dialogs of its pages are. */
export function sheetLook() {
  const tokens: Record<string, string> = tokensOf(drawn());
  const more = ['--card', '--input', '--primary', '--primary-foreground'];
  const names = [...more, '--radius', '--sorbet-control-radius'];
  const look = {
    ...partLook(),
    ...Object.fromEntries(names.map((name) => [name, tokens[name] ?? ''])),
  };
  return { look, isDark: nativeTheme.shouldUseDarkColors, colour: ownColour() };
}

/** All tokens of the pages, for the form that signs in. */
export const loginLook = () => ({
  tokens: { ...tokensOf(drawn()), ...partLook() } as Record<string, string>,
  isDark: nativeTheme.shouldUseDarkColors,
});

/** The colours, the font and the text size of the sidebar. */
export function sidebarLook(): Record<string, string> {
  const theme = drawn();
  const names = Object.entries(tokensOf(theme)).filter(
    ([name]) =>
      name === '--background' ||
      name === '--border' ||
      name.startsWith('--side')
  );
  return {
    ...Object.fromEntries(names),
    '--font': FONT_FAMILY[theme.font],
    '--control-cursor': look.cursor,
    '--text-size': `${look.textSize ?? 100}%`,
  };
}

/** What a small view over the pages is drawn with. */
export function noticeLook() {
  const theme = drawn();
  const tokens: Record<string, string> = tokensOf(theme);
  const names = ['--card', '--foreground', '--muted-foreground', '--border'];
  names.push('--primary', '--primary-foreground', '--ring', '--accent');
  names.push('--radius-xl', '--sorbet-control-radius');
  return {
    /** Null: as the system says. */
    calm: look.calm,
    colours: {
      ...Object.fromEntries(names.map((name) => [name, tokens[name] ?? ''])),
      '--font': FONT_FAMILY[theme.font],
      '--control-cursor': look.cursor,
      '--text-size': `${look.textSize ?? 100}%`,
    } as Record<string, string>,
  };
}

/** The usual theme is what each page already has, so it adds nothing. */
const isUsual = () => look.theme === 'sorbet' && !look.edit;

const both = (light: string, dark: string) => `light-dark(${light}, ${dark})`;

/** Home, Tasks, Calendar and the app's messages have short names of their own. */
export function plannerColours(): string {
  if (isUsual()) return '';
  const { colours: light } = drawn(false);
  const { colours: dark } = drawn(true);
  const values = {
    ground: both(light.ground, dark.ground),
    page: both(light.surface, dark.surface),
    card: both(light.card, dark.card),
    soft: both(light.ground, dark.ground),
    chosen: both(light.soft, dark.soft),
    line: both(light.hairline, dark.hairline),
    field: both(light.field, dark.field),
    ink: both(light.ink, dark.ink),
    mute: both(light.muted, dark.muted),
    ring: both(light.ring, dark.ring),
    hover: `color-mix(in srgb, ${both(light.ink, dark.ink)} 6%, transparent)`,
  };
  const lines = Object.entries(values).map(
    ([name, value]) => `  --${name}: ${value};`
  );
  return `:root:root:root {\n${lines.join('\n')}\n}`;
}

/** What the page before Lumen's own is drawn with. */
export function frameLook() {
  const light: Record<string, string> = tokensOf(drawn(false));
  const dark: Record<string, string> = tokensOf(drawn(true));
  const of = (name: string) => both(light[name] ?? '', dark[name] ?? '');
  return {
    textSize: look.textSize,
    colours: {
      side: of('--sidebar-background'),
      edge: of('--sidebar-border'),
      page: of('--background'),
      ink: of('--foreground'),
    },
  };
}

/** Heavier than Lumen's own rules, and than the shared look before it. */
const LUMEN = ':root[data-ui][data-ui][data-ui][data-ui]';

/** What Lumen's page gets on top of the shared look. */
export function lumenColours(): string {
  if (isUsual()) return '';
  const rule = (selector: string, dark: boolean) =>
    `${selector} {\n${Object.entries(tokensOf(drawn(dark)))
      .map(([name, value]) => `  ${name}: ${value};`)
      .join('\n')}\n}`;
  return `${rule(LUMEN, false)}\n${rule(`${LUMEN}.dark`, true)}`;
}
