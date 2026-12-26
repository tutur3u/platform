import {
  cyclePaletteSelectionIndex,
  MAX_PALETTE_RECENTS,
  normalizePaletteRecents,
  rememberPaletteChoice,
} from '../recents';
import {
  MAX_PALETTE_SEARCH_RESULTS,
  normalizePaletteQuery,
  paletteMatchScore,
  paletteRecordMatchScore,
  rankPaletteCommands,
  rankPaletteMatches,
  searchPaletteRecords,
} from '../search';
import type { PaletteEntry, PaletteRecord } from '../types';

const SAMPLE_COMMANDS: readonly PaletteEntry[] = [
  { id: 'tab-home', label: 'Home', group: 'destinations', route: '/' },
  {
    id: 'settings',
    label: 'Settings',
    group: 'destinations',
    route: '/settings',
  },
  {
    id: 'new-chat',
    label: 'New Mira chat',
    group: 'actions',
    action: 'newChat',
  },
  { id: 'new-task', label: 'Create task', group: 'actions', action: 'newTask' },
  {
    id: 'theme',
    label: 'Chuyển giao diện sáng hoặc tối',
    group: 'actions',
    action: 'toggleTheme',
  },
  {
    id: 'workspace',
    label: 'Switch workspace',
    group: 'actions',
    action: 'switchWorkspace',
  },
];

describe('command-palette/search & ranking', () => {
  test('scores prefix (3) > word boundary (2) > subsequence (1) > none (0) with Unicode Vietnamese letters', () => {
    expect(normalizePaletteQuery('  New   MIRA\tchat  ')).toBe('new mira chat');
    expect(paletteMatchScore('New Mira chat', '')).toBe(3);
    expect(paletteMatchScore('New Mira chat', 'new')).toBe(3);
    expect(paletteMatchScore('New Mira chat', 'mira')).toBe(2);
    expect(paletteMatchScore('New Mira chat', 'nmc')).toBe(1);
    expect(paletteMatchScore('New Mira chat', 'xyz')).toBe(0);

    // Vietnamese Unicode letters are treated as letters (\p{L}), not word boundaries:
    // "diện" starts after space -> score 2; "iện" is inside "diện" -> subsequence score 1 (not 2!)
    expect(paletteMatchScore('Chuyển giao diện tối', 'diện')).toBe(2);
    expect(paletteMatchScore('Chuyển giao diện tối', 'iện')).toBe(1);
    expect(paletteMatchScore('Chuyển giao diện tối', 'chuyển')).toBe(3);
  });

  test('ranks matches by score descending and preserves original order on ties', () => {
    const ranked = rankPaletteMatches(
      ['alpha-beta', 'beta-first', 'x b e t a', 'gamma beta'],
      (item) => paletteMatchScore(item, 'beta')
    );
    // beta-first (3), alpha-beta (2, idx 0), gamma beta (2, idx 3), x b e t a (1)
    expect(ranked).toEqual([
      'beta-first',
      'alpha-beta',
      'gamma beta',
      'x b e t a',
    ]);
  });

  test('promotes valid recents on empty query and ranks by label on non-empty query', () => {
    const emptyQuery = rankPaletteCommands(SAMPLE_COMMANDS, '   ', [
      'theme',
      'missing-id',
      'new-task',
    ]);
    expect(emptyQuery.slice(0, 2)).toEqual([
      { ...SAMPLE_COMMANDS[4], group: 'recent' },
      { ...SAMPLE_COMMANDS[3], group: 'recent' },
    ]);
    // Promoted entries are not duplicated later in the list
    expect(emptyQuery).toHaveLength(SAMPLE_COMMANDS.length);
    expect(emptyQuery.map((e) => e.id)).toEqual([
      'theme',
      'new-task',
      'tab-home',
      'settings',
      'new-chat',
      'workspace',
    ]);

    // Non-empty query ignores recents grouping and scores by label
    const searched = rankPaletteCommands(SAMPLE_COMMANDS, 'chat', ['theme']);
    // "Chuyển giao diện sáng hoặc tối" contains c-h-a-t as a subsequence.
    expect(searched.map((e) => e.id)).toEqual(['new-chat', 'theme']);
    expect(searched.map((e) => e.group)).toEqual(['actions', 'actions']);
    expect(
      rankPaletteCommands(SAMPLE_COMMANDS, 'Mira chat', ['theme']).map(
        (e) => e.id
      )
    ).toEqual(['new-chat']);
  });

  test('caps body-only matches at score 1, limits search results to 12, and reports partial failure', () => {
    const titleHit: PaletteRecord = {
      id: 't-title',
      title: 'Sprint planning',
      searchableBody: '',
      route: '/tasks/boards/b1?taskId=t-title',
      kind: 'task',
    };
    const bodyHit: PaletteRecord = {
      id: 't-body',
      title: 'Backlog grooming',
      searchableBody: 'Sprint planning notes',
      route: '/tasks/boards/b1?taskId=t-body',
      kind: 'task',
    };
    expect(paletteRecordMatchScore(titleHit, 'sprint')).toBe(3);
    expect(paletteRecordMatchScore(bodyHit, 'sprint')).toBe(1);

    const fifteenTasks: PaletteRecord[] = Array.from(
      { length: 15 },
      (_, i) => ({
        id: `task-${i + 1}`,
        title: `Sprint task ${i + 1}`,
        searchableBody: '',
        route: `/tasks/boards/b1?taskId=task-${i + 1}`,
        kind: 'task',
      })
    );

    // Notes source failed (null) -> returns top 12 tasks AND failed: true
    const partial = searchPaletteRecords({
      query: 'sprint',
      tasks: fifteenTasks,
      notes: null,
    });
    expect(partial.failed).toBe(true);
    expect(partial.records).toHaveLength(MAX_PALETTE_SEARCH_RESULTS);
    expect(partial.records[0]?.id).toBe('task-1');

    // Both sources succeeded -> failed: false
    const ok = searchPaletteRecords({
      query: 'sprint',
      tasks: [bodyHit, titleHit],
      notes: [],
    });
    expect(ok.failed).toBe(false);
    expect(ok.records.map((r) => r.id)).toEqual(['t-title', 't-body']);
  });
});

