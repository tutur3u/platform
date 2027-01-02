// What the round button in the sidebar shows of a new version. Null: nothing to do.
export type UpdateBadge = {
  look: 'busy' | 'ready' | 'failed' | 'available';
  /** From 0 to 100. Null: nobody knows how far it is. */
  share: number | null;
  /** In whole words, for the tooltip and VoiceOver. */
  label: string;
};
/** Where the button stands in the window, in its points. */
export type Anchor = { x: number; y: number; width: number; height: number };

let badge: UpdateBadge | null = null;
let pressed: (at: Anchor) => void = () => {};
const listeners = new Set<() => void>();

export const updateBadge = (): UpdateBadge | null => badge;
export const pressBadge = (at: Anchor): void => pressed(at);
export function onPressBadge(run: (at: Anchor) => void): void {
  pressed = run;
}
export function tellBadge(next: UpdateBadge | null): void {
  if (JSON.stringify(next) === JSON.stringify(badge)) return;
  badge = next;
  for (const run of listeners) run();
}
export function onBadge(run: () => void): () => void {
  listeners.add(run);
  return () => void listeners.delete(run);
}
