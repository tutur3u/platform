import { describe, expect, it } from 'vitest';
import {
  isReservedWorkspaceHandle,
  RESERVED_WORKSPACE_HANDLES,
  workspaceHandleSchema,
} from './workspace-handle';

describe('workspace handle reservation', () => {
  it('reserves worlds alongside hive and mind', () => {
    expect(RESERVED_WORKSPACE_HANDLES).toContain('hive');
    expect(RESERVED_WORKSPACE_HANDLES).toContain('mind');
    expect(RESERVED_WORKSPACE_HANDLES).toContain('worlds');
    expect(RESERVED_WORKSPACE_HANDLES).toContain('research');
    expect(new Set(RESERVED_WORKSPACE_HANDLES).size).toBe(
      RESERVED_WORKSPACE_HANDLES.length
    );
  });

  it('matches reserved handles case-insensitively and after trimming', () => {
    for (const handle of [
      'worlds',
      'WORLDS',
      ' Worlds ',
      'mind',
      'Mind',
      'hive',
      ' HIVE ',
      'personal',
    ]) {
      expect(isReservedWorkspaceHandle(handle)).toBe(true);
    }

    for (const handle of ['worlds-demo', 'mind-lab', 'hive-team', 'edufest']) {
      expect(isReservedWorkspaceHandle(handle)).toBe(false);
    }
  });

  it('validates workspace handle syntax bounds', () => {
    expect(workspaceHandleSchema.safeParse('edufest-hall').success).toBe(true);
    expect(workspaceHandleSchema.safeParse('a').success).toBe(true);
    expect(workspaceHandleSchema.safeParse('-invalid').success).toBe(false);
    expect(workspaceHandleSchema.safeParse('invalid-').success).toBe(false);
    expect(workspaceHandleSchema.safeParse('UpperCase').success).toBe(false);
    expect(workspaceHandleSchema.safeParse('a'.repeat(65)).success).toBe(false);
  });
});
