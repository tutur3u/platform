export const REQUESTS_PER_CHECK = 60;
const HOUR = 3_600_000;

/** The day in Vietnam as the first six digits of a build number. */
export const vietnamDay = (time) =>
  new Date(time + 7 * HOUR).toISOString().slice(2, 10).replaceAll('-', '');

export function budgetedRead(read) {
  let used = 0;
  return {
    read(path) {
      if (used === REQUESTS_PER_CHECK)
        throw new Error('Nightly request budget exhausted');
      used++;
      return read(path);
    },
    get used() {
      return used;
    },
  };
}
