/** Answers owed to pages that will be in front soon. */
export class Turns<Page> {
  readonly #owed = new Map<Page, ((inFront: boolean) => void)[]>();

  wait(page: Page): Promise<boolean> {
    return new Promise((resolve) => {
      this.#owed.set(page, [...(this.#owed.get(page) ?? []), resolve]);
    });
  }

  answer(page: Page, inFront: boolean): void {
    for (const answer of this.#owed.get(page) ?? []) answer(inFront);
    this.#owed.delete(page);
  }
}
