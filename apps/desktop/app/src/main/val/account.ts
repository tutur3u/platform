import { join } from 'node:path';
import { app } from 'electron';
import { CHANNEL, type Channel } from '../../shared/news/entries.ts';
import type { AppWindow } from '../app-window.ts';
import { unsentTexts } from '../chat/account.ts';
import { createEngineHost } from '../engine/host.ts';
import type { LumenService } from '../lumen/service.ts';
import { personalOptions } from './options.ts';
import { personalVal } from './personal.ts';
import { valActions } from './actions.ts';
import { enrollment } from './enroll.ts';
import { confirmVal } from './confirm.ts';
import { inChat } from './in-chat.ts';
import { startVal } from './start.ts';

/** Chat, the library and Val follow the same account transitions. */
export function accountServices(
  service: () => LumenService | null,
  closeSearch: () => void,
  changed: (reason?: 'account') => void,
  host: () => AppWindow | null,
  plain = false,
  hooks?: {
    changing?(): void;
    renewed?(): void;
    changed?(person: string | null | undefined): void;
  },
  channel: Channel = CHANNEL
) {
  const window = () => host()?.window ?? null;
  const baseOptions = personalOptions(plain, service, host);
  let val: ReturnType<typeof startVal> | undefined;
  let retrySignIn: (() => void) | undefined;
  const personal =
    baseOptions &&
    personalVal(join(app.getPath('userData'), 'val-private', 'owner.key'), {
      ...baseOptions,
      localPath: join(app.getPath('userData'), 'val-private', 'local.key'),
      // Settings waits for the end of a change, also when nothing is known after it.
      moved(profile) {
        val?.follow(profile);
        changed('account');
      },
    });
  const keys = personal?.api;
  if (personal) app.once('will-quit', personal.stop);
  val =
    keys &&
    startVal(join(app.getPath('userData'), 'val.json'), changed, keys, {
      localPath: join(app.getPath('userData'), 'val-signed-out.json'),
      onRetry: () => retrySignIn?.(),
    });
  let expiry = Number.NaN;
  /** True if Val has another profile now. */
  const follow = (next: string | null | undefined) =>
    personal && val ? val.follow(personal.follow(next, expiry)) : false;
  const kept = unsentTexts({
    onExpiry: personal
      ? (until) => {
          expiry = until;
        }
      : undefined,
    bindRetry: personal
      ? (retry) => {
          retrySignIn = retry;
        }
      : undefined,
    renewed() {
      // The same account can return after its session had ended. What stands in
      // a page then belongs to the profile that was used in between.
      if (follow(kept.person())) changed('account');
      else if (hooks?.renewed) hooks.renewed();
      else if (val) changed();
    },
    changing() {
      personal?.changing();
      hooks?.changing?.();
      closeSearch();
    },
    changed() {
      const person = kept.person();
      follow(person);
      if (hooks?.changed) hooks.changed(person);
      else changed('account');
    },
  });
  follow(kept.person());
  const library = createEngineHost({ service, account: kept });
  if (!keys || !val) return { val: [], kept, library, chat: { kept } };
  const actions = valActions(val, changed, {
    confirm: confirmVal(window),
    permitted: () => keys.permitted(),
    generation: () => keys.generation(),
    readKeyStatus: (session, signal, key) =>
      keys.readKeyStatus(session, signal, key),
    keys: keys.keys,
    use: keys.use,
    rename: keys.rename,
    enroll: enrollment(window, keys),
    keptModels: (session) => keys.keptModels?.(session) ?? null,
    keepModels: (session, ids, key) => keys.keepModels?.(session, ids, key),
    verify: keys.verify,
    exchange: keys.exchange,
  });
  return {
    val: [val.table, actions],
    chat: { kept, ...inChat(actions.chat, channel) },
    kept,
    library,
  };
}
