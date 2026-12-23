import { type Computer, findOtherData } from '../data/other-data';
import type { Store } from '../db/store';
import { hasData } from '../guide/start';
import type { Route } from './router';

/** Tells a Lumen without data of its own where another one on this computer keeps its data. */
export function otherDataRoutes(home: string, store: Store, computer?: Computer): Route[] {
  return [{
    method: 'GET', path: '/api/other-data',
    handle: () => (hasData(store, true) ? [] : findOtherData(home, computer)),
  }];
}
