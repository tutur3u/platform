import {
  drawnFor,
  isRecoloured,
  type Look,
} from '../../../../../src/shared/theme/look';
import { tokensOf } from '../../../../../src/shared/theme/tokens';

let painted: string[] = [];

/** Gives the page the colours, corners and font of a theme. The usual one is what the stylesheet has anyway. */
export function paint(look: Pick<Look, 'theme' | 'own' | 'edit' | 'cursor'>) {
  const { style, classList, dataset } = document.documentElement;
  dataset.cursor = look.cursor;
  const tokens: Record<string, string> =
    look.theme === 'sorbet' && !look.edit
      ? {}
      : tokensOf(drawnFor(look, classList.contains('dark')));
  for (const name of painted) if (!(name in tokens)) style.removeProperty(name);
  for (const [name, value] of Object.entries(tokens))
    style.setProperty(name, value);
  painted = Object.keys(tokens);
  // This one also has stronger edges, no shadows and its own colours for signs.
  if (look.theme === 'high-contrast' && !isRecoloured(look.edit))
    dataset.sorbetPreset = 'high-contrast';
  else delete dataset.sorbetPreset;
}
