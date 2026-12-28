import { CURATED_LOCAL_MODELS, isLeftOut } from '../../local-ai/catalog';
import type { Machine } from '../../local-ai/machine';
import { findPick, type ModelPick } from '../../local-ai/recommendations';
import type { RuntimeId } from '../../local-ai/runtime-artifacts';
import { modelIdentity } from '../../local-ai/tested-model';
import type { SettingValues } from '../settings-api';
import type { InstalledModel } from './local-model-list';

/** One model on this computer, however many apps have it. */
export interface HereModel {
  key: string;
  title: string;
  /** The one that is used: the one at work now, then one in memory, then the build Lumen tested. */
  main: InstalledModel;
  copies: readonly InstalledModel[];
}

/** A model that can be downloaded, with the app it would come through. */
export interface OfferedModel {
  key: string;
  title: string;
  kind: 'chat' | 'embedding';
  runtime: RuntimeId;
  id: string;
  sizeBytes: number;
  pick?: ModelPick;
}

const plain = (id: string) => modelIdentity(id).replace(/[^a-z0-9]/g, '');
const NAMES = new Map(CURATED_LOCAL_MODELS.map((item) => [plain(item.id), item.name]));
/** The same for every build and app of one model. */
const keyOf = (id: string) => NAMES.get(plain(id)) ?? plain(id);

const standing = (model: InstalledModel) =>
  Number(model.roles.length > 0) * 8 + Number(Boolean(model.loaded)) * 4 + Number(model.tested?.sameVersion === true) * 2 + Number(model.provider.id === 'lmstudio');

export function modelsHere(models: readonly InstalledModel[]): HereModel[] {
  const found = new Map<string, InstalledModel[]>();
  for (const model of models) if (model.here) found.set(keyOf(model.id), [...found.get(keyOf(model.id)) ?? [], model]);
  return [...found].map(([key, copies]) => {
    const [main] = copies.sort((a, b) => standing(b) - standing(a));
    return { key, title: NAMES.get(plain(main!.id)) ?? main!.title, main: main!, copies };
  }).sort((a, b) => Number(b.main.roles.length > 0) - Number(a.main.roles.length > 0) || a.title.localeCompare(b.title, undefined, { numeric: true }));
}

/** Apple's own chips run LM Studio's builds best. `ready` are the apps that run now. With none, the list still shows what there is. */
export function appOrder(machine: Pick<Machine, 'platform' | 'arch'>, ready: readonly RuntimeId[]): RuntimeId[] {
  const order: RuntimeId[] = machine.platform === 'darwin' && machine.arch === 'arm64' ? ['lmstudio', 'ollama'] : ['ollama', 'lmstudio'];
  return ready.length ? order.filter((id) => ready.includes(id)) : order.slice(0, 1);
}

/** Each model once, through the first app that has it, without those that are here. */
export function modelsToGet(apps: readonly RuntimeId[], here: readonly HereModel[]): OfferedModel[] {
  const known = new Set(here.map((item) => item.key)), offers: OfferedModel[] = [];
  for (const runtime of apps) for (const item of CURATED_LOCAL_MODELS) {
    const key = keyOf(item.id);
    if (item.runtime !== runtime || known.has(key)) continue;
    known.add(key);
    offers.push({ key, title: item.name, kind: item.tier === 'embeddings' ? 'embedding' : 'chat', runtime, id: item.id, sizeBytes: item.sizeBytes, pick: findPick(runtime, item.id) });
  }
  return offers;
}

/** Those to show under each heading: tested ones, those nobody tested, and those too large for this computer. */
export function offerGroups(offers: readonly OfferedModel[], tooLarge: (item: OfferedModel) => boolean) {
  const fitting = offers.filter((item) => !tooLarge(item)), known = (item: OfferedModel) => item.kind === 'embedding' || item.pick?.test !== undefined;
  return { tested: fitting.filter(known), untested: fitting.filter((item) => !known(item)), large: offers.filter(tooLarge) };
}

/** Before a model writes or answers for Lumen, a download also puts it to work. None on purpose is a choice too, one that Lumen refuses is not. */
export const firstModel = (values?: SettingValues) => values !== undefined && !values['default.ask.provider']
  && (!values['default.generate.provider'] || isLeftOut(values['default.generate.model']));

/** Every word of the search is in the name or the id. */
export const matches = (query: string, ...texts: string[]) => {
  const text = texts.join(' ').toLowerCase();
  return query.toLowerCase().split(/\s+/).every((word) => text.includes(word));
};
