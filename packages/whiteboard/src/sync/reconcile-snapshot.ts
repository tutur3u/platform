import type { ExcalidrawElement, WhiteboardSnapshot } from '../types';
import { mergeElements } from './elements';

// Postgres jsonb can reorder object keys. Element order remains part of the scene.
export function sameScene(
  first: WhiteboardSnapshot,
  second: WhiteboardSnapshot
) {
  if (first === second) return true;
  const canonical = (scene: WhiteboardSnapshot) =>
    JSON.stringify(
      { elements: scene.elements ?? [], appState: scene.appState ?? {} },
      (_key, value) =>
        value && typeof value === 'object' && !Array.isArray(value)
          ? Object.fromEntries(
              Object.keys(value)
                .sort()
                .map((key) => [key, value[key]])
            )
          : value
    );
  return canonical(first) === canonical(second);
}

export function reconcileSnapshot(
  base: WhiteboardSnapshot | null,
  local: WhiteboardSnapshot,
  stored: WhiteboardSnapshot
): WhiteboardSnapshot {
  const observed = new Map(base?.elements?.map((el) => [el.id, el]));
  const localElements = local.elements ?? [];
  const storedElements = stored.elements ?? [];
  // Legacy snapshots omitted deleted elements. An unchanged copy of a base
  // element must not resurrect a deletion represented by its absence.
  const survivors = (
    elements: ExcalidrawElement[],
    other: ExcalidrawElement[]
  ) => {
    const present = new Set(other.map((el) => el.id));
    return elements.filter((el) => {
      const prior = observed.get(el.id);
      return (
        present.has(el.id) ||
        !prior ||
        el.isDeleted ||
        prior.version !== el.version ||
        prior.versionNonce !== el.versionNonce
      );
    });
  };
  const elements = mergeElements(
    survivors(localElements, storedElements),
    survivors(storedElements, localElements)
  );
  const appState = { ...stored.appState };
  for (const key of ['gridSize', 'viewBackgroundColor'] as const) {
    if (local.appState?.[key] !== base?.appState?.[key]) {
      Object.assign(appState, { [key]: local.appState?.[key] });
    }
  }
  return { elements, appState };
}
