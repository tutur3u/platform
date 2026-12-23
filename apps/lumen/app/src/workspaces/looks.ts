/** Each design has its own shade of these. */
export const WORKSPACE_COLORS = ['blue', 'green', 'orange', 'purple'] as const;
export type WorkspaceColor = typeof WORKSPACE_COLORS[number];
export interface WorkspaceLook { icon?: string; color?: WorkspaceColor }
