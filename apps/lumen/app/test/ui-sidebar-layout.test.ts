import { describe, expect, test } from 'bun:test';
import {
  chatReturnTarget,
  clampSidebarWidth,
  isReturnTarget,
  parseSidebarLayout,
  rememberReturn,
  SIDEBAR_DEFAULT,
  SIDEBAR_MAX,
  SIDEBAR_MIN,
  sidebarForDrag,
  sidebarForKey,
  sidebarWidthForKey,
} from '../src/ui/lib/sidebar-layout';

describe('sidebar layout', () => {
  test('stored layouts are clamped, and anything malformed falls back to the default', () => {
    expect(parseSidebarLayout(null)).toEqual({ mode: 'expanded', width: SIDEBAR_DEFAULT });
    expect(parseSidebarLayout('not json')).toEqual({ mode: 'expanded', width: SIDEBAR_DEFAULT });
    expect(parseSidebarLayout('null')).toEqual({ mode: 'expanded', width: SIDEBAR_DEFAULT });
    expect(parseSidebarLayout(JSON.stringify({ mode: 'hover', width: 9_999 }))).toEqual({ mode: 'hover', width: SIDEBAR_MAX });
    expect(parseSidebarLayout(JSON.stringify({ mode: 'sideways', width: 12 }))).toEqual({ mode: 'expanded', width: SIDEBAR_MIN });
    expect(parseSidebarLayout(JSON.stringify({ mode: 'collapsed', width: '300' }))).toEqual({ mode: 'collapsed', width: SIDEBAR_DEFAULT });
    expect(clampSidebarWidth(Number.NaN)).toBe(SIDEBAR_DEFAULT);
    expect(clampSidebarWidth(260.6)).toBe(261);
  });

  test('keyboard resizing steps within the bounds and ignores other keys', () => {
    expect(sidebarWidthForKey(240, 'ArrowRight', false)).toBe(256);
    expect(sidebarWidthForKey(240, 'ArrowLeft', true)).toBe(SIDEBAR_MIN);
    expect(sidebarWidthForKey(SIDEBAR_MAX, 'ArrowRight', true)).toBe(SIDEBAR_MAX);
    expect(sidebarWidthForKey(240, 'Home', false)).toBe(SIDEBAR_MIN);
    expect(sidebarWidthForKey(240, 'End', false)).toBe(SIDEBAR_MAX);
    expect(sidebarWidthForKey(240, 'Enter', false)).toBeNull();
  });

  test('dragging the edge far in collapses the sidebar and keeps its width, and dragging out opens it', () => {
    const wide = { mode: 'expanded', width: 300 } as const;
    expect(sidebarForDrag(wide, 40)).toEqual({ mode: 'expanded', width: 340 });
    expect(sidebarForDrag(wide, -120)).toEqual({ mode: 'expanded', width: SIDEBAR_MIN });
    expect(sidebarForDrag(wide, -200)).toEqual({ mode: 'collapsed', width: 300 });
    const rail = { mode: 'collapsed', width: 300 } as const;
    expect(sidebarForDrag(rail, 0)).toEqual(rail);
    expect(sidebarForDrag(rail, 60)).toEqual(rail);
    expect(sidebarForDrag(rail, 200)).toEqual({ mode: 'expanded', width: 272 });
    expect(sidebarForDrag({ mode: 'hover', width: 240 }, -200)).toEqual({ mode: 'hover', width: SIDEBAR_MIN });
  });

  test('keys on the edge collapse and open the sidebar', () => {
    expect(sidebarForKey({ mode: 'expanded', width: 300 }, 'Enter', false)).toEqual({ mode: 'collapsed', width: 300 });
    expect(sidebarForKey({ mode: 'collapsed', width: 300 }, 'Enter', false)).toEqual({ mode: 'expanded', width: 300 });
    expect(sidebarForKey({ mode: 'collapsed', width: 300 }, 'ArrowRight', false)).toEqual({ mode: 'expanded', width: 300 });
    expect(sidebarForKey({ mode: 'collapsed', width: 300 }, 'ArrowLeft', false)).toBeNull();
    expect(sidebarForKey({ mode: 'expanded', width: SIDEBAR_MIN }, 'ArrowLeft', false)).toEqual({ mode: 'collapsed', width: SIDEBAR_MIN });
    expect(sidebarForKey({ mode: 'expanded', width: 240 }, 'ArrowLeft', true)).toEqual({ mode: 'expanded', width: SIDEBAR_MIN });
    expect(sidebarForKey({ mode: 'hover', width: 240 }, 'Enter', false)).toBeNull();
  });

  test("Chat's Back goes to the last page outside Chat, never to Chat or another origin", () => {
    // Another test in the same run may have shown pages already, so the first answer is any page outside Chat.
    expect(isReturnTarget(chatReturnTarget())).toBe(true);
    for (const href of ['/chat', '/chat?thread=a', '/chat/x', '//evil.example', 'https://evil.example', '', 42]) {
      expect(isReturnTarget(href)).toBe(false);
    }
    expect(isReturnTarget('/chatter')).toBe(true);
    rememberReturn('/graph');
    rememberReturn('/chat?thread=a');
    rememberReturn('//evil.example');
    expect(chatReturnTarget()).toBe('/graph');
    rememberReturn('/c/tasks?record=r1');
    expect(chatReturnTarget()).toBe('/c/tasks?record=r1');
  });
});
