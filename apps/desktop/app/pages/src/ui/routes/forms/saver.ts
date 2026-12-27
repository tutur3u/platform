/**
 * Keeps one form saved. What is typed while a save runs gets a save of its
 * own, and a failure stops further tries until somebody asks for one.
 */
export class Saver<Value> {
  #saved: Value;
  #running: Promise<void> | undefined;
  failure: unknown;
  constructor(
    public value: Value,
    private readonly write: (value: Value) => Promise<unknown>,
    private readonly changed: () => void
  ) {
    this.#saved = value;
  }

  get isDirty() {
    return this.value !== this.#saved;
  }
  get isBusy() {
    return this.#running !== undefined;
  }
  /** Resolves when the save that runs now has ended, one way or the other. */
  async settled(): Promise<void> {
    await this.#running;
  }
  edit(value: Value) {
    this.value = value;
    this.failure = undefined;
    this.changed();
  }

  /** Saves all that waits. False when something could not be saved. */
  async flush(again = false): Promise<boolean> {
    if (again) this.failure = undefined;
    while (this.isDirty || this.#running) {
      if (this.#running) {
        await this.#running;
        continue;
      }
      if (this.failure !== undefined) return false;
      const { value } = this;
      this.#running = this.write(value)
        .then(
          () => {
            this.#saved = value;
          },
          (error) => {
            if (this.value === value)
              this.failure = error ?? new Error('failed');
          }
        )
        .finally(() => {
          this.#running = undefined;
          this.changed();
        });
      this.changed();
    }
    return true;
  }
}
