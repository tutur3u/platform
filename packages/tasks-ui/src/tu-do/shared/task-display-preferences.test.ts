import { describe, expect, it } from 'vitest';
import {
  DEFAULT_SHOW_TASK_IDENTIFIER,
  DEFAULT_TASK_DETAILS_EXPANDED,
  getVisibleTicketLabels,
  readTaskEditorToolbarMode,
  readTaskPreviewMode,
} from './task-display-preferences';

describe('task display preferences', () => {
  it('hides task identifiers and expands details by default', () => {
    expect(DEFAULT_SHOW_TASK_IDENTIFIER).toBe(false);
    expect(DEFAULT_TASK_DETAILS_EXPANDED).toBe(true);
  });

  it('shows the editor toolbar unless on demand is saved', () => {
    expect(readTaskEditorToolbarMode(undefined)).toBe('always');
    expect(readTaskEditorToolbarMode('')).toBe('always');
    expect(readTaskEditorToolbarMode('bogus')).toBe('always');
    expect(readTaskEditorToolbarMode('on_demand')).toBe('on_demand');
    expect(readTaskEditorToolbarMode('always')).toBe('always');
  });

  it('opens previews in place, including the legacy full-page value', () => {
    expect(readTaskPreviewMode(undefined)).toBe('sidebar');
    expect(readTaskPreviewMode('')).toBe('sidebar');
    expect(readTaskPreviewMode('page')).toBe('sidebar');
    expect(readTaskPreviewMode('sidebar')).toBe('sidebar');
    expect(readTaskPreviewMode('dialog')).toBe('dialog');
  });

  it('drops ticket labels when identifiers are hidden', () => {
    expect(getVisibleTicketLabels(['EVE-7', 'TASKS-2'], false)).toEqual([]);
    expect(getVisibleTicketLabels(['EVE-7'], true)).toEqual(['EVE-7']);
  });
});
