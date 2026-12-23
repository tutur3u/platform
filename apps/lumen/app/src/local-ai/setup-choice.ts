import type { Store } from '../db/store';
import { setSettings, timesSaved } from '../settings';
import type { ModelPurpose } from './catalog';

const keys = (purpose: ModelPurpose) => {
  const prefix = purpose === 'embeddings' ? purpose : `default.${purpose}`;
  return [`${prefix}.provider`, `${prefix}.model`] as const;
};

/**
 * Saves the model a setup was started for, unless the person chose something else while it ran.
 * A setup can take minutes, and the newest choice is the one that counts, None included.
 */
export class SetupChoices {
  private count = 0;
  /** The last model a setup saved for each job: which setup, when, and what the setting became. */
  private readonly saved = new Map<ModelPurpose, { turn: number; at: number; choice: string }>();

  constructor(private readonly store: Store) {}

  /** What the setting is, and which saving of it that is: None saved again counts as a new choice. */
  private choice(purpose: ModelPurpose) {
    return JSON.stringify(keys(purpose).map((key) => [this.store.getSetting(key), timesSaved(this.store, key)]));
  }

  /** Call when the setup starts. The returned function saves, and says whether anything was saved. */
  begin(purposes: readonly ModelPurpose[]) {
    const turn = ++this.count;
    const before = new Map(purposes.map((purpose) => [purpose, this.choice(purpose)]));
    const open = (purpose: ModelPurpose) => {
      const now = this.choice(purpose);
      if (now === before.get(purpose)) return true;
      // Two engines can set up a model at once. The one asked for last wins, whichever is ready first.
      const other = this.saved.get(purpose);
      return other !== undefined && other.at > turn && other.turn < turn && other.choice === now;
    };
    return (provider: string, model: string) => this.store.db.transaction(() => {
      const free = purposes.filter(open);
      for (const purpose of free) {
        const [providerKey, modelKey] = keys(purpose);
        setSettings(this.store, { [providerKey]: provider, [modelKey]: model });
        this.saved.set(purpose, { turn, at: ++this.count, choice: this.choice(purpose) });
      }
      return free.length > 0;
    })();
  }
}
