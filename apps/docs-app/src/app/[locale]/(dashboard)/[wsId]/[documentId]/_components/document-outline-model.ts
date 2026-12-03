export type OutlineHeading = { level: number; text: string; pos: number };

type HeadingSource = {
  descendants(
    visit: (
      node: {
        type: { name: string };
        attrs: Record<string, unknown>;
        textContent: string;
      },
      pos: number
    ) => boolean | undefined
  ): void;
};

/** Levels 1–3 with text, in document order; deeper levels stay out of the rail. */
export function outlineHeadings(doc: HeadingSource): OutlineHeading[] {
  const headings: OutlineHeading[] = [];
  doc.descendants((node, pos) => {
    if (node.type.name !== 'heading') return true;
    const level = Number(node.attrs.level);
    const text = node.textContent.replace(/\s+/g, ' ').trim();
    if (text && level >= 1 && level <= 3) headings.push({ level, text, pos });
    return false;
  });
  return headings;
}

/** An outline helps once a doc has a few sections. */
export const OUTLINE_MIN_HEADINGS = 3;

/**
 * The heading whose section contains the reading line: the last heading at
 * or above it, else the first.
 */
export function activeHeadingIndex(tops: number[], readingLine: number) {
  let active = 0;
  tops.forEach((top, index) => {
    if (top <= readingLine) active = index;
  });
  return active;
}
