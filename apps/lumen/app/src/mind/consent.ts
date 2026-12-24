import { readSetting, type Store } from '../db/store';
import { LumenError } from '../errors';
import { addressOf } from '../models/saved';
import type { FinderModel } from '../review/types';
import { ENDED, readersIn, TOLD } from '../shared/settings';

/** The yes to questions, which stands by itself and in each project: it was never part of the one for reading. */
const TOLD_QUESTIONS = 'mind.told.questions';

type Reader = Pick<FinderModel, 'provider' | 'place'>;
type Named = Omit<FinderModel, 'label'>;

export const nameOf = ({ provider, model, place, address }: Named) => JSON.stringify([provider, model, place, address]);

/** Which models the person lets read records in the background, and which of them this project's page has named. */
export class Consent {
  /** `readers` are the models that would read now, none while background AI is off. `asked` is the one that answers questions. */
  constructor(private readonly store: Store, private readonly readers: () => FinderModel[], private readonly asked: () => FinderModel | null) {}

  /**
   * From before there was a default: what already read here goes on as it did. Only the project whose choices became the
   * default says yes for the others with that.
   */
  begin() {
    if (this.store.getSetting(TOLD) !== null) return;
    const { db, shared } = this.store;
    if (readSetting(db, 'mind.ai') !== 'true' || !readSetting(db, 'default.ask.provider')) this.store.setSetting(TOLD, '[]');
    else if (shared && !shared.source) this.name();
    else this.agree();
  }

  private told(key = TOLD) { return readersIn(this.store.getSetting(key)); }
  /** How a yes is kept: for the provider and the place it was given for, and for a server of the person's own only at the address it had then. Another model of the same one needs no new yes. */
  private readerOf({ provider, place }: Reader) { return JSON.stringify([provider, place, addressOf(this.store, provider)]); }
  /** The yes that counts here: the one kept with the default, where the project uses that, or the project's own. */
  private agreed() { return this.store.shared?.followsReaders ? this.store.shared.agreed : this.told(); }
  private away() { return new Set(this.readers().filter(({ place }) => place !== 'device').map((model) => this.readerOf(model))); }

  /** The models the page has yet to name. Mostly one model does both kinds of work, and then it is named once. */
  first() { return this.readers().filter((model, at, all) => !this.mayRead(model) && all.findIndex((other) => nameOf(other) === nameOf(model)) === at); }
  /** Whether the person agreed to this provider and place, and this project's page named it. One on this computer needs neither. */
  mayRead(model: Reader) { return model.place === 'device' || (this.told().has(this.readerOf(model)) && !this.needsYes(model)); }
  /** The yes to the default is enough for a project in which nothing has read so far. One that had another provider, place or address asks for itself. */
  needsYes(model: Reader) {
    if (model.place === 'device') return false;
    const [reader, told] = [this.readerOf(model), this.told()];
    return !this.agreed().has(reader) || (told.size > 0 && !told.has(reader));
  }

  /** The person says yes to the models that read now, and from then on to no earlier one: going back to it asks again. */
  agree() {
    const { shared } = this.store;
    if (shared?.followsReaders) shared.agreed = this.away();
    this.name();
  }
  /** The page named the models that read now. Without any, a yes from before is over, and that is kept. */
  name() {
    const readers = this.readers().map((model) => this.readerOf(model));
    this.store.setSetting(TOLD, readers.length || !this.told().size ? JSON.stringify([...new Set(readers)]) : ENDED);
  }
  /** One on this computer reads without a line. It is kept all the same, so that another place chosen later asks first. */
  reads(model: FinderModel) {
    const told = this.told();
    if (model.place === 'device' && !told.has(this.readerOf(model)) && !this.first().length) this.store.setSetting(TOLD, JSON.stringify([...told, this.readerOf(model)]));
  }
  /** Background AI is off, also when that was chosen in another project: a yes given for this project alone ends with it. */
  off() { if (!this.store.shared?.followsReaders) this.name(); }

  /**
   * The page showed the line with these models. Seen for a while, it is enough where the person agreed to the provider
   * with the default. Anything else waits for `yes`, a press of the person.
   */
  tell(models: Named[], yes: boolean) {
    const shown = models.map(nameOf);
    if (this.first().some((model) => !shown.includes(nameOf(model)) || (!yes && this.needsYes(model)))) throw new LumenError('suggest_model_changed', 409);
    if (yes) this.agree();
    else this.name();
  }

  /** Kept also for a model on this computer, so that another one which is chosen later does not count as agreed to. */
  agreeToQuestions() {
    const model = this.readers().length ? this.asked() : null;
    if (model && !this.needsYes(model)) this.store.setSetting(TOLD_QUESTIONS, JSON.stringify([this.readerOf(model)]));
  }
  noQuestions() { if (this.store.getSetting(TOLD_QUESTIONS) !== null) this.store.setSetting(TOLD_QUESTIONS, null); }

  get questions() {
    if (this.store.getSetting(TOLD_QUESTIONS) === null) return false;
    const model = this.asked();
    return model !== null && this.told(TOLD_QUESTIONS).has(this.readerOf(model));
  }

  /** Whether a model may word questions, where background work is on: that needs the yes to reading and the one to questions. */
  mayWord(model: Reader) { return this.mayRead(model) && this.told(TOLD_QUESTIONS).has(this.readerOf(model)); }
}
