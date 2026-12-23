// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import type {
  MeetEmbeddedWorkspaceItemContent,
  MeetWorkspaceItemSaveCommand,
} from '@tuturuuu/internal-api/meet-call';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useMeetDocAutosave } from './use-meet-doc-autosave';
import { useOfficeStageSave } from './use-office-stage-save';

const api = vi.hoisted(() => ({
  getMeetWorkspaceItemContent: vi.fn(),
  saveMeetWorkspaceItemContent: vi.fn(),
}));
vi.mock('@tuturuuu/internal-api/meet-call', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  ...api,
}));

/** The stored item: a save on an older version is refused. */
const stored = { version: 1, body: null as unknown };
/** How the next saves are answered; `lost` stores but never answers. */
let answers: ('ok' | 'lost' | 'offline')[] = [];
const time = (version: number) => `2026-12-17T00:00:0${version}.000Z`;

/** Key order as a jsonb column returns it, not as it was sent. */
const reordered = (value: unknown): unknown =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? Object.fromEntries(
        Object.entries(value)
          .reverse()
          .map(([key, entry]) => [key, reordered(entry)])
      )
    : value;

beforeEach(() => {
  vi.useFakeTimers();
  stored.version = 1;
  stored.body = null;
  answers = [];
  api.saveMeetWorkspaceItemContent
    .mockReset()
    .mockImplementation(
      async (_meeting: string, command: MeetWorkspaceItemSaveCommand) => {
        const answer = answers.shift() ?? 'ok';
        if (answer === 'offline') throw new TypeError('Failed to fetch');
        const current =
          command.app === 'docs'
            ? command.baseUpdatedAt === time(stored.version)
            : command.baseRevision === stored.version;
        if (!current)
          return command.app === 'docs'
            ? { status: 'conflict', code: 'DOCUMENT_VERSION_CONFLICT' }
            : {
                status: 'conflict',
                code: 'OFFICE_REVISION_CONFLICT',
                currentRevision: stored.version,
              };
        stored.version++;
        stored.body = command.content;
        if (answer === 'lost') throw new TypeError('Failed to fetch');
        return command.app === 'docs'
          ? { status: 'saved', updatedAt: time(stored.version) }
          : { status: 'saved', revision: stored.version };
      }
    );
  api.getMeetWorkspaceItemContent
    .mockReset()
    .mockImplementation(async () =>
      typeof stored.body === 'string'
        ? {
            app: 'docs',
            document: { content: stored.body, updatedAt: time(stored.version) },
          }
        : {
            app: 'slides',
            item: {
              content: reordered(stored.body),
              revision: stored.version,
            },
          }
    );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const body = (text: string) => ({
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text }] }],
});
function doc() {
  const { result } = renderHook(() =>
    useMeetDocAutosave({
      meetingId: 'm1',
      instanceId: 'i1',
      baseUpdatedAt: time(1),
      enabled: true,
    })
  );
  return {
    result,
    async type(text: string) {
      await act(async () => {
        result.current.change(body(text));
        await result.current.flush();
      });
    },
  };
}
const slides = { schema: 'slides', source: { markdown: '# One', theme: 'a' } };
function deck() {
  const content = {
    app: 'slides',
    instanceId: 'i1',
    access: { canEdit: true },
    item: { revision: 1 },
  } as Extract<MeetEmbeddedWorkspaceItemContent, { app: 'sheets' | 'slides' }>;
  const { result } = renderHook(() =>
    useOfficeStageSave({
      meetingId: 'm1',
      content,
      latestRevision: 1,
      schemaVersion: 1,
    })
  );
  return {
    result,
    async save(markdown: string) {
      let failure: unknown;
      // A rejection that leaves `act` drops the state updates it held back.
      await act(async () => {
        try {
          await result.current.save!({
            ...slides,
            source: { ...slides.source, markdown },
          } as never);
        } catch (error) {
          failure = error;
        }
      });
      if (failure) throw failure;
    },
  };
}

it('keeps saving a Doc after the answer to its own save was lost', async () => {
  const { result, type } = doc();
  answers = ['lost', 'offline'];
  await type('one');
  expect(result.current.state).toEqual({ kind: 'error' });
  await type('one two');
  await type('one two three');
  expect(result.current.state).toEqual({ kind: 'saved' });
  expect(stored.body).toBe(JSON.stringify(body('one two three')));
  await type('four');
  expect(stored.body).toBe(JSON.stringify(body('four')));
});

it("never saves a Doc over someone else's copy after a lost answer", async () => {
  const { result, type } = doc();
  answers = ['lost'];
  await type('mine');
  stored.version++;
  stored.body = JSON.stringify(body('theirs'));
  await type('mine again');
  expect(result.current.state).toEqual({ kind: 'conflict' });
  expect(stored.body).toBe(JSON.stringify(body('theirs')));
});

it('reports a conflict without another read when every answer arrived', async () => {
  const { result, type } = doc();
  await type('mine');
  stored.version++;
  await type('mine again');
  expect(result.current.state).toEqual({ kind: 'conflict' });
  expect(api.getMeetWorkspaceItemContent).not.toHaveBeenCalled();
});

it('keeps a Slide deck saving after the answer to its own save was lost', async () => {
  const { result, save } = deck();
  answers = ['lost'];
  await expect(save('# Two')).rejects.toThrow('Failed to fetch');
  await save('# Three');
  expect(result.current.conflict).toBe(false);
  expect(stored.body).toMatchObject({ source: { markdown: '# Three' } });
});

it("never saves a Slide deck over someone else's revision", async () => {
  const { result, save } = deck();
  answers = ['lost'];
  await expect(save('# Two')).rejects.toThrow('Failed to fetch');
  stored.version++;
  stored.body = { schema: 'slides', source: { markdown: '# Theirs' } };
  await expect(save('# Three')).rejects.toThrow('changed since');
  expect(result.current.conflict).toBe(true);
  expect(stored.body).toMatchObject({ source: { markdown: '# Theirs' } });
});
