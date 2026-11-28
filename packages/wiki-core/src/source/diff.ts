/** Line diff for page history (LCS; bounded so huge pages stay cheap). */

export type WikiDiffLine =
  | { kind: 'same'; text: string; before: number; after: number }
  | { kind: 'added'; text: string; after: number }
  | { kind: 'removed'; text: string; before: number };

const MAX_CELLS = 4_000_000;

export function diffWikiLines(before: string, after: string): WikiDiffLine[] {
  const a = before.split('\n');
  const b = after.split('\n');
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start])
    start += 1;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA -= 1;
    endB -= 1;
  }
  const midA = a.slice(start, endA);
  const midB = b.slice(start, endB);
  const out: WikiDiffLine[] = [];
  for (let i = 0; i < start; i += 1)
    out.push({ kind: 'same', text: a[i] ?? '', before: i + 1, after: i + 1 });

  if (midA.length * midB.length > MAX_CELLS) {
    midA.forEach((text, i) =>
      out.push({ kind: 'removed', text, before: start + i + 1 })
    );
    midB.forEach((text, i) =>
      out.push({ kind: 'added', text, after: start + i + 1 })
    );
  } else {
    const n = midA.length;
    const m = midB.length;
    const table = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
    for (let i = n - 1; i >= 0; i -= 1)
      for (let j = m - 1; j >= 0; j -= 1)
        table[i]![j] =
          midA[i] === midB[j]
            ? table[i + 1]![j + 1]! + 1
            : Math.max(table[i + 1]![j]!, table[i]![j + 1]!);
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && midA[i] === midB[j]) {
        out.push({
          kind: 'same',
          text: midA[i]!,
          before: start + i + 1,
          after: start + j + 1,
        });
        i += 1;
        j += 1;
      } else if (j < m && (i >= n || table[i]![j + 1]! >= table[i + 1]![j]!)) {
        out.push({ kind: 'added', text: midB[j]!, after: start + j + 1 });
        j += 1;
      } else {
        out.push({ kind: 'removed', text: midA[i]!, before: start + i + 1 });
        i += 1;
      }
    }
  }
  for (let k = 0; k < a.length - endA; k += 1)
    out.push({
      kind: 'same',
      text: a[endA + k] ?? '',
      before: endA + k + 1,
      after: endB + k + 1,
    });
  return out;
}

export function summarizeWikiDiff(lines: readonly WikiDiffLine[]) {
  let added = 0;
  let removed = 0;
  for (const line of lines) {
    if (line.kind === 'added') added += 1;
    else if (line.kind === 'removed') removed += 1;
  }
  return { added, removed };
}
