import { describe, expect, it } from 'vitest';
import {
  isReservedWorkspaceHandle,
  isWorkspaceRouteSlug,
  RESERVED_WORKSPACE_HANDLES,
  toValidWorkspaceHandle,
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

describe('workspace route slugs', () => {
  const malformed = [
    '',
    '/x',
    '\\x',
    '//x',
    'x/y',
    'UpperCase',
    'a.b',
    'x?y',
    'x#y',
    ' x',
    'a'.repeat(65),
    '2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f/x',
    'x/2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f',
    '2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f\n',
  ];

  it('accepts workspace IDs and well-formed handles', () => {
    for (const slug of [
      '2f0c6f3e-8a4b-4c1d-9e2f-3a4b5c6d7e8f',
      'personal',
      'internal',
      'team-one',
      'a',
    ])
      expect(isWorkspaceRouteSlug(slug), slug).toBe(true);
  });

  it('refuses anything else', () => {
    for (const slug of malformed)
      expect(isWorkspaceRouteSlug(slug), slug).toBe(false);
  });

  it('keeps only well-formed stored handles', () => {
    expect(toValidWorkspaceHandle('team-one')).toBe('team-one');
    expect(toValidWorkspaceHandle(null)).toBeNull();
    expect(toValidWorkspaceHandle(undefined)).toBeNull();
    for (const handle of malformed)
      expect(toValidWorkspaceHandle(handle), handle).toBeNull();
  });
});
