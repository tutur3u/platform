// @vitest-environment jsdom
import type { MouseEvent } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  guardWikiLinkClick,
  guardWikiNavigation,
  hasActiveWikiDirtyGuard,
  registerWikiDirtyGuard,
  type WikiPendingNavigation,
} from './wiki-unsaved-guard';

const cleanups: Array<() => void> = [];

function register(handler: (proceed: WikiPendingNavigation) => void) {
  const unregister = registerWikiDirtyGuard(handler);
  cleanups.push(unregister);
  return unregister;
}

afterEach(() => {
  while (cleanups.length > 0) {
    cleanups.pop()?.();
  }
});

describe('wiki-unsaved-guard multi-handler registry', () => {
  it('proceeds immediately when no dirty guard is registered', () => {
    const proceed = vi.fn();
    expect(hasActiveWikiDirtyGuard()).toBe(false);
    expect(guardWikiNavigation(proceed)).toBe(true);
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('consults all registered dirty handlers in sequence before proceeding', () => {
    const order: string[] = [];
    const pendingFirst: WikiPendingNavigation[] = [];
    const pendingSecond: WikiPendingNavigation[] = [];

    register((next) => {
      order.push('first');
      pendingFirst.push(next);
    });
    register((next) => {
      order.push('second');
      pendingSecond.push(next);
    });

    const proceed = vi.fn();
    expect(hasActiveWikiDirtyGuard()).toBe(true);
    expect(guardWikiNavigation(proceed)).toBe(false);
    expect(order).toEqual(['first']);
    expect(proceed).not.toHaveBeenCalled();

    // Discarding in the first editor must consult the second before proceeding.
    pendingFirst.shift()?.();
    expect(order).toEqual(['first', 'second']);
    expect(proceed).not.toHaveBeenCalled();

    // Only after the second editor also confirms does navigation proceed once.
    pendingSecond.shift()?.();
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('aborts navigation if the first or second registered handler cancels', () => {
    const pendingFirst: WikiPendingNavigation[] = [];
    const second = vi.fn();
    const proceed = vi.fn();

    register((next) => {
      pendingFirst.push(next);
    });
    register(second);

    expect(guardWikiNavigation(proceed)).toBe(false);
    expect(second).not.toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();

    // Confirm first, then leave second unconfirmed (cancelled).
    pendingFirst.shift()?.();
    expect(second).toHaveBeenCalledTimes(1);
    expect(proceed).not.toHaveBeenCalled();
  });

  it('skips a handler that unregisters between sequential confirmations', () => {
    const pendingFirst: WikiPendingNavigation[] = [];
    const second = vi.fn();
    const proceed = vi.fn();

    register((next) => {
      pendingFirst.push(next);
    });
    const unregisterSecond = register(second);

    expect(guardWikiNavigation(proceed)).toBe(false);
    unregisterSecond();
    pendingFirst.shift()?.();
    expect(second).not.toHaveBeenCalled();
    expect(proceed).toHaveBeenCalledTimes(1);
  });

  it('leaves modified clicks native without triggering dirty prompts', () => {
    const handler = vi.fn();
    register(handler);
    const preventDefault = vi.fn();
    const proceed = vi.fn();
    const event = {
      button: 0,
      metaKey: true,
      ctrlKey: false,
      shiftKey: false,
      altKey: false,
      defaultPrevented: false,
      currentTarget: { target: '' },
      preventDefault,
    } as unknown as MouseEvent<HTMLAnchorElement>;

    expect(guardWikiLinkClick(event, proceed)).toBe(true);
    expect(preventDefault).not.toHaveBeenCalled();
    expect(handler).not.toHaveBeenCalled();
    expect(proceed).not.toHaveBeenCalled();
  });
});
