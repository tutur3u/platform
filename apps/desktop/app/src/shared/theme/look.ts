import { drawnOwn } from './derive.ts';
import {
  CORNERS,
  type Corners,
  type Drawn,
  drawnReady,
  FONTS,
  type Font,
  isReadyId,
  type ReadyId,
} from './ready.ts';

/** How the whole app looks: one choice for every page, kept on this Mac. */

export const MODES = ['system', 'light', 'dark'] as const;
export type Mode = (typeof MODES)[number];
export const TEXT_SIZES = ['100', '110', '120', '130'] as const;
export type TextSize = (typeof TEXT_SIZES)[number];

export type OwnId = `own-${string}`;
/** What a person chooses for a theme of their own. The app does the rest. */
export type Recipe = {
  name: string;
  main: string;
  background: string | null;
  corners: Corners;
  font: Font;
};
export type OwnTheme = Recipe & { id: OwnId };
export type ThemeId = ReadyId | OwnId;
/** Changes to the chosen theme that are not saved as one of their own. */
export type Edit = Partial<Omit<Recipe, 'name'>>;

/** 'system' follows the language of this computer. */
export const LANGUAGE_CHOICES = ['system', 'en', 'vi'] as const;
export type LanguageChoice = (typeof LANGUAGE_CHOICES)[number];

export const CURSORS = ['pointer', 'default'] as const;
export type Look = {
  cursor: (typeof CURSORS)[number];
  mode: Mode;
  theme: ThemeId;
  /** Null as long as nobody chose one here. */
  textSize: TextSize | null;
  own: readonly OwnTheme[];
  edit: Edit | null;
  /** Less motion. Null as long as nobody chose here. */
  calm: boolean | null;
  /** Null as long as nobody chose here. Then it is this computer's too. */
  language: LanguageChoice | null;
};

/** How many a person can make. */
export const MOST_OWN = 20;
/** Those, and up to 21 that come over from Lumen. */
export const MOST_KEPT = 41;
export const NAME_LENGTH = 40;
/** A theme in a file is a few words long. */
export const FILE_BYTES = 4_096;

export const firstLook = (): Look => ({
  mode: 'system',
  theme: 'sorbet',
  textSize: null,
  own: [],
  edit: null,
  cursor: 'pointer',
  calm: null,
  language: null,
});

const isOneOf = <Name extends string>(
  names: readonly Name[],
  value: unknown
): value is Name => names.some((name) => name === value);

export const isMode = (value: unknown) => isOneOf(MODES, value);
export const isTextSize = (value: unknown) => isOneOf(TEXT_SIZES, value);
const OWN = /^own-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;
export const isOwnId = (value: unknown): value is OwnId =>
  typeof value === 'string' && OWN.test(value);
const isColour = (value: unknown): value is string =>
  typeof value === 'string' && /^#[0-9a-f]{6}$/.test(value);

/** A name is one line of text. Signs that draw nothing or turn text around go. */
const cleanName = (value: unknown): string | null => {
  if (typeof value !== 'string' || value.length > 1_000) return null;
  const plain = value
    .normalize('NFC')
    .replace(/[\p{C}\p{Zl}\p{Zp}]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...plain].slice(0, NAME_LENGTH).join('').trim() || null;
};

const RECIPE = ['name', 'main', 'background', 'corners', 'font'];

/** Exactly these five, each from its list. Anything else is no theme. */
export function readRecipe(value: unknown): Recipe | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  if (Object.keys(value).sort().join() !== [...RECIPE].sort().join())
    return null;
  const { name, main, background, corners, font } = value as Record<
    string,
    unknown
  >;
  const plain = cleanName(name);
  if (
    plain === null ||
    !isColour(main) ||
    !(background === null || isColour(background)) ||
    !isOneOf(CORNERS, corners) ||
    !isOneOf(FONTS, font)
  )
    return null;
  return { name: plain, main, background, corners, font };
}

