/**
 * @vitest-environment jsdom
 */

import { describe, expect, it, vi } from 'vitest';
import {
  announceSessionEnding,
  announceSessionEndingToOtherWindows,
  onSessionEnding,
  onSessionRetired,
  SESSION_ENDING_EVENT,
} from './session-events';

describe('session events', () => {
  it('notifies subscribers and stops after unsubscribe', () => {
    const listener = vi.fn();
    const unsubscribe = onSessionEnding(listener);

    announceSessionEnding();
    unsubscribe();
    announceSessionEnding();

    expect(listener).toHaveBeenCalledTimes(1);
  });
});

it('leaves the local shell mounted while notifying sibling windows', () => {
  const local = vi.fn();
  const off = onSessionEnding(local);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  try {
    announceSessionEndingToOtherWindows();
    expect(write).toHaveBeenCalledWith(SESSION_ENDING_EVENT, '1');
    expect(local).not.toHaveBeenCalled();
  } finally {
    off();
    write.mockRestore();
  }
});

it('retires once and never rebroadcasts incoming notices', () => {
  const listener = vi.fn();
  const off = onSessionRetired(listener);
  const write = vi.spyOn(Storage.prototype, 'setItem');
  try {
    for (const newValue of [null, 'other', '1', '1']) {
      window.dispatchEvent(
        new StorageEvent('storage', { key: SESSION_ENDING_EVENT, newValue })
      );
    }
    expect(listener).toHaveBeenCalledTimes(1);
    expect(write).not.toHaveBeenCalled();
  } finally {
    off();
    write.mockRestore();
  }
});
