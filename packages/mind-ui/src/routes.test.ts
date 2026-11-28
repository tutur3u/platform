import { describe, expect, it } from 'vitest';
import {
  buildMindBoardHref,
  buildMindWorkspaceHref,
  getSelectedMindBoardId,
} from './routes';

describe('Mind route helpers', () => {
  it('keeps standalone Mind routes unprefixed', () => {
    expect(buildMindWorkspaceHref({ workspaceSlug: 'personal' })).toBe(
      '/personal'
    );
    expect(
      buildMindBoardHref({ boardId: 'board-1', workspaceSlug: 'personal' })
    ).toBe('/personal/boards/board-1');
  });

  it('adds the apps/web Mind route prefix when hosted inside the web dashboard', () => {
    expect(
      buildMindWorkspaceHref({
        mindPrefix: '/mind',
        workspaceSlug: 'personal',
      })
    ).toBe('/personal/mind');
    expect(
      buildMindBoardHref({
        boardId: 'board-1',
        mindPrefix: '/mind',
        workspaceSlug: 'personal',
      })
    ).toBe('/personal/mind/boards/board-1');
  });

  it('trims arbitrarily long trailing slash runs without regex backtracking', () => {
    expect(
      buildMindWorkspaceHref({
        mindPrefix: `/mind${'/'.repeat(20_000)}`,
        workspaceSlug: 'personal',
      })
    ).toBe('/personal/mind');
  });

  it('prefixes Worlds mind routes when basePath is set', () => {
    expect(
      buildMindWorkspaceHref({
        basePath: '/worlds/mind',
        workspaceSlug: 'personal',
      })
    ).toBe('/worlds/mind/personal');
    expect(
      buildMindBoardHref({
        basePath: '/worlds/mind/',
        boardId: 'board-1',
        workspaceSlug: 'personal',
      })
    ).toBe('/worlds/mind/personal/boards/board-1');
    expect(
      buildMindBoardHref({
        basePath: 'worlds/mind',
        boardId: 'board-1',
        mindPrefix: '/mind',
        workspaceSlug: 'personal',
      })
    ).toBe('/worlds/mind/personal/mind/boards/board-1');
  });

  it('ignores a blank basePath', () => {
    expect(
      buildMindWorkspaceHref({
        basePath: '/',
        workspaceSlug: 'personal',
      })
    ).toBe('/personal');
    expect(
      buildMindBoardHref({
        basePath: '   ',
        boardId: 'board-1',
        workspaceSlug: 'personal',
      })
    ).toBe('/personal/boards/board-1');
  });

  it('reads the board id from a Worlds mind path', () => {
    expect(
      getSelectedMindBoardId('/worlds/mind/personal/boards/board-1/extra')
    ).toBe('board-1');
  });

  it('rejects protocol-relative open redirects, schemes, and path traversal', () => {
    for (const badPrefix of [
      '//evil.com',
      '///evil.com',
      'https://evil.com',
      'javascript:alert(1)',
      '/worlds/../admin',
      '/worlds\\evil',
    ]) {
      expect(() =>
        buildMindWorkspaceHref({
          basePath: badPrefix,
          workspaceSlug: 'personal',
        })
      ).toThrow();
      expect(() =>
        buildMindWorkspaceHref({
          mindPrefix: badPrefix,
          workspaceSlug: 'personal',
        })
      ).toThrow();
    }

    for (const badSegment of [
      '',
      '   ',
      '.',
      '..',
      '/evil.com',
      '../../logout',
      'board?x=1',
      'board#frag',
    ]) {
      expect(() =>
        buildMindWorkspaceHref({ workspaceSlug: badSegment })
      ).toThrow();
      expect(() =>
        buildMindBoardHref({ boardId: badSegment, workspaceSlug: 'personal' })
      ).toThrow();
    }
  });
});
