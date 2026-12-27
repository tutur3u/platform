/**
 * A reply can update the saved baseline of its original editor, but it may
 * only replace or close the version it started with. Read both values again
 * after each await, including when the next panel represents the same item.
 */
export function watchDraft<Panel, Version>(
  panel: () => Panel,
  version: () => Version
) {
  const owner = panel();
  const sent = version();
  return () => owner === panel() && Object.is(sent, version());
}
