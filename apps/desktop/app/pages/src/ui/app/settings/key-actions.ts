import type {
  KeyAnswer,
  ProviderKeys,
  SavedKey,
} from '../../../../../src/shared/ai-models';
import type { MessageKey } from '../../i18n/en';

/** What became of one thing that the person did with a key. */
export type KeyResult =
  | {
      isDone: true;
      /** What the service said to the key, if it was asked. */
      answer?: KeyAnswer;
      /** The key it was about, if this made it. */
      key?: SavedKey;
      /** A later step that is not done, or not for sure. Stays on screen. */
      note?: MessageKey;
    }
  /** Without words the person said no themselves. */
  | { isDone: false; words: MessageKey | null };

/**
 * What a page can do with the keys of one service. Whoever keeps them answers
 * in the same way, so that the list needs to know nothing of it.
 */
export type KeyActions = {
  /** Opens a window of the app itself. The key never comes to the page. */
  add(name: string): Promise<KeyResult>;
  replace(key: SavedKey, name: string): Promise<KeyResult>;
  use(key: SavedKey): Promise<KeyResult>;
  rename(key: SavedKey, name: string): Promise<KeyResult>;
  remove(key: SavedKey): Promise<KeyResult>;
  /** Asks the service, and only this does unless a window said so before. */
  check(key: SavedKey): Promise<KeyResult>;
};

/** A service as the list shows it. */
export type KeyService = Pick<ProviderKeys, 'label' | 'active' | 'keys'> & {
  refused?: boolean;
  /** Said in the place of "no key" and "key saved". */
  words?: string;
  /** What is in the way, when it is not about a key that is listed. */
  fault?: MessageKey | null;
  /** The engine isn't there yet, so nothing can be pressed. */
  isWaiting?: boolean;
  canAdd: boolean;
  canChange: boolean;
  canRemove: boolean;
  /** Whether a key without a name can get one. */
  canNameFirst: boolean;
  /** A new key takes over the name of the one that it replaces. */
  keepsName: boolean;
};
