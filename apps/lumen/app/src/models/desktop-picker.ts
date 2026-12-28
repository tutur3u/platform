import type { CatalogSnapshot } from '../model-catalog/types';
import { parseGateway } from '../model-catalog/gateway';
import snapshot from './desktop-list.json';

/**
 * The cloud models the desktop app offers before a list was ever loaded. Only the desktop service imports this file.
 * It has names and no prices, and must never reach ModelCatalog: costs, limits, the web and pictures go by that one.
 */
export const desktopPicker: CatalogSnapshot = { updatedAt: snapshot.updatedAt, models: parseGateway(snapshot) };
