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

  test("Chat's Back goes to the last page outside Chat, never to Chat or another origin", () => {
    expect(chatReturnTarget()).toBe('/data');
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
