import { earlierLayout } from '../habits/table.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { Keychain } from '../this-mac/keys.ts';
import { type LayoutScope, layoutTable } from './layout.ts';

/** The layout of the Home that is open, while its person is still signed in. */
export const openLayout = (
  folder: string,
  keys: Keychain,
  account: { person(): string | null | undefined },
  open: () => LayoutScope | null | undefined
): OwnTable =>
  layoutTable(
    folder,
    keys,
    () => {
      const scope = open();
      return scope && scope.person === account.person() ? scope : null;
    },
    (person) => earlierLayout(folder, keys, person)
  );
