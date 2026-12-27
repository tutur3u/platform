import {
  type AppRows,
  USUAL_APP_ROWS,
} from '../../../../../src/shared/apps/rows';
import type { LookState } from '../../../../../src/shared/theme/calls';
import { USUAL_ICON } from '../../../../../src/shared/theme/icons';
import {
  firstLook,
  type LanguageChoice,
  type TextSize,
} from '../../../../../src/shared/theme/look';
import { isReadyId } from '../../../../../src/shared/theme/ready';

/** Everything on the page that can be restored, as it comes. Themes that a person made always stay. */
export const USUAL = {
  mode: firstLook().mode,
  textSize: '100' as TextSize,
  language: 'system' as LanguageChoice,
  cursor: firstLook().cursor,
  calm: false,
  theme: firstLook().theme,
  edit: firstLook().edit,
  icon: USUAL_ICON,
  badge: true,
  appRows: USUAL_APP_ROWS as AppRows,
};
type Name = keyof typeof USUAL;
type Change = Partial<Pick<LookState, Name>>;
export type Changes = readonly { usual: Change; was: Change }[];
export type Now = Pick<LookState, Name | 'own'>;

/**
 * What differs from how the app comes, in an order that also works backwards:
 * a theme starts without its changes, so they follow it.
 */
export function changesOf(look: Pick<LookState, Name>): Changes {
  return (Object.keys(USUAL) as Name[])
    .filter((name) => {
      // The app has no other icon here, or none without its sign.
      if (look[name] === null && name !== 'edit') return false;
      return look[name] !== USUAL[name];
    })
    .map((name) => ({
      usual: { [name]: USUAL[name] },
      was: { [name]: look[name] },
    }));
}

/**
 * What Undo may still put back. Whatever was chosen since then stays, and a
 * theme that is gone by now doesn't come back, nor do its changes.
 */
export function stillToUndo(changes: Changes, now: Now): Changes {
  const isThere = ({ was: { theme } }: Changes[number]) =>
    theme === undefined ||
    isReadyId(theme) ||
    now.own.some(({ id }) => id === theme);
  const hasTheme = now.theme === USUAL.theme && changes.every(isThere);
  return changes.filter(({ usual }) => {
    const [name] = Object.keys(usual) as Name[];
    if (!name || now[name] !== USUAL[name]) return false;
    return hasTheme || (name !== 'theme' && name !== 'edit');
  });
}
