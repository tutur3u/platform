// @vitest-environment jsdom
import { registerDefaultAppBaseResolver } from '@tuturuuu/internal-api/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  getBrowserApiOptions,
  getMutationApiOptions,
  getTaskTicketLabel,
  getTicketIdentifier,
} from './shared';

const project = {
  id: 'a',
  name: 'Platform',
  status: 'active',
  ticket_key: 'PLA',
  ticket_number: 12,
  created_at: '2026-01-01T00:00:00Z',
};

describe('getTaskTicketLabel', () => {
  it('uses the board identity for a task with no project', () => {
    expect(getTaskTicketLabel({})).toBeNull();
    expect(getTaskTicketLabel({ projects: [] })).toBeNull();
    expect(getTaskTicketLabel({ ticket_prefix: 'F', display_number: 12 })).toBe(
      'F-12'
    );
    expect(getTicketIdentifier('DEV', 248)).toBe('DEV-248');
  });
  it('uses the earliest link regardless of response order without mutating it', () => {
    const projects = [
      { ...project, id: 'b', ticket_key: 'MOB', created_at: '2026-02-01' },
      project,
    ];
    expect(getTaskTicketLabel({ projects })).toBe('PLA-12');
    expect(projects[0]?.id).toBe('b');
  });
  it('breaks timestamp ties by project id and places missing timestamps last', () => {
    expect(
      getTaskTicketLabel({
        projects: [{ ...project, id: 'b', ticket_key: 'MOB' }, project],
      })
    ).toBe('PLA-12');
    expect(
      getTaskTicketLabel({
        projects: [{ ...project, id: '0', created_at: null }, project],
      })
    ).toBe('PLA-12');
  });
  it('does not silently switch to a later project with incomplete data', () => {
    expect(
      getTaskTicketLabel({
        projects: [
          { ...project, ticket_number: undefined },
          { ...project, id: 'b' },
        ],
      })
    ).toBeNull();
  });
  it('retains the source project label under a personal overlay', () => {
    expect(
      getTaskTicketLabel({
        ticket_projects: [project],
        projects: [{ ...project, ticket_key: 'ME' }],
      })
    ).toBe('PLA-12');
  });
  it('shows no ID for a keyless project, whose links have no number', () => {
    expect(
      getTaskTicketLabel({
        projects: [{ ...project, ticket_key: null, ticket_number: null }],
      })
    ).toBeNull();
  });
  it('relabels after a key edit without changing the number', () => {
    expect(
      getTaskTicketLabel({ projects: [{ ...project, ticket_key: 'CORE' }] })
    ).toBe('CORE-12');
  });
  it.each([0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY])(
    'rejects invalid ticket number %s',
    (ticket_number) => {
      expect(
        getTaskTicketLabel({ projects: [{ ...project, ticket_number }] })
      ).toBeNull();
    }
  );
});

describe('task-helper browser API options', () => {
  const cleanups: Array<() => void> = [];
  afterEach(() => {
    for (const cleanup of cleanups.splice(0)) cleanup();
    vi.unstubAllGlobals();
  });

  it('defers to the registered tasks app-base resolver on tuturuuu.com/tasks', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    cleanups.push(
      registerDefaultAppBaseResolver((path) => `/tasks${path}`, {
        app: 'tasks',
      })
    );
    expect(getBrowserApiOptions()).toBeUndefined();
    expect(await getMutationApiOptions()).toBeUndefined();
  });

  it('keeps window.location.origin outside Tasks and undefined without window', async () => {
    vi.stubGlobal('window', { location: { origin: 'https://tuturuuu.com' } });
    expect(getBrowserApiOptions()).toEqual({ baseUrl: 'https://tuturuuu.com' });
    expect(await getMutationApiOptions()).toEqual({
      baseUrl: 'https://tuturuuu.com',
    });

    vi.stubGlobal('window', undefined);
    expect(getBrowserApiOptions()).toBeUndefined();
    expect(await getMutationApiOptions()).toBeUndefined();
  });
});
