import { describe, expect, it } from 'vitest';
import { resolveTaskOpenMode } from './task-full-page-events';

describe('resolveTaskOpenMode', () => {
  it('opens clicked tasks in the saved preview location', () => {
    expect(
      resolveTaskOpenMode({ standaloneTaskId: null, previewMode: 'sidebar' })
    ).toBe('sidebar');
    expect(
      resolveTaskOpenMode({ standaloneTaskId: null, previewMode: 'dialog' })
    ).toBe('dialog');
  });

  it('uses the full page only for a standalone task URL', () => {
    expect(
      resolveTaskOpenMode({ standaloneTaskId: 'task-1', previewMode: 'dialog' })
    ).toBe('page');
  });
});
