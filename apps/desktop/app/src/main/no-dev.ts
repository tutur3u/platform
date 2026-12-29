// Every app but Tuturuuu (Dev) takes the planner's rules as they are, and its
// archive leaves the folder `dev` out.
import type { plannerRules as devRules } from './dev/planner.ts';
import { habitsTable } from './habits/table.ts';
import { Places } from './this-mac/places.ts';

export const plannerRules: typeof devRules = ({ refused, keychain }) => ({
  refused: () => refused(),
  keychain,
  places: (root, layout) => new Places(root, layout),
  habits: (folder, account, homeOn) =>
    habitsTable(folder, keychain, account, homeOn),
  guard: (table) => table,
  introduce() {},
});
