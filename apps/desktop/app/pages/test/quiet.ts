type Page = { documentElement: { outerHTML: string } };

const turn = () => new Promise((resolve) => setTimeout(resolve, 0));
/** An answer, the query that holds it and React each take a few turns. */
const STILL = 20;
const LONGEST = 10_000;

/**
 * Waits until the page no longer changes. It counts turns of the program and
 * not milliseconds: on a busy computer a fixed time is over before the page has
 * drawn what it got.
 */
export async function quiet(page: Page): Promise<void> {
  const end = Date.now() + LONGEST;
  let shown = page.documentElement.outerHTML;
  for (let still = 0; still < STILL; still++) {
    if (Date.now() > end) throw new Error('The page never stands still');
    await turn();
    const now = page.documentElement.outerHTML;
    if (now !== shown) still = 0;
    shown = now;
  }
}
