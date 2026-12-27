export interface DiagramImage {
  source: string;
  theme: string;
  uri?: string;
  alt?: string;
}

/** Finished drawings, so a reply that is stored or opened again shows its diagram at once. */
const drawn = new Map<string, DiagramImage>();
const KEPT = 30;
let round = 0;

export const drawnDiagram = (theme: string, source: string) => drawn.get(theme + source);

/** Call it before drawing. What it returns keeps the finished image, unless everything was forgotten in the meantime. */
export function diagramKeeper() {
  const began = round;
  return (image: DiagramImage) => {
    if (began !== round) return;
    if (drawn.size >= KEPT) drawn.delete(drawn.keys().next().value!);
    drawn.set(image.theme + image.source, image);
  };
}

export function forgetDiagrams() {
  round += 1;
  drawn.clear();
}
