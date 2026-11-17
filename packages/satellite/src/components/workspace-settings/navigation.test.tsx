import { describe, expect, it } from 'vitest';
import {
  createWorkspaceSettingsNavGroup,
  isWorkspaceSettingsTab,
} from './navigation';

const t = (key: string) => key;

describe('satellite workspace settings navigation', () => {
  it('exposes all workspace management destinations', () => {
    const group = createWorkspaceSettingsNavGroup(t);

    expect(group.label).toBe('satellite-workspace-settings.title');
    expect(group.items.map((item) => item.name)).toEqual([
      'workspace_general',
      'workspace_members',
      'workspace_billing',
    ]);
  });

  it('leaves Members out of an owner-only personal workspace', () => {
    const group = createWorkspaceSettingsNavGroup(t, { personal: true });

    expect(group.items.map((item) => item.name)).toEqual([
      'workspace_general',
      'workspace_billing',
    ]);
  });

  it('accepts only workspace tabs the workspace may show', () => {
    expect(isWorkspaceSettingsTab('workspace_members')).toBe(true);
    expect(
      isWorkspaceSettingsTab('workspace_members', { personal: true })
    ).toBe(false);
    expect(
      isWorkspaceSettingsTab('workspace_general', { personal: true })
    ).toBe(true);
    expect(isWorkspaceSettingsTab('profile')).toBe(false);
  });
});
