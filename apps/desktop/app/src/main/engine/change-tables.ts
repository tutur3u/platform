import type { Language } from '../../page/dates.ts';
import type { OwnPages } from '../pages/own-pages.ts';
import type { OwnTable } from '../pages/own-calls.ts';
import type { SettingsPages } from '../pages/settings-pages.ts';
import { createProjectsTable } from '../projects/table.ts';
import { createRecordChanges } from '../records/changes.ts';
import { createRememberedChanges } from '../remembered/changes.ts';
import { passive } from '../settings/engine.ts';
import type { Question } from './changes.ts';
import type { EngineHost } from './host.ts';

/** Everything that changes records, memories and projects of the engine. */
export function changeTables(from: {
  library: EngineHost;
  /** Like a read, a change may start Lumen only while its page is in front. */
  start: EngineHost['start'];
  ask(question: Question): Promise<number>;
  language(): Language;
  pages(): OwnPages | null | undefined;
  settings(): SettingsPages | null | undefined;
}): OwnTable[] {
  const { library, start, ask, language } = from;
  const changing = { ...library, start, ask, language };
  return [
    createRecordChanges(changing),
    createRememberedChanges(changing),
    createProjectsTable({
      ...passive(library),
      ...{ ask, language },
      save: async () => (await from.pages()?.save()) ?? true,
      moved() {
        from.pages()?.otherProject();
        from.settings()?.otherProject();
      },
    }),
  ];
}
