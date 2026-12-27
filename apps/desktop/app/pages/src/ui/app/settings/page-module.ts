import type { SettingsPlace } from './list';

type Load = NonNullable<SettingsPlace['page']>;
const modules = new WeakMap<Load, ReturnType<Load>>();

/** Only code is shared. React must see the same promise on every render. */
export function pageModule(load: Load) {
  let pending = modules.get(load);
  if (!pending) {
    pending = load();
    modules.set(load, pending);
  }
  return pending;
}

/** Start every import before React can suspend on the first page. Errors
 * stay on the original promise for that page's own error boundary. */
export function preparePages(places: readonly SettingsPlace[]) {
  return Promise.allSettled(
    places.flatMap(({ page }) => (page ? [pageModule(page)] : []))
  );
}
