/** Quarter hours of a day and places side by side, as the drawings name them. */
export function gridStyles(): string {
  const rows = Array.from(
    { length: 96 },
    (_, at) =>
      `[data-from='${at + 1}']{grid-row-start:${at + 1}}[data-span='${at + 1}']{grid-row-end:span ${at + 1}}`
  );
  const lanes = [1, 2, 3, 4, 6, 12].flatMap((of) =>
    Array.from(
      { length: of },
      (_, at) =>
        `.event[data-lane='${at + 1}/${of}']{grid-column:${(at * 12) / of + 1}/span ${12 / of}}`
    )
  );
  return [...rows, ...lanes].join('\n');
}
