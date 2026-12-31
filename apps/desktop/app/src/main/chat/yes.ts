import { type FilesGo, receiversOf } from '../../shared/chat-files.ts';
import type { Call } from './call.ts';
import type { Model } from './values.ts';
import type { Searched } from './words.ts';

/** Everything that the question over the window says about where a question goes. */
export type Now = {
  model: Model;
  address: string | null;
  again: boolean;
  search: Searched;
  files?: FilesGo;
  near: string | null;
};
export const searchOf = ({ search }: Now) =>
  JSON.stringify([search.place, search.who, search.address]);
/** A yes counts for exactly what the question over the window said. */
export const yesFor = ({ actor, accounts, project }: Call, now: Now) =>
  JSON.stringify([
    actor,
    accounts,
    project,
    now.model.provider,
    now.model.model,
    now.model.place,
    now.address,
    now.again,
    searchOf(now),
    now.files ? [receiversOf(now.files), now.near] : null,
  ]);
