import {
  type Added,
  addTask,
  changeTask,
  type NewFields,
  type Place,
  type TaskFields,
} from './calls';

/** What a person has written for a new task. */
export interface Draft {
  name: string;
  /** Null: nobody chose one. */
  list: string | null;
  /** The list that it would have gone to when it was begun. */
  begun: string | null;
  priority: TaskFields['priority'];
  /** YYYY-MM-DD, or empty. */
  due: string;
  /** The ID of the task that it will be a part of. */
  parent: string | null;
}
export const BLANK: Draft = {
  ...{ name: '', list: null, begun: null },
  ...{ priority: null, due: '', parent: null },
};

type Calls = {
  add: typeof addTask;
  change: typeof changeTask;
};
/**
 * Adds one task, however often it takes. It keeps its ID until the app has
 * said that the task is there, so a try after a lost answer adds no second one.
 */
export class Adder {
  #id: string = crypto.randomUUID();
  constructor(
    private readonly calls: Calls = { add: addTask, change: changeTask }
  ) {}

  /** What is added from here on is another task. */
  renew(): void {
    this.#id = crypto.randomUUID();
  }

  async add(
    place: Place,
    fields: NewFields,
    parent: string | null = null
  ): Promise<Added> {
    const id = this.#id;
    const kept = await this.calls.add(place, id, fields, parent);
    // An earlier try had arrived with other words. These are the ones that count.
    const names = Object.keys(fields) as (keyof NewFields)[];
    const other = names.filter(
      // Nobody named a list, so the one that the app chose is right.
      (name) =>
        kept[name] !== fields[name] &&
        !(name === 'list' && fields.list === null)
    );
    if (other.length > 0)
      await this.calls.change(
        place,
        id,
        Object.fromEntries(other.map((name) => [name, fields[name]]))
      );
    this.renew();
    return kept;
  }
}
