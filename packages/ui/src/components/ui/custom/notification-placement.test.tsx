import { describe, expect, it, vi } from 'vitest';
import {
  notificationSideOffset,
  resolveNotificationPlacement,
} from './notification-placement';

function bellIn(container: 'aside' | 'header') {
  const root = document.createElement(container);
  const bell = document.createElement('button');
  root.append(bell);
  document.body.append(root);
  return bell;
}

describe('resolveNotificationPlacement', () => {
  it.each([1440, 1024, 768])('opens beside the sidebar rail at %ipx', (w) => {
    expect(resolveNotificationPlacement(bellIn('aside'), w)).toMatchObject({
      side: 'right',
      align: 'end',
    });
  });

  it('clears the sidebar edge instead of overlapping it', () => {
    const bell = bellIn('aside');
    const rect = (right: number) => ({ right }) as DOMRect;
    vi.spyOn(bell, 'getBoundingClientRect').mockReturnValue(rect(248));
    vi.spyOn(bell.closest('aside')!, 'getBoundingClientRect').mockReturnValue(
      rect(256)
    );

    expect(resolveNotificationPlacement(bell, 1440).sideOffset).toBe(16);
  });

  it('opens above the footer when the sidebar is a mobile sheet', () => {
    expect(resolveNotificationPlacement(bellIn('aside'), 390)).toEqual({
      side: 'top',
      align: 'end',
    });
  });

  it.each([390, 728, 1440])('opens below a navbar bell at %ipx', (w) => {
    expect(resolveNotificationPlacement(bellIn('header'), w)).toEqual({
      side: 'bottom',
      align: 'end',
    });
  });
});

describe('notificationSideOffset', () => {
  const beside = { side: 'right', align: 'end', sideOffset: 16 } as const;

  it('keeps the sidebar clearance when the same side is pinned', () => {
    expect(notificationSideOffset(beside)).toBe(16);
    expect(notificationSideOffset(beside, 'right')).toBe(16);
  });

  it('drops it for any other side', () => {
    expect(notificationSideOffset(beside, 'bottom')).toBeUndefined();
  });
});
