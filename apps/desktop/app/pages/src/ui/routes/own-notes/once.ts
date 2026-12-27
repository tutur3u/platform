/**
 * Runs one at a time. Whoever asks while it runs gets one more run afterwards, however many ask, so the last
 * answer is never older than the last question.
 */
export function onceAtATime(run: () => Promise<unknown>): () => Promise<void> {
  let going: Promise<void> | undefined;
  let again = false;
  const all = async () => {
    do {
      again = false;
      await run();
    } while (again);
  };
  return () => {
    again = true;
    going ??= all().finally(() => {
      going = undefined;
    });
    return going;
  };
}
