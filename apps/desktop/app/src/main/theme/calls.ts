import { type AppRows, isAppRows } from '../../shared/apps/rows.ts';
import type {
  LookCall,
  LookCalls,
  LookState,
} from '../../shared/theme/calls.ts';
import { ICON_IDS, USUAL_ICON } from '../../shared/theme/icons.ts';
import {
  type Edit,
  FILE_BYTES,
  isOwnId,
  CURSORS,
  LANGUAGE_CHOICES,
  MODES,
  type OwnId,
  type Recipe,
  readEdit,
  readRecipe,
  readThemeFile,
  TEXT_SIZES,
  type ThemeId,
  themeFile,
} from '../../shared/theme/look.ts';
import { isReadyId } from '../../shared/theme/ready.ts';
import { type Check, exactly, oneOf, Refused, yesNo } from '../pages/check.ts';
import type { AppIcon } from './app-icon.ts';
import type { LookFile } from './look-file.ts';

/** Asks the person for a file. The page never sees where it is. */
export type LookFiles = {
  /** Null if none was chosen. At most this many bytes are read. */
  open(most: number): Promise<string | 'no-theme' | null>;
  /** False if no place was chosen. Throws if it could not be written. */
  save(name: string, text: string): Promise<boolean>;
};

const ownId: Check<OwnId> = (value) => {
  if (!isOwnId(value)) throw new Refused();
  return value;
};
const recipe: Check<Recipe> = (value) => {
  const read = readRecipe(value);
  if (!read) throw new Refused();
  return read;
};
const edit: Check<Edit | null> = (value) => {
  const read = readEdit(value);
  if (!read && value !== null) throw new Refused();
  return read;
};
const theme: Check<ThemeId> = (value) =>
  isReadyId(value) ? value : ownId(value);
const appRows: Check<AppRows> = (value) => {
  if (!isAppRows(value)) throw new Refused();
  return value;
};
const nothing = exactly({});

const FIELDS: Record<LookCall, Check<Record<string, unknown>>> = {
  state: nothing,
  icons: exactly({ badge: yesNo }),
  mode: exactly({ mode: oneOf(...MODES) }),
  theme: exactly({ theme }),
  edit: exactly({ edit }),
  textSize: exactly({ textSize: oneOf(...TEXT_SIZES) }),
  cursor: exactly({ cursor: oneOf(...CURSORS) }),
  calm: exactly({ calm: yesNo }),
  language: exactly({ language: oneOf(...LANGUAGE_CHOICES) }),
  icon: exactly({ icon: oneOf(...ICON_IDS) }),
  badge: exactly({ badge: yesNo }),
  appRows: exactly({ appRows }),
  save: exactly({
    id: (value) => (value === null ? null : ownId(value)),
    recipe,
  }),
  remove: exactly({ id: ownId }),
  import: nothing,
  export: exactly({ id: ownId }),
};
export const isLookCall = (name: unknown): name is LookCall =>
  typeof name === 'string' && Object.hasOwn(FIELDS, name);

/** Each change writes a small file. A key held down stays below this. */
const CHANGES_A_SECOND = 40;

/** Answers the calls of the Appearance page. Everything it sends is checked here. */
export function createLookCalls(options: {
  file: LookFile;
  icon: AppIcon | null;
  files: LookFiles;
  /** The language in effect, chosen or not. */
  languageNow(): 'en' | 'vi';
  /** The look is another one now. */
  changed(): void;
}) {
  const { file, icon, files, changed } = options;
  let changes = 0;
  let since = 0;
  const count = () => {
    const now = Date.now();
    if (Math.abs(now - since) >= 1_000) {
      since = now;
      changes = 0;
    }
    changes += 1;
    if (changes > CHANGES_A_SECOND) throw new Refused();
  };
  const change = (run: () => boolean): null => {
    count();
    if (run()) changed();
    return null;
  };
  /** Only one window of the system at a time. */
  let asking = false;
  const ask = async <Value>(run: () => Promise<Value>): Promise<Value> => {
    if (asking) throw new Refused();
    asking = true;
    try {
      return await run();
    } finally {
      asking = false;
    }
  };
  const mine = (id: OwnId) => {
    const found = file.look.own.find((own) => own.id === id);
    if (!found) throw new Refused();
    return found;
  };

  const answers: {
    [Name in LookCall]: (
      given: LookCalls[Name]['given']
    ) => LookCalls[Name]['answer'] | Promise<LookCalls[Name]['answer']>;
  } = {
    state: (): LookState => {
      const { iconChosen: _, badgeChosen: __, ...look } = file.look;
      return {
        ...look,
        languageNow: options.languageNow(),
        icon: icon ? look.icon : null,
        packedIcon: icon?.packed ?? USUAL_ICON,
        badge: icon?.canHideBadge ? look.badge : null,
      };
    },
    icons: ({ badge }) => icon?.pictures(badge) ?? [],
    mode: ({ mode }) => change(() => file.change({ mode })),
    theme: ({ theme: id }) =>
      change(() => {
        if (isOwnId(id)) mine(id);
        return file.change({ theme: id, edit: null });
      }),
    edit: ({ edit: next }) => change(() => file.change({ edit: next })),
    textSize: ({ textSize }) => change(() => file.change({ textSize })),
    cursor: ({ cursor }) => change(() => file.change({ cursor })),
    calm: ({ calm }) => change(() => file.change({ calm })),
    language: ({ language }) => change(() => file.change({ language })),
    icon: ({ icon: id }) => {
      if (!icon) throw new Refused();
      return change(() => file.change({ icon: id }));
    },
    badge: ({ badge }) => {
      if (!icon?.canHideBadge) throw new Refused();
      return change(() => file.change({ badge }));
    },
    appRows: ({ appRows: rows }) =>
      change(() => file.change({ appRows: rows })),
    save: ({ id, recipe: next }) => {
      count();
      const saved = file.save(id, next);
      if (!saved) throw new Refused();
      changed();
      return saved;
    },
    remove: ({ id }) => change(() => file.remove(id)),
    import: () =>
      ask(async () => {
        const text = await files.open(FILE_BYTES);
        if (text === null) return null;
        return (text !== 'no-theme' && readThemeFile(text)) || false;
      }),
    export: ({ id }) => {
      const own = mine(id);
      return ask(() => files.save(own.name, themeFile(own)));
    },
  };

  return async (name: unknown, value: unknown): Promise<unknown> => {
    if (!isLookCall(name)) throw new Refused();
    const given = FIELDS[name](value);
    return (answers[name] as (given: unknown) => unknown)(given);
  };
}
