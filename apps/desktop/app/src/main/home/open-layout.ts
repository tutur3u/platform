import { earlierLayout } from '../habits/table.ts';
import type { Keychain } from '../this-mac/keys.ts';
import { type LayoutScope, layoutTable } from './layout.ts';

/** The cards of the Home that is open. In an account, only while its person is signed in. */
export const openLayout = (
  folder: string,
  mac: { readonly layoutKeys: Keychain },
  account: { person(): string | null | undefined },
  scope: () => LayoutScope | null | undefined
) =>
  layoutTable(
    folder,
    mac.layoutKeys,
    () => {
      const here = scope();
      const isRight = here?.isHere || here?.person === account.person();
      return here && isRight ? here : null;
    },
    (id) => earlierLayout(folder, mac.layoutKeys, id)
  );
