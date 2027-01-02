// Read as a whole, so that loading the menu asks nothing more of Electron.
import * as electron from 'electron';

const fits = new Set<() => void>();
const looks = new Set<() => void>();

const listen = (list: Set<() => void>, run: () => void) => {
  list.add(run);
  return () => void list.delete(run);
};
const tell = (list: Set<() => void>) => {
  for (const run of [...list]) run();
};

/** Runs when a page may have another zoom. It comes before `onTopRoom`. */
export const onZoom = (run: () => void) => listen(fits, run);
/** Runs when what a page is told about the top row may be out of date. */
export const onTopRoom = (run: () => void) => listen(looks, run);
export const topRoomChanged = (): void => tell(looks);

export function zoomChanged(): void {
  tell(fits);
  tell(looks);
}

/** The zoom steps of the View menu, as Electron's own roles take them. */
export function zoomBy(step: -0.5 | 0 | 0.5): void {
  const page = electron.webContents?.getFocusedWebContents();
  if (!page) return;
  page.zoomLevel = step ? page.zoomLevel + step : 0;
  zoomChanged();
}
