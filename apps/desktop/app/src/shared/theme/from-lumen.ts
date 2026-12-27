import {
  isTextSize,
  nearRecipe,
  type OwnId,
  type OwnTheme,
  readRecipe,
  type TextSize,
} from './look.ts';
import { type ReadyId, isReadyId } from './ready.ts';

/** What a person chose in Lumen before one look counted for the whole app. */
export type FromLumen = {
  own: readonly OwnTheme[];
  textSize: TextSize | null;
  calm: boolean | null;
};

/** Always the same id, so it can only be there once. */
const MINE: OwnId = 'own-00000000-0000-4000-8000-000000000001';

const CLASSIC = ['tuturuuu', 'growth', 'energy', 'impact', 'mono'];
const START: Record<string, ReadyId> = {
  classic: 'tuturuuu',
  sorbet: 'sorbet',
};
/** Every colour of Lumen is a ready theme here, under the same name. */
function readyOf(design: unknown, palette: unknown): ReadyId | null {
  if (design !== 'classic' && design !== 'sorbet') return null;
  if (!isReadyId(palette)) return null;
  return CLASSIC.includes(palette) === (design === 'classic') ? palette : null;
}

const themeOf = (id: OwnId, name: unknown, from: ReadyId): OwnTheme | null => {
  const recipe = readRecipe({
    ...nearRecipe(from, []),
    name: typeof name === 'string' ? name : '',
  });
  return recipe && { id, ...recipe };
};

function savedLooks(stored: unknown): (OwnTheme & { from: ReadyId })[] {
  let rows: unknown;
  try {
    rows = JSON.parse(typeof stored === 'string' ? stored : '[]');
  } catch {
    return [];
  }
  const found = new Map<OwnId, OwnTheme & { from: ReadyId }>();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (typeof row !== 'object' || row === null) continue;
    const { id, name, design, palette } = row as Record<string, unknown>;
    const from = readyOf(design, palette);
    const number = /^saved-([0-9a-f-]{36})$/.exec(String(id))?.[1];
    if (!from || !number) continue;
    // The same number, so a second time finds it and adds nothing.
    const theme = themeOf(`own-${number}`, name, from);
    if (theme) found.set(theme.id, { ...theme, from });
  }
  return [...found.values()];
}

/** Lumen's stored choices, before the app sets its own there. Nothing is guessed. */
export function fromLumen(saved: unknown, mine: string): FromLumen {
  const all = (
    typeof saved === 'object' && saved !== null ? saved : {}
  ) as Record<string, unknown>;
  const looks = savedLooks(all['lumen.themeProfiles']);
  // Colours chosen before Lumen had two designs belong to Sorbet.
  const design =
    all['lumen.design'] || (all['lumen.sorbetPreset'] ? 'sorbet' : null);
  const palette =
    all[design === 'classic' ? 'lumen.classicPalette' : 'lumen.sorbetPreset'] ||
    START[String(design)];
  const now = readyOf(design, palette);
  // Peach is what the app itself sets there, so it says nothing about the person.
  const isOwn =
    now !== null && now !== 'sorbet' && !looks.some(({ from }) => from === now);
  const last = isOwn ? themeOf(MINE, mine, now) : null;
  const size = all['lumen.textSize'];
  const calm = all['lumen.reduceMotion'];
  return {
    own: [...(last ? [last] : []), ...looks.map(({ from: _, ...own }) => own)],
    textSize: isTextSize(size) ? size : null,
    calm: calm === 'true' ? true : calm === 'false' ? false : null,
  };
}
