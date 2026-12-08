import { expect, it, vi } from 'vitest';
import { workspaceItemAdapters } from './adapters';

vi.mock('./constants', () => ({ WORKSPACE_ITEM_DOCS_ENABLED: true }));

it('offers Docs first once its switch is on', () => {
  expect(workspaceItemAdapters.map((adapter) => adapter.app)).toEqual([
    'docs',
    'sheets',
    'slides',
    'tasks',
    'calendar',
  ]);
});
