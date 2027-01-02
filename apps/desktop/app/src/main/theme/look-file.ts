import { randomUUID } from 'node:crypto';
import { readFileSync, renameSync, writeFileSync } from 'node:fs';
import {
  type AppRows,
  isAppRows,
  USUAL_APP_ROWS,
} from '../../shared/apps/rows.ts';
import {
  type IconId,
  isIconId,
  FIRST_ICON,
  packedIcon,
} from '../../shared/theme/icons.ts';
import type { FromLumen } from '../../shared/theme/from-lumen.ts';
import {
  type Look,
  MOST_KEPT,
  MOST_OWN,
  type OwnId,
  type Recipe,
  readLook,
} from '../../shared/theme/look.ts';

type Saved = Look & {
  signInDismissed?: true;
  icon: IconId;
  /** The icon has the sign of the app's channel. */
  badge: boolean;
  /**
   * Somebody chose it. The file also holds what an app only came with, so
   * without this mark a value can be an old usual one.
   */
  iconChosen?: true;
  badgeChosen?: true;
  /** How many rows of apps the sidebar shows. */
  appRows: AppRows;
  /** What Lumen had was brought over, which happens once. */
  broughtOver: boolean;
};

/** Remembers on this Mac how the app looks. No account and no network. */
export class LookFile {
  readonly #path: string;
  #saved: Saved;

  constructor(path: string, edition = 'nightly') {
    this.#path = path;
    let saved: unknown;
    try {
      saved = JSON.parse(readFileSync(path, 'utf8'));
    } catch {
      // The first start, or a damaged file: the app looks as it first did.
    }
    const given = (
      typeof saved === 'object' && saved !== null ? saved : {}
    ) as Record<string, unknown>;
    const { icon, badge, appRows, broughtOver, signInDismissed } = given;
    const iconChosen = given.iconChosen === true;
    const badgeChosen = given.badgeChosen === true;
    // Stable, Dev and the Sandbox once came with the icon of Nightly, and Canary with
    // its sign too.
    const isOldIcon =
      !iconChosen &&
      icon === FIRST_ICON &&
      (edition === 'standard' ||
        edition === 'plain' ||
        edition === 'sandbox' ||
        (edition === 'canary' && badge === true && !badgeChosen));
    this.#saved = {
      ...readLook(saved),
      ...(signInDismissed === true && { signInDismissed: true as const }),
      // Explicit choices stay. A fresh app has the icon that it packs.
      icon: isIconId(icon) && !isOldIcon ? icon : packedIcon(edition),
      ...(iconChosen && { iconChosen }),
      // Each app once came with the sign, so without the mark it is no choice.
      badge: badge === true && badgeChosen,
      ...(badgeChosen && { badgeChosen }),
      appRows: isAppRows(appRows) ? appRows : USUAL_APP_ROWS,
      broughtOver: broughtOver === true,
    };
  }

  dismissSignIn(): void {
    this.#keep({ ...this.#saved, signInDismissed: true });
  }

  get look(): Saved {
    return this.#saved;
  }

  /** False if nothing is different. */
  change(
    change: Partial<
      Pick<
        Saved,
        | 'mode'
        | 'theme'
        | 'edit'
        | 'textSize'
        | 'cursor'
        | 'calm'
        | 'language'
        | 'icon'
        | 'badge'
        | 'appRows'
      >
    >
  ) {
    return this.#keep({
      ...this.#saved,
      ...change,
      ...(change.icon !== undefined && { iconChosen: true as const }),
      ...(change.badge !== undefined && { badgeChosen: true as const }),
    });
  }

  /** Changes a theme, brings back a removed one, or adds one. Null if full. */
  save(id: OwnId | null, recipe: Recipe): OwnId | null {
    const { own } = this.#saved;
    const wanted: OwnId = id ?? `own-${randomUUID()}`;
    const theme = { id: wanted, ...recipe };
    const isThere = own.some((mine) => mine.id === wanted);
    // Taking back a deletion finds room, also among those from Lumen.
    if (!isThere && own.length >= (id ? MOST_KEPT : MOST_OWN)) return null;
    this.#keep({
      ...this.#saved,
      own: isThere
        ? own.map((mine) => (mine.id === wanted ? theme : mine))
        : [...own, theme],
    });
    return wanted;
  }

  remove(id: OwnId): boolean {
    const { own, theme } = this.#saved;
    return this.#keep({
      ...this.#saved,
      own: own.filter((mine) => mine.id !== id),
      ...(theme === id && { theme: 'sorbet' as const, edit: null }),
    });
  }

  /** Lumen's looks go behind the person's own ones. What was chosen here stays. */
  bringOver({ own, textSize, calm }: FromLumen): boolean {
    const now = this.#saved;
    const added = own.filter(({ id }) => !now.own.some((o) => o.id === id));
    return this.#keep({
      ...now,
      own: [...now.own, ...added].slice(0, MOST_KEPT),
      textSize: now.textSize ?? textSize,
      calm: now.calm ?? calm,
      broughtOver: true,
    });
  }

  #keep(next: Saved): boolean {
    const text = JSON.stringify(next);
    if (text === JSON.stringify(this.#saved)) return false;
    this.#saved = next;
    try {
      // Written beside it first, so a crash cannot leave half a file.
      const beside = `${this.#path}.new`;
      writeFileSync(beside, text, { mode: 0o600 });
      renameSync(beside, this.#path);
    } catch {
      console.warn('[look] The choice could not be saved');
    }
    return true;
  }
}
