import type { AppRows } from '../apps/rows.ts';
import type { IconId } from './icons.ts';
import type {
  Edit,
  LanguageChoice,
  Look,
  Mode,
  OwnId,
  Recipe,
  TextSize,
  ThemeId,
} from './look.ts';

/** What the Appearance page shows. */
export type LookState = Look & {
  /** The language in effect, chosen or not. */
  languageNow: 'en' | 'vi';
  /** Null where the app cannot change its icon. */
  icon: IconId | null;
  /** The icon of the closed app, which is also the one that it comes with. */
  packedIcon: IconId;
  /** Whether the icon has the sign of the app's channel. Null where it cannot be hidden. */
  badge: boolean | null;
  /** How many rows of apps the sidebar shows. */
  appRows: AppRows;
};
/** A small picture of each icon, as an address that holds the picture itself. */
export type IconPictures = readonly { id: IconId; picture: string }[];

/** What a page may ask for. Only names from a list, colours and one name. */
export type LookCalls = {
  state: { given: Record<never, never>; answer: LookState };
  icons: { given: { badge: boolean }; answer: IconPictures };
  mode: { given: { mode: Mode }; answer: null };
  /** Another theme starts without the changes to the one before. */
  theme: { given: { theme: ThemeId }; answer: null };
  /** Changes the chosen theme without saving one. Null takes the changes back. */
  edit: { given: { edit: Edit | null }; answer: null };
  textSize: { given: { textSize: TextSize }; answer: null };
  cursor: { given: { cursor: Look['cursor'] }; answer: null };
  calm: { given: { calm: boolean }; answer: null };
  language: { given: { language: LanguageChoice }; answer: null };
  icon: { given: { icon: IconId }; answer: null };
  badge: { given: { badge: boolean }; answer: null };
  appRows: { given: { appRows: AppRows }; answer: null };
  /** Null as id makes a new one. The answer is its id. */
  save: { given: { id: OwnId | null; recipe: Recipe }; answer: OwnId };
  remove: { given: { id: OwnId }; answer: null };
  /** Asks for a file. Null if none was chosen, `false` if it is no theme. */
  import: { given: Record<never, never>; answer: Recipe | false | null };
  /** Asks where to. False if it was not written. */
  export: { given: { id: OwnId }; answer: boolean };
};
export type LookCall = keyof LookCalls;

/** These open a window of the system: one each, right after a real click or key. */
export const LOOK_AFTER_A_CLICK: readonly LookCall[] = ['import', 'export'];
