/** The shortest time of three, so that a pause of the computer does not look like slow work. Gives the last result too. */
export async function quickest<Result>(work: () => Result | Promise<Result>) {
  let ms = Number.POSITIVE_INFINITY;
  let result!: Awaited<Result>;
  for (let time = 0; time < 3; time += 1) {
    const began = performance.now();
    result = await work();
    ms = Math.min(ms, performance.now() - began);
  }
  return { ms, result };
}
