/**
 * One reading at a time. Who asks while one is under way gets another one right after it, because the first may have
 * missed the change. However often somebody asks meanwhile, it stays one.
 */
export function oneAtATime(read: () => Promise<unknown>) {
  let running: Promise<void> | undefined;
  let again = false;
  async function run() {
    do {
      again = false;
      // What failed is shown by the page itself.
      await read().catch(() => {});
    } while (again);
    // In the same step as the last look at `again`, so that nobody is missed in between.
    running = undefined;
  }
  return () => {
    again = true;
    running ??= run();
    return running;
  };
}