/** At least one of the four, and nothing else. Null if it is no change. */
export function readEdit(value: unknown): Edit | null {
  if (typeof value !== 'object' || value === null || Array.isArray(value))
    return null;
  if (!Object.keys(value).length || 'name' in value) return null;
  const all = { ...nearRecipe('sorbet', []), name: 'edit', ...value };
  const read = readRecipe(all) as Record<string, unknown> | null;
  return (
    read &&
    Object.fromEntries(Object.keys(value).map((name) => [name, read[name]]))
  );
}

const KIND = 'tuturuuu-theme';

export const themeFile = ({ name, main, background, corners, font }: Recipe) =>
  `${JSON.stringify(
    { kind: KIND, version: 1, name, main, background, corners, font },
    null,
    2
  )}\n`;

/** A file from somebody else. Colours may be written in capital letters. */
export function readThemeFile(text: string): Recipe | null {
  let value: unknown;
  try {
    value = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof value !== 'object' || value === null) return null;
  const { kind, version, ...rest } = value as Record<string, unknown>;
  if (kind !== KIND || version !== 1) return null;
  const small = (colour: unknown) =>
    typeof colour === 'string' ? colour.toLowerCase() : colour;
  if ('main' in rest) rest.main = small(rest.main);
  if ('background' in rest) rest.background = small(rest.background);
  return readRecipe(rest);
}

/** From the file on this Mac. What it does not know falls back, bit by bit. */
export function readLook(saved: unknown): Look {
  const look = firstLook();
  if (typeof saved !== 'object' || saved === null) return look;
  const { mode, theme, textSize, own, edit, calm, cursor, language } =
    saved as Record<string, unknown>;
  const mine = new Map<OwnId, OwnTheme>();
  for (const item of Array.isArray(own) ? own : []) {
    if (typeof item !== 'object' || item === null) continue;
    const { id, ...rest } = item as Record<string, unknown>;
    const recipe = readRecipe(rest);
    if (isOwnId(id) && recipe && !mine.has(id) && mine.size < MOST_KEPT)
      mine.set(id, { id, ...recipe });
  }
  return {
    mode: isMode(mode) ? mode : look.mode,
    theme:
      isReadyId(theme) || (isOwnId(theme) && mine.has(theme))
        ? theme
        : look.theme,
    textSize: isTextSize(textSize) ? textSize : null,
    own: [...mine.values()],
    edit: readEdit(edit),
    cursor: isOneOf(CURSORS, cursor) ? cursor : 'pointer',
    calm: typeof calm === 'boolean' ? calm : null,
    language: isOneOf(LANGUAGE_CHOICES, language) ? language : null,
  };
}

const drawnTheme = (
  { theme, own }: Pick<Look, 'theme' | 'own'>,
  dark: boolean
): Drawn => {
  if (isReadyId(theme)) return drawnReady(theme, dark);
  const mine = own.find(({ id }) => id === theme);
  return mine ? drawnOwn(mine, dark) : drawnReady('sorbet', dark);
};

/** The choices behind a theme. For a ready one they are only near it. */
export function nearRecipe(
  theme: ThemeId,
  own: Look['own']
): Omit<Recipe, 'name'> {
  const mine = own.find(({ id }) => id === theme);
  if (mine) {
    const { main, background, corners, font } = mine;
    return { main, background, corners, font };
  }
  const { colours, corners, font } = drawnTheme({ theme, own }, false);
  return { main: colours.accent, background: colours.soft, corners, font };
}

/** With other corners or another font, a ready theme keeps its exact colours. */
export const isRecoloured = (edit: Edit | null | undefined) =>
  edit?.main !== undefined || edit?.background !== undefined;

export function drawnFor(
  look: Pick<Look, 'theme' | 'own'> & { edit?: Edit | null },
  dark: boolean
): Drawn {
  const { theme, own, edit } = look;
  if (isRecoloured(edit))
    return drawnOwn({ ...nearRecipe(theme, own), ...edit }, dark);
  const { corners, font, ...drawn } = drawnTheme(look, dark);
  return {
    ...drawn,
    corners: edit?.corners ?? corners,
    font: edit?.font ?? font,
  };
}