describe('command-palette/recents & keyboard wrap-around', () => {
  test('deduplicates, moves chosen command to front, caps at 8, and excludes search results', () => {
    const fullEight = ['c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7', 'c8'];
    expect(MAX_PALETTE_RECENTS).toBe(8);

    // Adding a 9th pushes c8 out
    const withNew = rememberPaletteChoice(fullEight, {
      id: 'c9',
      group: 'actions',
    });
    expect(withNew).toEqual(['c9', 'c1', 'c2', 'c3', 'c4', 'c5', 'c6', 'c7']);

    // Choosing existing c3 moves it to front without duplicating
    const reordered = rememberPaletteChoice(fullEight, {
      id: 'c3',
      group: 'destinations',
    });
    expect(reordered).toEqual(['c3', 'c1', 'c2', 'c4', 'c5', 'c6', 'c7', 'c8']);

    // Ephemeral search results are never added to recents
    const ignoredSearch = rememberPaletteChoice(fullEight, {
      id: 'task-42',
      group: 'search',
    });
    expect(ignoredSearch).toEqual(fullEight);

    expect(normalizePaletteRecents(['a', '', '  ', 'b', 'a'])).toEqual([
      'a',
      'b',
    ]);
  });

  test('wraps ArrowUp/ArrowDown selection cleanly and handles empty list', () => {
    expect(cyclePaletteSelectionIndex(0, -1, 3)).toBe(2);
    expect(cyclePaletteSelectionIndex(2, 1, 3)).toBe(0);
    expect(cyclePaletteSelectionIndex(1, 1, 3)).toBe(2);
    expect(cyclePaletteSelectionIndex(0, -1, 0)).toBe(-1);
  });
});
