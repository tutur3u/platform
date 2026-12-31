import { hasQuestion, isLocked } from '../lock/state.ts';
import { onSearchKey } from './search-key.ts';

/** The search box over one window, and its key. */
export function windowSearch(window: {
  /** Its switch in Labs. */
  isOn(): boolean;
  /** A planner or an account is chosen. */
  isReady(): boolean;
  /** False: the key belongs to what is in front. */
  takes(): boolean;
  turn(): void;
}): { open(): void; stop(): void } {
  const open = () => {
    if (!window.isOn() || isLocked() || hasQuestion()) return;
    if (window.isReady()) window.turn();
  };
  // Over a question the key is taken too, and does nothing.
  const takes = () => window.isOn() && window.takes();
  return { open, stop: onSearchKey({ takes, press: open }) };
}
